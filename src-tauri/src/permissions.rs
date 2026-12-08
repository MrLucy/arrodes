use serde::{Deserialize, Serialize};
#[cfg(target_os = "macos")]
use tauri::Manager;
use tauri::WebviewWindow;

#[derive(Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub enum PermissionStatus {
    Pending,
    Granted,
    Settings,
    NotRequired,
    Unverified,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Permission {
    Microphone,
    InputMonitoring,
    LocalNetwork,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Permissions {
    microphone: PermissionStatus,
    input_monitoring: PermissionStatus,
    local_network: PermissionStatus,
}

fn ensure_main(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("请在主窗口管理应用权限。".into())
    }
}

#[tauri::command]
pub async fn take_permission_guide(window: WebviewWindow) -> Result<bool, String> {
    ensure_main(&window)?;
    #[cfg(target_os = "macos")]
    return Ok(macos::take_guide(window.app_handle()));

    #[cfg(not(target_os = "macos"))]
    Ok(false)
}

#[tauri::command]
pub async fn get_app_permissions(
    window: WebviewWindow,
    check_local_network: bool,
) -> Result<Permissions, String> {
    ensure_main(&window)?;
    #[cfg(target_os = "macos")]
    return macos::get(check_local_network).await;

    #[cfg(not(target_os = "macos"))]
    {
        let _ = check_local_network;
        Ok(Permissions {
            microphone: PermissionStatus::NotRequired,
            input_monitoring: PermissionStatus::NotRequired,
            local_network: PermissionStatus::NotRequired,
        })
    }
}

#[tauri::command]
pub async fn request_app_permission(
    window: WebviewWindow,
    permission: Permission,
) -> Result<PermissionStatus, String> {
    ensure_main(&window)?;
    #[cfg(target_os = "macos")]
    return macos::request(window.app_handle(), permission).await;

    #[cfg(not(target_os = "macos"))]
    {
        let _ = permission;
        Ok(PermissionStatus::NotRequired)
    }
}

#[tauri::command]
pub async fn open_app_permission_settings(
    window: WebviewWindow,
    permission: Permission,
) -> Result<(), String> {
    ensure_main(&window)?;
    #[cfg(target_os = "macos")]
    {
        let url = match permission {
            Permission::Microphone => {
                "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone"
            }
            Permission::InputMonitoring => {
                "x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent"
            }
            Permission::LocalNetwork => {
                "x-apple.systempreferences:com.apple.preference.security?Privacy_LocalNetwork"
            }
        };
        tauri_plugin_opener::open_url(url, None::<&str>)
            .map_err(|_| "无法打开系统设置。请前往「隐私与安全性」开启对应权限。".into())
    }

    #[cfg(not(target_os = "macos"))]
    {
        let _ = permission;
        Err("该平台没有此系统权限设置。".into())
    }
}

#[cfg(target_os = "macos")]
pub(crate) use macos::{PermissionGuide, ensure_local_network_access};

#[cfg(target_os = "macos")]
mod macos {
    use std::{
        ffi::c_void,
        path::Path,
        sync::atomic::{AtomicBool, Ordering},
    };

    use tauri::{AppHandle, Manager, async_runtime::spawn_blocking};
    use tokio::sync::oneshot;

    use super::{Permission, PermissionStatus, Permissions};
    use crate::app_config::{AppConfig, config_path, with_storage_lock};

    const GUIDE_SHOWN_KEY: &str = "permissionGuideShown";
    const CHECK_ERROR: &str = "无法检查系统权限，请重试。";

    #[derive(Default)]
    pub(crate) struct PermissionGuide(AtomicBool);

    unsafe extern "C" {
        fn arrodes_microphone_permission() -> i32;
        fn arrodes_request_microphone_permission(
            context: *mut c_void,
            complete: extern "C" fn(*mut c_void, i32),
        );
        fn arrodes_input_monitoring_permission(request: bool) -> i32;
        fn arrodes_local_network_permission_required() -> bool;
        fn arrodes_check_local_network_permission() -> i32;
    }

