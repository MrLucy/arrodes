type Point = [f64; 2];

#[derive(serde::Serialize)]
pub struct DroppedFile {
    name: String,
    path: String,
    size: u64,
    thumbnail: Option<String>,
    point: Point,
}

type DropResult = Result<DroppedFile, String>;

#[cfg(target_os = "macos")]
mod macos {
    use super::{DropResult, DroppedFile, Point};
    use std::{
        ffi::{OsStr, c_void},
        os::unix::ffi::OsStrExt,
        path::{Path, PathBuf},
        sync::{Mutex, OnceLock},
    };
    use tauri::utils::config::BackgroundThrottlingPolicy;
    use tauri::{
        AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent,
    };
    use tauri_plugin_dialog::DialogExt;

    use crate::{gallery_storage, image_metadata, video_metadata};

    pub(super) const WINDOW: &str = "notch-panel";
    const UPLOAD: u8 = 1;
    const VOICE: u8 = 2;
    const VOICE_SIZE: (f64, f64) = (416.0, 86.0);
    const PODCAST: u8 = 3;
    const LAN_RECEIVE: u8 = 4;
    // Yozai Medium v0.868, subset and renamed under fonts/OFL.txt.
    const DROP_CUE_FONT: &[u8] = include_bytes!("../fonts/ArrodesHandwriting-Medium.ttf");
    static APP: OnceLock<AppHandle> = OnceLock::new();
    pub(super) static STATE: Mutex<State> = Mutex::new(State {
        kind: 0,
        drag: None,
        dropped: Vec::new(),
    });

    pub(super) struct State {
        kind: u8,
        pub drag: Option<Point>,
        pub dropped: Vec<DropResult>,
    }

