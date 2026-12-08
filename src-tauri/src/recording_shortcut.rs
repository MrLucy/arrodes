#[cfg(any(target_os = "macos", target_os = "windows"))]
use tauri::Manager;

#[cfg(target_os = "macos")]
const DEFAULT_SHORTCUT: &str = "Cmd+E";

#[cfg(target_os = "windows")]
const DEFAULT_SHORTCUT: &str = "Alt+E";

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordingShortcutSettings {
    shortcut: String,
    default_shortcut: &'static str,
    registration_error: Option<String>,
    input_monitoring_needed: bool,
}

#[cfg(any(target_os = "macos", target_os = "windows"))]
mod desktop {
    use std::sync::Mutex;

    #[cfg(target_os = "windows")]
    use tauri::Emitter;
    use tauri::{AppHandle, Manager};
    use tauri_plugin_global_shortcut::{GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

    use super::{DEFAULT_SHORTCUT, RecordingShortcutSettings};
    use crate::app_config::{AppConfig, config_path, with_storage_lock};
    #[cfg(target_os = "macos")]
    use crate::notch_panel;

    const CONFIG_KEY: &str = "recordingShortcut";

    #[cfg(target_os = "macos")]
    unsafe extern "C" {
        fn arrodes_monitor_recording_shortcut(
            key_code: i32,
            shifted: bool,
            request_permission: bool,
            pressed: extern "C" fn(),
        ) -> bool;
    }

    #[derive(Clone)]
    struct State {
        shortcut: Shortcut,
        registration_error: Option<String>,
        #[cfg(target_os = "macos")]
        shortcut_pressed: bool,
    }

    impl State {
        fn is_new_press(&mut self, shortcut: Shortcut, event: ShortcutState) -> bool {
            if self.shortcut != shortcut {
                return false;
            }
            let pressed = event == ShortcutState::Pressed;
            #[cfg(target_os = "macos")]
            {
                let was_pressed = std::mem::replace(&mut self.shortcut_pressed, pressed);
                pressed && !was_pressed
            }
            #[cfg(target_os = "windows")]
            pressed
        }

        fn settings(&self, request_permission: bool) -> RecordingShortcutSettings {
            RecordingShortcutSettings {
                shortcut: format_shortcut(self.shortcut),
                default_shortcut: DEFAULT_SHORTCUT,
                registration_error: self.registration_error.clone(),
                input_monitoring_needed: !monitor_shortcut(self.shortcut, request_permission),
            }
        }
    }

    #[cfg(target_os = "macos")]
    fn monitor_shortcut(shortcut: Shortcut, request_permission: bool) -> bool {
        // Input methods can consume Option+letter before the Carbon handler sees it.
        let option_only = shortcut.mods.contains(Modifiers::ALT)
            && !shortcut
                .mods
                .intersects(Modifiers::CONTROL | Modifiers::SUPER);
        let key_code = match shortcut.key.to_string().as_bytes() {
            [b'K', b'e', b'y', letter @ b'A'..=b'Z'] if option_only => {
                // ANSI virtual key codes in A–Z order.
                const LETTER_CODES: [i32; 26] = [
                    0, 11, 8, 2, 14, 3, 5, 4, 34, 38, 40, 37, 46, 45, 31, 35, 12, 15, 1, 17, 32, 9,
                    13, 7, 16, 6,
                ];
                LETTER_CODES[usize::from(*letter - b'A')]
            }
            _ => -1,
        };

        // Setup, reads and updates that call this function run on AppKit's main thread.
        unsafe {
            arrodes_monitor_recording_shortcut(
                key_code,
                shortcut.mods.contains(Modifiers::SHIFT),
                request_permission,
                notch_panel::toggle_recording,
            )
        }
    }

    #[cfg(target_os = "windows")]
    fn monitor_shortcut(_: Shortcut, _: bool) -> bool {
        true
    }

    fn format_shortcut(shortcut: Shortcut) -> String {
        let mut parts = Vec::new();
        for (modifier, label) in [
            (Modifiers::CONTROL, "Ctrl"),
            (Modifiers::ALT, "Alt"),
            (Modifiers::SHIFT, "Shift"),
            (Modifiers::SUPER, "Cmd"),
        ] {
            if shortcut.mods.contains(modifier) {
                parts.push(label);
            }
        }
        let key = shortcut.key.to_string();
        parts.push(
            key.strip_prefix("Key")
                .or_else(|| key.strip_prefix("Digit"))
                .unwrap_or(&key),
        );
        parts.join("+")
    }

    fn parse_shortcut(value: &str) -> Result<Shortcut, String> {
        let value = value
            .split('+')
            .map(str::trim)
            .collect::<Vec<_>>()
            .join("+");
        let shortcut: Shortcut = value
            .parse()
            .map_err(|_| format!("请输入有效的组合键，例如 {DEFAULT_SHORTCUT}。"))?;
        if !shortcut
            .mods
            .intersects(Modifiers::CONTROL | Modifiers::ALT | Modifiers::SUPER)
        {
            return Err("请在组合键中使用 Ctrl、Alt 或 Cmd。".into());
        }
        Ok(shortcut)
    }

    pub fn initialize(app: &AppHandle) -> tauri::Result<()> {
        let shortcut = with_storage_lock(app, || {
            let value = AppConfig::open(&config_path(app)?)?.get::<String>(CONFIG_KEY)?;
            parse_shortcut(value.as_deref().unwrap_or(DEFAULT_SHORTCUT))
        });
        let shortcut = shortcut.unwrap_or_else(|error| {
            eprintln!("无法读取录音快捷键。{error}");
            DEFAULT_SHORTCUT
                .parse()
                .expect("default recording shortcut")
        });

        let plugin = tauri_plugin_global_shortcut::Builder::new()
            .with_handler(|app, pressed, event| {
                let Some(state) = app.try_state::<Mutex<State>>() else {
                    return;
                };
                if state
                    .lock()
                    .is_ok_and(|mut state| state.is_new_press(*pressed, event.state()))
                {
                    #[cfg(target_os = "macos")]
                    notch_panel::toggle_recording();
                    #[cfg(target_os = "windows")]
                    toggle_recording(app);
                }
            })
            .build();
        app.plugin(plugin)?;
        let registration_error = register(app, shortcut).err();
        monitor_shortcut(shortcut, false);
        app.manage(Mutex::new(State {
            shortcut,
            registration_error,
            #[cfg(target_os = "macos")]
            shortcut_pressed: false,
        }));
        Ok(())
    }

    #[cfg(target_os = "windows")]
    fn toggle_recording(app: &AppHandle) {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.show();
            let _ = window.unminimize();
            let _ = window.set_focus();
            if let Err(error) = window.emit("recording:requested", ()) {
                eprintln!("无法打开录音面板。{error}");
            }
        }
    }

