use std::{
    collections::BTreeMap,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};

use mdns_sd::{ServiceDaemon, ServiceEvent};
use serde::Serialize;
#[cfg(debug_assertions)]
use tauri::WebviewWindow;
use tauri::{AppHandle, Manager, State};
use uuid::Uuid;

pub(crate) mod settings;
pub(crate) mod transfer;
mod transfer_files;

use transfer::{Peer, TransferInbox, TransferServer};

const SERVICE_TYPE: &str = "_arrodes._tcp.local.";
const RECORD_TTL_SECONDS: u32 = 30;
const MAX_NAME_CHARS: usize = 60;
const STATE_ERROR: &str = "无法读取局域网搜索状态。";

#[derive(Clone, Serialize)]
pub(crate) struct Device {
    id: String,
    name: String,
    platform: &'static str,
    #[cfg(debug_assertions)]
    simulated: bool,
    #[serde(skip)]
    peer: Peer,
}

#[derive(Default, Serialize)]
pub(crate) struct DiscoverySnapshot {
    enabled: bool,
    devices: Vec<Device>,
    #[cfg(debug_assertions)]
    #[serde(rename = "virtualDevice")]
    virtual_device: Option<Device>,
}

#[derive(Default)]
pub(crate) struct LanDiscovery {
    active: Mutex<Option<ActiveDiscovery>>,
    #[cfg(debug_assertions)]
    virtual_device: Mutex<Option<VirtualDevice>>,
}

impl LanDiscovery {
    pub(crate) fn stop(&self) {
        if let Ok(mut active) = self.active.lock() {
            active.take();
        }
        #[cfg(debug_assertions)]
        if let Ok(mut virtual_device) = self.virtual_device.lock() {
            virtual_device.take();
        }
    }

    fn transfer_target(&self, id: &str) -> Result<(Device, String, Arc<AtomicBool>), String> {
        #[cfg(debug_assertions)]
        if let Some(device) = self
            .virtual_device
            .lock()
            .map_err(|_| STATE_ERROR.to_owned())?
            .as_ref()
            .filter(|device| device.info.id == id)
        {
            return Ok((
                device.info.clone(),
                "本机开发测试".into(),
                device.server.stop.clone(),
            ));
        }
        let active = self.active.lock().map_err(|_| STATE_ERROR.to_owned())?;
        let discovery = active.as_ref().ok_or("请先开启局域网搜索。")?;
        let devices = discovery
            .devices
            .lock()
            .map_err(|_| STATE_ERROR.to_owned())?;
        let device = devices.get(id).ok_or("对方设备已离线，请重新搜索。")?;
        Ok((
            device.clone(),
            discovery.name.clone(),
            discovery.server.stop.clone(),
        ))
    }
}

#[cfg(debug_assertions)]
struct VirtualDevice {
    info: Device,
    server: TransferServer,
}

#[cfg(debug_assertions)]
impl VirtualDevice {
    fn start(app: &AppHandle) -> Result<Self, String> {
        let id = Uuid::new_v4().simple().to_string();
        let inbox = app.state::<TransferInbox>().inner().clone();
        let app = app.clone();
        let (server, peer) =
            TransferServer::loopback(&format!("arrodes-{id}.local"), inbox, move || {
                settings::receive_directory(&app).map(|root| root.join("virtual-device-test"))
            })
            .map_err(|error| format!("无法启动本机虚拟设备：{error}"))?;
        Ok(Self {
            info: Device {
                id,
                name: "虚拟笔记本".into(),
                platform: std::env::consts::OS,
                simulated: true,
                peer,
            },
            server,
        })
    }
}

struct ActiveDiscovery {
    daemon: ServiceDaemon,
    devices: Arc<Mutex<BTreeMap<String, Device>>>,
    name: String,
    server: TransferServer,
}

impl ActiveDiscovery {
    fn start(app: &AppHandle, name: String) -> Result<Self, String> {
        Self::bind(app, name).map_err(|error| {
            eprintln!("无法启动局域网搜索：{error}");
            "无法启动局域网搜索，请检查网络连接和局域网权限后重试。".to_owned()
        })
    }

