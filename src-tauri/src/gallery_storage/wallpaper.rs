use std::path::PathBuf;

use serde::{Deserialize, Serialize};
use tauri::WebviewWindow;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WallpaperDisplay {
    id: u32,
    name: String,
    is_primary: bool,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum WallpaperTarget {
    Display { id: u32 },
    All,
}

#[tauri::command]
pub async fn list_gallery_wallpaper_displays(
    window: WebviewWindow,
) -> Result<Vec<WallpaperDisplay>, String> {
    super::require_main_window(&window)?;
    #[cfg(target_os = "macos")]
    return macos::list_displays(window).await;

    #[cfg(not(target_os = "macos"))]
    Err("桌面壁纸设置仅支持 macOS。".into())
}

#[tauri::command]
pub async fn set_gallery_wallpaper(
    window: WebviewWindow,
    path: PathBuf,
    target: WallpaperTarget,
) -> Result<(), String> {
    super::require_main_window(&window)?;
    #[cfg(target_os = "macos")]
    return macos::set(window, path, target).await;

    #[cfg(not(target_os = "macos"))]
    {
        let _ = (path, target);
        Err("桌面壁纸设置仅支持 macOS。".into())
    }
}

#[cfg(target_os = "macos")]
mod macos {
    use std::{
        ffi::{CStr, CString, c_char, c_void},
        fs,
        io::Write,
        os::unix::ffi::OsStrExt,
        path::{Path, PathBuf},
        ptr,
    };

    use base64::{Engine, engine::general_purpose::STANDARD};
    use sha2::{Digest, Sha256};
    use tauri::{Manager, WebviewWindow, async_runtime};
    use tempfile::NamedTempFile;
    use tokio::sync::Mutex;

    use super::super::{database, image_metadata, validate_gallery_source, with_storage};
    use super::{WallpaperDisplay, WallpaperTarget};

    const MAX_WALLPAPER_EDGE: u32 = 7680;
    /// 这么大的原图先转成 PNG 再交给系统，避免壁纸缓存处理过慢。
    const MAX_COPY_BYTES: u64 = 40 * 1024 * 1024;
    static WALLPAPER_CHANGE: Mutex<()> = Mutex::const_new(());

    #[repr(C)]
    struct WallpaperResult {
        selected: usize,
        applied: usize,
    }

    unsafe extern "C" {
        fn arrodes_list_wallpaper_displays(
            context: *mut c_void,
            visit: unsafe extern "C" fn(*mut c_void, u32, *const c_char, bool),
        );
        fn arrodes_set_wallpaper_on_displays(
            path: *const c_char,
            all: bool,
            display_id: u32,
        ) -> WallpaperResult;
    }

    unsafe extern "C" fn collect_display(
        context: *mut c_void,
        id: u32,
        name: *const c_char,
        is_primary: bool,
    ) {
        // AppKit calls this synchronously with the supplied vector and a borrowed C string.
        let displays = unsafe { &mut *context.cast::<Vec<WallpaperDisplay>>() };
        let name = unsafe { CStr::from_ptr(name) }
            .to_string_lossy()
            .into_owned();
        displays.push(WallpaperDisplay {
            id,
            name,
            is_primary,
        });
    }

    pub(super) async fn list_displays(
        window: WebviewWindow,
    ) -> Result<Vec<WallpaperDisplay>, String> {
        let (sender, mut receiver) = async_runtime::channel(1);
        window
            .run_on_main_thread(move || {
                let mut displays = Vec::<WallpaperDisplay>::new();
                unsafe {
                    arrodes_list_wallpaper_displays(
                        ptr::from_mut(&mut displays).cast(),
                        collect_display,
                    );
                }
                let _ = sender.try_send(displays);
            })
            .map_err(|error| error.to_string())?;
        receiver
            .recv()
            .await
            .ok_or_else(|| "无法获取显示器列表。".into())
    }

    pub(super) async fn set(
        window: WebviewWindow,
        path: PathBuf,
        target: WallpaperTarget,
    ) -> Result<(), String> {
        let _change = WALLPAPER_CHANGE
            .try_lock()
            .map_err(|_| "正在设置壁纸，请稍候。")?;
        let app = window.app_handle().clone();
        let path = async_runtime::spawn_blocking(move || {
            with_storage(&app, |paths| {
                let root = paths.load()?;
                let db = database::open(&paths.app_data_dir)?;
                validate_gallery_source(&db, &root, &paths.default_directory, &path)?;
                save_wallpaper(&path, &paths.app_data_dir.join("wallpapers"))
            })
        })
        .await
        .map_err(|error| error.to_string())??;
        let path = CString::new(path.as_os_str().as_bytes()).map_err(|_| "壁纸路径无效。")?;

        let (all, display_id) = match target {
            WallpaperTarget::All => (true, 0),
            WallpaperTarget::Display { id } => (false, id),
        };
        let (sender, mut receiver) = async_runtime::channel(1);
        window
            .run_on_main_thread(move || {
                let result =
                    unsafe { arrodes_set_wallpaper_on_displays(path.as_ptr(), all, display_id) };
                let _ = sender.try_send(result);
            })
            .map_err(|error| error.to_string())?;
        let result = receiver.recv().await.ok_or("壁纸设置未完成。")?;
        match (result.selected, result.applied) {
            (0, _) if all => Err("未检测到可用显示器。".into()),
            (0, _) => Err("所选显示器已断开，请重新选择。".into()),
            (_, 0) => Err("macOS 无法设置桌面壁纸，请重试。".into()),
            (selected, applied) if selected == applied => Ok(()),
            (selected, applied) => Err(format!(
                "已设置 {applied} 台显示器的壁纸，{failed} 台设置失败。",
                failed = selected - applied,
            )),
        }
    }

    fn save_wallpaper(source: &Path, directory: &Path) -> Result<PathBuf, String> {
        // macOS 自己能读的格式直接复制原文件：省掉解码 + PNG 重编码，
        // 否则一张几 MB 的照片要几百毫秒才轮到系统换壁纸。
        if let Some(path) = copy_wallpaper_source(source, directory) {
            return Ok(path);
        }

        let png = image_metadata::thumbnail(source, MAX_WALLPAPER_EDGE)
            .and_then(|data| STANDARD.decode(data).ok())
            .ok_or("无法读取图片内容。")?;
        let destination = directory.join(format!("{:x}.png", Sha256::digest(&png)));
        write_wallpaper(directory, &png, &destination)?;
        Ok(destination)
    }

    /// Keep an independent, stable file URL for macOS to use after gallery edits.
    fn copy_wallpaper_source(source: &Path, directory: &Path) -> Option<PathBuf> {
        let extension = source.extension()?.to_str()?.to_ascii_lowercase();
        if !matches!(
            extension.as_str(),
            "png" | "jpg" | "jpeg" | "heic" | "heif" | "tif" | "tiff"
        ) {
            return None;
        }
        let metadata = fs::metadata(source).ok()?;
        if !metadata.is_file() || metadata.len() > MAX_COPY_BYTES {
            return None;
        }
        let bytes = fs::read(source).ok()?;
        let destination = directory.join(format!("{:x}.{extension}", Sha256::digest(&bytes)));
        if write_wallpaper(directory, &bytes, &destination).is_err() {
            return None;
        }
        Some(destination)
    }

    fn write_wallpaper(directory: &Path, bytes: &[u8], destination: &Path) -> Result<(), String> {
        if destination.is_file() {
            return Ok(());
        }
        let write = || -> std::io::Result<()> {
            fs::create_dir_all(directory)?;
            let mut file = NamedTempFile::new_in(directory)?;
            file.write_all(bytes)?;
            file.persist(destination)?;
            Ok(())
        };
        write().map_err(|error| format!("无法保存壁纸图片。{error}"))
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn copies_native_formats_without_reencoding() {
            let temp = tempfile::tempdir().unwrap();
            let source = temp.path().join("照片.jpg");
            fs::write(
                &source,
                include_bytes!("../../tests/fixtures/capture-metadata.jpg"),
            )
            .unwrap();
            let directory = temp.path().join("wallpapers");
            let wallpaper = save_wallpaper(&source, &directory).unwrap();
            assert_eq!(wallpaper.extension().unwrap(), "jpg");
            assert_eq!(fs::read(&wallpaper).unwrap(), fs::read(&source).unwrap());
            assert_eq!(save_wallpaper(&source, &directory).unwrap(), wallpaper);
        }

        #[test]
        fn saves_a_reusable_png_independent_of_the_gallery_file() {
            let temp = tempfile::tempdir().unwrap();
            let source = temp.path().join("照片.webp");
            fs::write(
                &source,
                include_bytes!("../../tests/fixtures/gallery-image.webp"),
            )
            .unwrap();
            let directory = temp.path().join("wallpapers");
            let wallpaper = save_wallpaper(&source, &directory).unwrap();
            assert_eq!(save_wallpaper(&source, &directory).unwrap(), wallpaper);

            fs::remove_file(source).unwrap();
            assert!(
                fs::read(wallpaper)
                    .unwrap()
                    .starts_with(b"\x89PNG\r\n\x1a\n")
            );
        }
    }
}