    fn register(app: &AppHandle, shortcut: Shortcut) -> Result<(), String> {
        app.global_shortcut().register(shortcut).map_err(|error| {
            eprintln!("{error}");
            format!("无法启用 {}，请尝试其他组合键。", format_shortcut(shortcut))
        })
    }

    pub async fn get(
        app: AppHandle,
        request_permission: bool,
    ) -> Result<RecordingShortcutSettings, String> {
        on_main_thread(app, move |app| {
            let state = app
                .try_state::<Mutex<State>>()
                .ok_or("快捷键服务不可用。")?;
            let state = state.lock().map_err(|_| "快捷键服务不可用。")?.clone();
            Ok(state.settings(request_permission))
        })
        .await
    }

    pub async fn set(app: AppHandle, value: &str) -> Result<RecordingShortcutSettings, String> {
        let next = parse_shortcut(value)?;
        on_main_thread(app, move |app| update(app, next)).await
    }

    async fn on_main_thread(
        app: AppHandle,
        operation: impl FnOnce(&AppHandle) -> Result<RecordingShortcutSettings, String> + Send + 'static,
    ) -> Result<RecordingShortcutSettings, String> {
        let (sender, mut receiver) = tauri::async_runtime::channel(1);
        let handle = app.clone();
        // Serialize updates on the same thread that owns the global shortcuts.
        app.run_on_main_thread(move || {
            let _ = sender.try_send(operation(&handle));
        })
        .map_err(|error| error.to_string())?;
        receiver.recv().await.ok_or("快捷键服务不可用。")?
    }

