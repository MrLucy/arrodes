use std::{fs, path::PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, WebviewWindow};
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use tauri_plugin_dialog::DialogExt;
use tempfile::NamedTempFile;

use super::{ActiveDiscovery, LanDiscovery, MAX_NAME_CHARS, STATE_ERROR, clean_name};
use crate::app_config::{AppConfig, config_path, with_storage_lock};

const CONFIG_KEY: &str = "lan";

#[derive(Default, Deserialize, Serialize)]
#[serde(default)]
struct LanConfig {
    enabled: bool,
    name: Option<String>,
    directory: Option<PathBuf>,
}

struct Defaults {
    name: String,
    directory: PathBuf,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LanSettings {
    enabled: bool,
    active: bool,
    name: String,
    default_name: String,
    directory: PathBuf,
    default_directory: PathBuf,
}

impl LanConfig {
    fn name<'a>(&'a self, defaults: &'a Defaults) -> &'a str {
        self.name.as_deref().unwrap_or(&defaults.name)
    }

    fn describe(self, defaults: Defaults, active: bool) -> LanSettings {
        LanSettings {
            enabled: self.enabled,
            active,
            name: self.name.unwrap_or_else(|| defaults.name.clone()),
            default_name: defaults.name,
            directory: self.directory.unwrap_or_else(|| defaults.directory.clone()),
            default_directory: defaults.directory,
        }
    }
}

fn default_name() -> String {
    #[cfg(target_os = "macos")]
    if let Some(name) = std::process::Command::new("/usr/sbin/scutil")
        .args(["--get", "ComputerName"])
        .output()
        .ok()
        .filter(|output| output.status.success())
        .and_then(|output| clean_name(&String::from_utf8_lossy(&output.stdout)))
    {
        return name;
    }

    hostname::get()
        .ok()
        .and_then(|name| clean_name(name.to_string_lossy().split('.').next().unwrap_or_default()))
        .unwrap_or_else(|| "Arrodes 电脑".to_owned())
}

fn with_settings<T>(
    app: &AppHandle,
    operation: impl FnOnce(AppConfig<'_>, LanConfig, Defaults) -> Result<T, String>,
) -> Result<T, String> {
    with_storage_lock(app, || {
        let path = config_path(app)?;
        let config = AppConfig::open(&path)?;
        let lan = config.get(CONFIG_KEY)?.unwrap_or_default();
        let defaults = Defaults {
            name: default_name(),
            directory: app
                .path()
                .app_data_dir()
                .map_err(|error| format!("无法定位应用数据目录。{error}"))?
                .join("lan"),
        };
        operation(config, lan, defaults)
    })
}

fn settings_app(window: &WebviewWindow) -> Result<&AppHandle, String> {
    if window.label() == "main" {
        Ok(window.app_handle())
    } else {
        Err("请在主窗口管理设备互传设置。".into())
    }
}

pub(crate) async fn initialize(app: &AppHandle) -> Result<(), String> {
    let enabled = with_settings(app, |mut config, lan, defaults| {
        if config.get::<LanConfig>(CONFIG_KEY)?.is_none() {
            config.set(CONFIG_KEY, &lan)?;
        }
        if lan.directory.is_none()
            && let Err(error) = fs::create_dir_all(&defaults.directory)
        {
            eprintln!("无法创建默认接收目录：{error}");
        }
        Ok(lan.enabled)
    })?;
    if !enabled {
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    crate::permissions::ensure_local_network_access().await?;

    with_settings(app, |_, lan, defaults| {
        let state = app.state::<LanDiscovery>();
        let mut active = state.active.lock().map_err(|_| STATE_ERROR.to_owned())?;
        if lan.enabled && active.is_none() {
            *active = Some(ActiveDiscovery::start(app, lan.name(&defaults).to_owned())?);
        }
        Ok(())
    })
}

#[tauri::command]
pub(crate) async fn get_lan_settings(window: WebviewWindow) -> Result<LanSettings, String> {
    let app = settings_app(&window)?;
    with_settings(app, |_, lan, defaults| {
        let state = app.state::<LanDiscovery>();
        let active = state.active.lock().map_err(|_| STATE_ERROR.to_owned())?;
        Ok(lan.describe(defaults, active.is_some()))
    })
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase")]
pub(crate) enum DiscoveryUpdate {
    SetEnabled { enabled: bool },
    SetName { name: String },
}

#[tauri::command]
pub(crate) async fn update_lan_discovery(
    window: WebviewWindow,
    update: DiscoveryUpdate,
) -> Result<LanSettings, String> {
    let app = settings_app(&window)?;
    let start_requested = matches!(update, DiscoveryUpdate::SetEnabled { enabled: true });
    #[cfg(target_os = "macos")]
    if start_requested {
        crate::permissions::ensure_local_network_access().await?;
    }
    with_settings(app, |mut config, mut lan, defaults| {
        let state = app.state::<LanDiscovery>();
        let mut active = state.active.lock().map_err(|_| STATE_ERROR.to_owned())?;
        match update {
            DiscoveryUpdate::SetEnabled { enabled } => lan.enabled = enabled,
            DiscoveryUpdate::SetName { name } => {
                let name = name.trim();
                if name.chars().count() > MAX_NAME_CHARS || name.chars().any(char::is_control) {
                    return Err(format!(
                        "设备名称最多 {MAX_NAME_CHARS} 个字符，请使用单行文本。"
                    ));
                }
                lan.name = (!name.is_empty() && name != defaults.name).then(|| name.to_owned());
            }
        }

        let name = lan.name(&defaults);
        let needs_discovery = lan.enabled
            && (start_requested || active.is_some())
            && active
                .as_ref()
                .is_none_or(|discovery| discovery.name != name);
        let replacement = needs_discovery
            .then(|| ActiveDiscovery::start(app, name.to_owned()))
            .transpose()?;
        config.set(CONFIG_KEY, &lan)?;
        let previous = if let Some(replacement) = replacement {
            active.replace(replacement)
        } else if !lan.enabled {
            active.take()
        } else {
            None
        };
        let settings = lan.describe(defaults, active.is_some());
        drop(active);
        drop(previous);
        Ok(settings)
    })
}

pub(super) fn receive_directory(app: &AppHandle) -> Result<PathBuf, String> {
    with_settings(app, |_, lan, defaults| {
        Ok(lan.directory.unwrap_or(defaults.directory))
    })
}

#[tauri::command]
pub(crate) async fn choose_lan_directory(
    window: WebviewWindow,
) -> Result<Option<LanSettings>, String> {
    let app = settings_app(&window)?;

    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = app;
        Err("请使用桌面应用更改接收目录。".into())
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let current = with_settings(app, |_, lan, defaults| {
            Ok(lan.directory.unwrap_or(defaults.directory))
        })?;
        let mut dialog = app
            .dialog()
            .file()
            .set_title("选择接收文件夹")
            .set_parent(&window);
        if current.is_dir() {
            dialog = dialog.set_directory(current);
        }
        let Some(selection) = dialog.blocking_pick_folder() else {
            return Ok(None);
        };
        let directory = selection.into_path().map_err(|error| error.to_string())?;
        save_directory(app, Some(directory)).map(Some)
    }
}

#[tauri::command]
pub(crate) async fn reset_lan_directory(window: WebviewWindow) -> Result<LanSettings, String> {
    save_directory(settings_app(&window)?, None)
}

fn save_directory(app: &AppHandle, selection: Option<PathBuf>) -> Result<LanSettings, String> {
    with_settings(app, |mut config, mut lan, defaults| {
        if selection.is_none() {
            fs::create_dir_all(&defaults.directory)
                .map_err(|error| format!("无法创建默认接收目录。{error}"))?;
        }
        let directory = dunce::canonicalize(selection.as_ref().unwrap_or(&defaults.directory))
            .map_err(|error| format!("无法访问接收目录。{error}"))?;
        if !directory.is_dir() {
            return Err("请选择一个文件夹作为接收目录。".into());
        }
        NamedTempFile::new_in(&directory)
            .and_then(NamedTempFile::close)
            .map_err(|error| format!("无法写入所选接收目录。{error}"))?;
        lan.directory = selection.and_then(|_| {
            let is_default =
                dunce::canonicalize(&defaults.directory).is_ok_and(|path| path == directory);
            (!is_default).then_some(directory)
        });
        let state = app.state::<LanDiscovery>();
        let active = state.active.lock().map_err(|_| STATE_ERROR.to_owned())?;
        config.set(CONFIG_KEY, &lan)?;
        Ok(lan.describe(defaults, active.is_some()))
    })
}