    impl State {
        pub fn content(&self) -> Option<&'static str> {
            match self.kind {
                UPLOAD => Some("upload-file"),
                VOICE => Some("voice"),
                PODCAST => Some("podcast"),
                LAN_RECEIVE => Some("lan-receive"),
                _ => None,
            }
        }
    }

    unsafe extern "C" {
        fn arrodes_initialize_notch_panel(
            content: *mut c_void,
            font_bytes: *const u8,
            font_length: usize,
            panel_changed: extern "C" fn(u8),
            drag_changed: extern "C" fn(bool, f64, f64),
            file_dropped: extern "C" fn(*const u8, usize, f64, f64),
            recording_requested: extern "C" fn(bool),
        );
        fn arrodes_set_notch_panel(kind: u8, width: f64, height: f64) -> bool;
        fn arrodes_toggle_notch_recording(width: f64, height: f64);
        fn arrodes_start_notch_recording(width: f64, height: f64) -> bool;
        fn arrodes_set_notch_podcast_playing(playing: bool);
        fn arrodes_set_lan_receive_available(available: bool);
        fn arrodes_notch_panel_content_ready(kind: u8);
    }

    pub fn initialize(app: &AppHandle) -> tauri::Result<()> {
        let window =
            WebviewWindowBuilder::new(app, WINDOW, WebviewUrl::App("index.html#/top-panel".into()))
                .title("Arrodes 刘海面板")
                .inner_size(518.0, 172.0)
                .decorations(false)
                .disable_drag_drop_handler()
                .background_throttling(BackgroundThrottlingPolicy::Disabled)
                .visible(false)
                .focused(false)
                .accept_first_mouse(true)
                .resizable(false)
                .shadow(false)
                .build()?;
        window.on_window_event(|event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                // The window event is delivered by the AppKit main loop.
                unsafe { arrodes_set_notch_panel(0, 0.0, 0.0) };
            }
        });
        let content = window.ns_window()?;
        let _ = APP.set(app.clone());
        // Setup and all subsequent panel mutations run on AppKit's main thread.
        unsafe {
            arrodes_initialize_notch_panel(
                content,
                DROP_CUE_FONT.as_ptr(),
                DROP_CUE_FONT.len(),
                panel_changed,
                drag_changed,
                file_dropped,
                recording_requested,
            );
        }
        if let Some(main) = app.get_webview_window("main") {
            main.on_window_event(|event| {
                if matches!(event, WindowEvent::Destroyed) {
                    unsafe { arrodes_set_notch_podcast_playing(false) };
                }
            });
        }
        Ok(())
    }

    pub async fn set(
        app: AppHandle,
        visible: bool,
        content: Option<String>,
        width: Option<f64>,
        height: Option<f64>,
    ) -> Result<(), String> {
        let kind = if visible {
            content_kind(content.as_deref().unwrap_or("upload-file"))?
        } else {
            0
        };
        if kind == PODCAST {
            return Err("播客刘海面板由播放状态控制。".into());
        }
        let (default_width, default_height) = match kind {
            VOICE => VOICE_SIZE,
            LAN_RECEIVE => (348.0, 154.0),
            _ => (550.0, 224.0),
        };
        let width = width.unwrap_or(default_width);
        let height = height.unwrap_or(default_height);
        if [width, height]
            .into_iter()
            .any(|size| !size.is_finite() || size <= 0.0)
        {
            return Err("刘海面板的宽度和高度必须为有限的正数。".into());
        }

        let (sender, mut receiver) = tauri::async_runtime::channel(1);
        app.run_on_main_thread(move || {
            let updated = unsafe { arrodes_set_notch_panel(kind, width, height) };
            let _ = sender.try_send(updated);
        })
        .map_err(|error| error.to_string())?;

        match receiver.recv().await {
            Some(true) => Ok(()),
            _ => Err("无法更新刘海面板。".into()),
        }
    }

    fn content_kind(content: &str) -> Result<u8, String> {
        match content {
            "upload-file" => Ok(UPLOAD),
            "voice" => Ok(VOICE),
            "podcast" => Ok(PODCAST),
            "lan-receive" => Ok(LAN_RECEIVE),
            _ => Err("未知的刘海面板。".into()),
        }
    }

    pub extern "C" fn toggle_recording() {
        if let Some(app) = APP.get() {
            let _ = app.run_on_main_thread(|| unsafe {
                arrodes_toggle_notch_recording(VOICE_SIZE.0, VOICE_SIZE.1)
            });
        }
    }

    pub async fn start_recording(window: WebviewWindow) -> Result<(), String> {
        if window.label() != "main" {
            return Err("请在主窗口执行录音命令。".into());
        }
        let (sender, mut receiver) = tauri::async_runtime::channel(1);
        window
            .app_handle()
            .run_on_main_thread(move || {
                let started = unsafe { arrodes_start_notch_recording(VOICE_SIZE.0, VOICE_SIZE.1) };
                let _ = sender.try_send(started);
            })
            .map_err(|error| error.to_string())?;
        match receiver.recv().await {
            Some(true) => Ok(()),
            _ => Err("无法打开录音面板。".into()),
        }
    }

    extern "C" fn recording_requested(start_only: bool) {
        if let Some(app) = APP.get() {
            let _ = app.emit_to(WINDOW, "notch-panel:recording-requested", start_only);
        }
    }

    pub fn set_podcast_playing(window: WebviewWindow, playing: bool) -> Result<(), String> {
        if window.label() != "main" {
            return Err("仅主窗口可更新播客播放状态。".into());
        }
        window
            .run_on_main_thread(move || unsafe { arrodes_set_notch_podcast_playing(playing) })
            .map_err(|error| error.to_string())
    }

    pub(crate) fn set_lan_receive_available(available: bool) {
        if let Some(app) = APP.get() {
            let _ = app.run_on_main_thread(move || unsafe {
                arrodes_set_lan_receive_available(available)
            });
        }
    }

    pub fn mark_content_ready(window: tauri::WebviewWindow, content: &str) -> Result<(), String> {
        if window.label() != WINDOW {
            return Err("仅刘海面板窗口可报告组件就绪。".into());
        }
        let kind = content_kind(content)?;
        window
            .run_on_main_thread(move || unsafe { arrodes_notch_panel_content_ready(kind) })
            .map_err(|error| error.to_string())
    }

    extern "C" fn panel_changed(kind: u8) {
        let content = {
            let mut state = STATE.lock().unwrap();
            if state.kind == kind {
                return;
            }
            state.kind = kind;
            state.drag = None;
            state.content()
        };
        if let Some(app) = APP.get() {
            let _ = app.emit_to("main", "notch-panel:content", content);
            let _ = app.emit_to(WINDOW, "notch-panel:content", content);
        }
    }

    extern "C" fn drag_changed(active: bool, x: f64, y: f64) {
        let point = active.then_some([x, y]);
        {
            let mut state = STATE.lock().unwrap();
            if state.drag == point {
                return;
            }
            state.drag = point;
        }
        if let Some(app) = APP.get() {
            let _ = app.emit_to(WINDOW, "notch-panel:drag", point);
        }
    }

    extern "C" fn file_dropped(paths: *const u8, length: usize, x: f64, y: f64) {
        let paths = if length == 0 {
            Vec::new()
        } else {
            // AppKit owns this buffer of NUL-separated paths until the callback returns.
            let bytes = unsafe { std::slice::from_raw_parts(paths, length) };
            bytes
                .split(|&byte| byte == 0)
                .filter(|path| !path.is_empty())
                .map(|path| PathBuf::from(OsStr::from_bytes(path)))
                .collect::<Vec<_>>()
        };
        tauri::async_runtime::spawn_blocking(move || {
            let Some(app) = APP.get() else { return };
            let mut results = Vec::with_capacity(paths.len());
            for path in paths {
                let result = upload_file(app, &path, [x, y], true).map_err(|error| {
                    format!(
                        "「{}」上传失败。{error}",
                        path.file_name()
                            .unwrap_or(path.as_os_str())
                            .to_string_lossy()
                    )
                });
                results.push(result);
            }
            if results.is_empty() {
                results.push(Err("无法读取拖入的文件。".into()));
            }
            STATE.lock().unwrap().dropped.extend(results);
            let _ = app.emit_to(WINDOW, "notch-panel:drop-ready", ());
        });
    }

    pub async fn pick_upload(window: WebviewWindow) -> Result<Option<DroppedFile>, String> {
        if window.label() != WINDOW {
            return Err("请在刘海面板选择上传文件。".into());
        }
        tauri::async_runtime::spawn_blocking(move || {
            let app = window.app_handle();
            let Some(selection) = app
                .dialog()
                .file()
                .set_title("选择上传文件")
                .set_parent(&window)
                .blocking_pick_file()
            else {
                return Ok(None);
            };
            let path = selection.into_path().map_err(|error| error.to_string())?;
            upload_file(app, &path, [0.0, 0.0], false).map(Some)
        })
        .await
        .map_err(|error| error.to_string())?
    }

    fn upload_file(app: &AppHandle, path: &Path, point: Point, analyze: bool) -> DropResult {
        let uploaded = gallery_storage::record_uploaded_file(app, path)?;
        let media_path = uploaded.media_path.as_deref();
        let is_image = uploaded.kind == Some(crate::database::MediaKind::Image);
        let thumbnail = media_path.and_then(|media| {
            if is_image {
                image_thumbnail(media)
            } else {
                video_metadata::thumbnail(media, 96)
            }
        });
        if media_path.is_some() {
            let _ = app.emit_to("main", "gallery:images-changed", ());
            // Vision analysis only understands still images.
            if analyze && is_image {
                gallery_storage::start_uploaded_image_analysis(
                    app,
                    uploaded.id,
                    uploaded.filename.clone(),
                );
            }
        }
        Ok(DroppedFile {
            name: uploaded.filename,
            path: path.to_string_lossy().into_owned(),
            size: uploaded.bytes,
            thumbnail,
            point,
        })
    }

    fn image_thumbnail(path: &Path) -> Option<String> {
        image_metadata::raster_thumbnail(path, 96)
    }
}