    fn update(app: &AppHandle, next: Shortcut) -> Result<RecordingShortcutSettings, String> {
        let state = app
            .try_state::<Mutex<State>>()
            .ok_or("快捷键服务不可用。")?;
        let mut state = state.lock().map_err(|_| "快捷键服务不可用。")?;
        let previous = state.shortcut;
        let manager = app.global_shortcut();
        let already_registered = manager.is_registered(next);
        if !already_registered {
            register(app, next)?;
        }

        let saved = with_storage_lock(app, || {
            AppConfig::open(&config_path(app)?)?.set(CONFIG_KEY, format_shortcut(next))
        });
        if let Err(error) = saved {
            if !already_registered {
                let _ = manager.unregister(next);
            }
            return Err(error);
        }

        state.shortcut = next;
        state.registration_error = None;
        #[cfg(target_os = "macos")]
        if previous != next {
            state.shortcut_pressed = false;
        }
        if previous != next && manager.is_registered(previous) {
            if let Err(error) = manager.unregister(previous) {
                eprintln!("无法注销旧的录音快捷键。{error}");
            }
        }
        Ok(state.settings(false))
    }

    #[cfg(all(test, target_os = "macos"))]
    #[test]
    fn toggles_once_per_press_even_when_the_key_repeats() {
        let shortcut = parse_shortcut(DEFAULT_SHORTCUT).unwrap();
        let mut state = State {
            shortcut,
            registration_error: None,
            shortcut_pressed: false,
        };
        assert!(state.is_new_press(shortcut, ShortcutState::Pressed));
        assert!(!state.is_new_press(shortcut, ShortcutState::Pressed));
        assert!(!state.is_new_press(shortcut, ShortcutState::Released));
        assert!(state.is_new_press(shortcut, ShortcutState::Pressed));
    }
}

#[cfg(any(target_os = "macos", target_os = "windows"))]
pub use desktop::initialize;

#[tauri::command]
pub async fn get_recording_shortcut(
    window: tauri::WebviewWindow,
) -> Result<RecordingShortcutSettings, String> {
    if window.label() != "main" {
        return Err("请在主窗口管理录音快捷键。".into());
    }
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    return desktop::get(window.app_handle().clone(), false).await;

    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    Err("录音快捷键仅支持 macOS 和 Windows。".into())
}

#[tauri::command]
pub async fn allow_recording_shortcut_input_monitoring(
    window: tauri::WebviewWindow,
) -> Result<RecordingShortcutSettings, String> {
    if window.label() != "main" {
        return Err("请在主窗口管理录音快捷键。".into());
    }
    #[cfg(target_os = "macos")]
    {
        let settings = desktop::get(window.app_handle().clone(), true).await?;
        if settings.input_monitoring_needed {
            tauri_plugin_opener::open_url(
                "x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent",
                None::<&str>,
            )
            .map_err(|error| format!("无法打开系统设置中的输入监控页面。{error}"))?;
        }
        Ok(settings)
    }

    #[cfg(not(target_os = "macos"))]
    Err("此平台无需开启录音快捷键的输入监控权限。".into())
}

#[tauri::command]
pub async fn set_recording_shortcut(
    window: tauri::WebviewWindow,
    shortcut: String,
) -> Result<RecordingShortcutSettings, String> {
    if window.label() != "main" {
        return Err("请在主窗口管理录音快捷键。".into());
    }
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    return desktop::set(window.app_handle().clone(), &shortcut).await;

    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = shortcut;
        Err("录音快捷键仅支持 macOS 和 Windows。".into())
    }
}