    fn native_status(status: i32) -> PermissionStatus {
        match status {
            0 => PermissionStatus::Pending,
            1 => PermissionStatus::Granted,
            2 => PermissionStatus::Settings,
            3 => PermissionStatus::NotRequired,
            _ => PermissionStatus::Unverified,
        }
    }

    fn mark_guide_shown(path: &Path) -> Result<bool, String> {
        let mut config = AppConfig::open(path)?;
        if config.get::<bool>(GUIDE_SHOWN_KEY)? == Some(true)
            || config.get::<bool>("permissionSetupCompleted")? == Some(true)
        {
            return Ok(false);
        }
        config.set(GUIDE_SHOWN_KEY, true)?;
        Ok(true)
    }

    pub fn take_guide(app: &AppHandle) -> bool {
        if app
            .state::<PermissionGuide>()
            .0
            .swap(true, Ordering::Relaxed)
        {
            return false;
        }
        with_storage_lock(app, || mark_guide_shown(&config_path(app)?)).unwrap_or_else(|error| {
            eprintln!("无法读取权限引导状态。{error}");
            false
        })
    }

    async fn check_local_network() -> Result<PermissionStatus, String> {
        spawn_blocking(|| native_status(unsafe { arrodes_check_local_network_permission() }))
            .await
            .map_err(|_| CHECK_ERROR.into())
    }

    pub(crate) async fn ensure_local_network_access() -> Result<(), String> {
        match check_local_network().await? {
            PermissionStatus::Granted | PermissionStatus::NotRequired => Ok(()),
            PermissionStatus::Unverified => {
                Err("无法确认局域网权限，请检查网络连接后重试。".into())
            }
            _ => Err(
                "请在「系统设置 → 隐私与安全性 → 本地网络」中允许 Arrodes，再开启设备发现。".into(),
            ),
        }
    }

    pub async fn get(check_network: bool) -> Result<Permissions, String> {
        let microphone = native_status(unsafe { arrodes_microphone_permission() });
        let input_monitoring = native_status(unsafe { arrodes_input_monitoring_permission(false) });
        let local_network = if !unsafe { arrodes_local_network_permission_required() } {
            PermissionStatus::NotRequired
        } else if check_network {
            check_local_network().await?
        } else {
            PermissionStatus::Pending
        };
        Ok(Permissions {
            microphone,
            input_monitoring,
            local_network,
        })
    }

    pub async fn request(
        app: &AppHandle,
        permission: Permission,
    ) -> Result<PermissionStatus, String> {
        if matches!(permission, Permission::LocalNetwork) {
            return check_local_network().await;
        }

        let (sender, receiver) = oneshot::channel();
        app.run_on_main_thread(move || match permission {
            Permission::Microphone => {
                let status = native_status(unsafe { arrodes_microphone_permission() });
                if status == PermissionStatus::Pending {
                    let context = Box::into_raw(Box::new(sender)).cast();
                    // The native completion block takes ownership of the sender.
                    unsafe { arrodes_request_microphone_permission(context, microphone_requested) };
                } else {
                    let _ = sender.send(status);
                }
            }
            Permission::InputMonitoring => {
                let _ = sender.send(native_status(unsafe {
                    arrodes_input_monitoring_permission(true)
                }));
            }
            Permission::LocalNetwork => unreachable!(),
        })
        .map_err(|_| CHECK_ERROR.to_owned())?;
        receiver.await.map_err(|_| CHECK_ERROR.into())
    }

    extern "C" fn microphone_requested(context: *mut c_void, status: i32) {
        let sender = unsafe { Box::from_raw(context.cast::<oneshot::Sender<PermissionStatus>>()) };
        let _ = sender.send(native_status(status));
    }

    #[cfg(test)]
    #[test]
    fn offers_the_guide_once_and_respects_legacy_completion() {
        let temp = tempfile::tempdir().unwrap();
        let fresh = temp.path().join("fresh.json");
        assert!(mark_guide_shown(&fresh).unwrap());
        assert!(!mark_guide_shown(&fresh).unwrap());

        let legacy = temp.path().join("legacy.json");
        AppConfig::open(&legacy)
            .unwrap()
            .set("permissionSetupCompleted", true)
            .unwrap();
        assert!(!mark_guide_shown(&legacy).unwrap());
    }
}