#[cfg(target_os = "macos")]
pub(crate) use macos::set_lan_receive_available;
#[cfg(target_os = "macos")]
pub use macos::{initialize, toggle_recording};

#[cfg(target_os = "macos")]
#[tauri::command]
pub async fn start_palette_recording(window: tauri::WebviewWindow) -> Result<(), String> {
    macos::start_recording(window).await
}

#[tauri::command]
pub async fn set_notch_panel_visible(
    app: tauri::AppHandle,
    visible: bool,
    content: Option<String>,
    width: Option<f64>,
    height: Option<f64>,
) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    return macos::set(app, visible, content, width, height).await;

    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, visible, content, width, height);
        Err("刘海面板仅支持 macOS。".into())
    }
}

#[tauri::command]
pub async fn set_notch_podcast_playing(
    window: tauri::WebviewWindow,
    playing: bool,
) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    return macos::set_podcast_playing(window, playing);

    #[cfg(not(target_os = "macos"))]
    {
        let _ = (window, playing);
        Err("刘海面板仅支持 macOS。".into())
    }
}

#[tauri::command]
pub fn get_notch_panel_state() -> (Option<&'static str>, Option<Point>) {
    #[cfg(target_os = "macos")]
    {
        let state = macos::STATE.lock().unwrap();
        (state.content(), state.drag)
    }

    #[cfg(not(target_os = "macos"))]
    (None, None)
}

#[tauri::command]
pub async fn notch_panel_content_ready(
    window: tauri::WebviewWindow,
    content: String,
) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    return macos::mark_content_ready(window, &content);

    #[cfg(not(target_os = "macos"))]
    {
        let _ = (window, content);
        Err("刘海面板仅支持 macOS。".into())
    }
}

#[tauri::command]
pub async fn take_notch_drops(window: tauri::WebviewWindow) -> Vec<DropResult> {
    #[cfg(target_os = "macos")]
    if window.label() == macos::WINDOW {
        return std::mem::take(&mut macos::STATE.lock().unwrap().dropped);
    }

    let _ = window;
    Vec::new()
}

#[tauri::command]
pub async fn pick_notch_upload(
    window: tauri::WebviewWindow,
) -> Result<Option<DroppedFile>, String> {
    #[cfg(target_os = "macos")]
    return macos::pick_upload(window).await;

    #[cfg(not(target_os = "macos"))]
    {
        let _ = window;
        Err("刘海面板仅支持 macOS。".into())
    }
}
