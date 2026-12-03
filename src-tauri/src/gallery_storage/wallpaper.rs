use std::path::PathBuf;

use tauri::WebviewWindow;

#[tauri::command]
pub async fn set_gallery_wallpaper(window: WebviewWindow, path: PathBuf) -> Result<(), String> {
    super::require_main_window(&window)?;
    #[cfg(target_os = "macos")]
    return macos::set(window, path).await;

    #[cfg(not(target_os = "macos"))]
    {
        let _ = path;
        Err("桌面壁纸设置仅支持 macOS。".into())
    }
}

#[cfg(target_os = "macos")]
mod macos {
    use std::{
        ffi::{CString, c_char, c_void},
        fs,
        io::Write,
        os::unix::ffi::OsStrExt,
        path::{Path, PathBuf},
    };

    use base64::{Engine, engine::general_purpose::STANDARD};
    use sha2::{Digest, Sha256};
    use tauri::{Manager, WebviewWindow, async_runtime};
    use tempfile::NamedTempFile;
    use tokio::sync::Mutex;

    use super::super::{database, image_metadata, validate_gallery_source, with_storage};

    const MAX_WALLPAPER_EDGE: u32 = 7680;
    static WALLPAPER_CHANGE: Mutex<()> = Mutex::const_new(());

    unsafe extern "C" {
        fn arrodes_set_desktop_wallpaper(window: *mut c_void, path: *const c_char) -> bool;
    }

    pub(super) async fn set(window: WebviewWindow, path: PathBuf) -> Result<(), String> {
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

        let (sender, mut receiver) = async_runtime::channel(1);
        let gallery_window = window.clone();
        window
            .run_on_main_thread(move || {
                let result = gallery_window
                    .ns_window()
                    .map_err(|_| "无法获取画廊窗口。")
                    .and_then(|window| {
                        // AppKit requires wallpaper changes on the main thread.
                        unsafe { arrodes_set_desktop_wallpaper(window, path.as_ptr()) }
                            .then_some(())
                            .ok_or("macOS 无法设置桌面壁纸，请重试。")
                    });
                let _ = sender.try_send(result);
            })
            .map_err(|error| error.to_string())?;
        receiver
            .recv()
            .await
            .ok_or("壁纸设置未完成。")?
            .map_err(str::to_owned)
    }

    fn save_wallpaper(source: &Path, directory: &Path) -> Result<PathBuf, String> {
        let png = image_metadata::thumbnail(source, MAX_WALLPAPER_EDGE)
            .and_then(|data| STANDARD.decode(data).ok())
            .ok_or("无法读取图片内容。")?;
        // Keep an independent, stable file URL for macOS to use after gallery edits.
        let destination = directory.join(format!("{:x}.png", Sha256::digest(&png)));
        if !destination.is_file() {
            let write = || -> std::io::Result<()> {
                fs::create_dir_all(directory)?;
                let mut file = NamedTempFile::new_in(directory)?;
                file.write_all(&png)?;
                file.persist(&destination)?;
                Ok(())
            };
            write().map_err(|error| format!("无法保存壁纸图片。{error}"))?;
        }
        Ok(destination)
    }

    #[cfg(test)]
    mod tests {
        use super::*;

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