    fn bind(app: &AppHandle, name: String) -> Result<Self, Box<dyn std::error::Error>> {
        let local_id = Uuid::new_v4().simple().to_string();
        let hostname = format!("arrodes-{local_id}.local");
        let inbox = app.state::<TransferInbox>().inner().clone();
        let directory_app = app.clone();
        let server = TransferServer::start(&hostname, inbox, move || {
            settings::receive_directory(&directory_app)
        })?;
        let discovery = Self {
            daemon: ServiceDaemon::new()?,
            devices: Arc::default(),
            name,
            server,
        };
        let mut service =
            discovery
                .server
                .advertisement(SERVICE_TYPE, &local_id, &discovery.name)?;
        service.set_host_ttl(RECORD_TTL_SECONDS)?;
        service.set_other_ttl(RECORD_TTL_SECONDS)?;

        discovery.daemon.register(service)?;
        let events = discovery.daemon.browse(SERVICE_TYPE)?;
        let devices = discovery.devices.clone();
        tauri::async_runtime::spawn(async move {
            while let Ok(event) = events.recv_async().await {
                let Ok(mut devices) = devices.lock() else {
                    break;
                };
                match event {
                    ServiceEvent::ServiceResolved(service) => {
                        let Some(id) = device_id(&service.fullname).filter(|id| id != &local_id)
                        else {
                            continue;
                        };
                        let Some(name) = service.get_property_val_str("name").and_then(clean_name)
                        else {
                            continue;
                        };
                        let Some(peer) = Peer::resolve(&service, &id) else {
                            continue;
                        };
                        let platform = match service.get_property_val_str("os") {
                            Some("macos") => "macos",
                            Some("windows") => "windows",
                            Some("linux") => "linux",
                            _ => "other",
                        };
                        devices.insert(
                            id.clone(),
                            Device {
                                id,
                                name,
                                platform,
                                #[cfg(debug_assertions)]
                                simulated: false,
                                peer,
                            },
                        );
                    }
                    ServiceEvent::ServiceRemoved(_, fullname) => {
                        if let Some(id) = device_id(&fullname) {
                            devices.remove(&id);
                        }
                    }
                    ServiceEvent::SearchStopped(_) => break,
                    _ => {}
                }
            }
        });
        Ok(discovery)
    }
}

impl Drop for ActiveDiscovery {
    fn drop(&mut self) {
        self.server.stop.store(true, Ordering::Release);
        if let Ok(done) = self.daemon.shutdown() {
            // Give the daemon time to withdraw its announcement before exiting.
            let _ = done.recv_timeout(Duration::from_millis(500));
        }
    }
}

fn device_id(fullname: &str) -> Option<String> {
    let (instance, _) = fullname.split_once('.')?;
    (instance.len() == 32).then_some(())?;
    Some(Uuid::parse_str(instance).ok()?.simple().to_string())
}

fn clean_name(name: &str) -> Option<String> {
    let name: String = name
        .trim()
        .chars()
        .filter(|character| !character.is_control())
        .take(MAX_NAME_CHARS)
        .collect();
    (!name.trim().is_empty()).then_some(name)
}

fn snapshot(discovery: &LanDiscovery) -> Result<DiscoverySnapshot, String> {
    let active = discovery
        .active
        .lock()
        .map_err(|_| STATE_ERROR.to_owned())?;
    let devices = match active.as_ref() {
        Some(real) => real
            .devices
            .lock()
            .map_err(|_| STATE_ERROR.to_owned())?
            .values()
            .cloned()
            .collect(),
        None => Vec::new(),
    };
    Ok(DiscoverySnapshot {
        enabled: active.is_some(),
        devices,
        #[cfg(debug_assertions)]
        virtual_device: discovery
            .virtual_device
            .lock()
            .map_err(|_| STATE_ERROR.to_owned())?
            .as_ref()
            .map(|device| device.info.clone()),
    })
}

#[tauri::command]
pub(crate) fn get_lan_discovery(
    discovery: State<'_, LanDiscovery>,
) -> Result<DiscoverySnapshot, String> {
    snapshot(&discovery)
}

#[cfg(debug_assertions)]
#[tauri::command]
pub(crate) fn set_lan_virtual_device(
    window: WebviewWindow,
    enabled: bool,
) -> Result<DiscoverySnapshot, String> {
    if window.label() != "main" {
        return Err("请在主窗口管理本机虚拟设备。".into());
    }
    let discovery = window.state::<LanDiscovery>();
    {
        let mut current = discovery
            .virtual_device
            .lock()
            .map_err(|_| STATE_ERROR.to_owned())?;
        if enabled && current.is_none() {
            *current = Some(VirtualDevice::start(window.app_handle())?);
        } else if !enabled {
            current.take();
        }
    }
    snapshot(&discovery)
}
