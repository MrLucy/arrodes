use std::{
    borrow::Cow,
    collections::HashMap,
    io,
    net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, SocketAddrV6, TcpListener, TcpStream},
    path::PathBuf,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
    thread,
    time::{Duration, Instant},
};

use base64::{Engine, engine::general_purpose::STANDARD};
use if_addrs::IfAddr;
use mdns_sd::{ResolvedService, ScopedIp, ServiceInfo};
use rustls::{
    ClientConfig, ClientConnection, RootCertStore, ServerConfig, ServerConnection, StreamOwned,
    pki_types::{CertificateDer, PrivatePkcs8KeyDer, ServerName},
};
use serde::Serialize;
use socket2::{Domain, Protocol, Socket, Type};
use tauri::{
    Manager, WebviewWindow,
    ipc::{Channel, InvokeBody, Request},
};
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use tauri_plugin_dialog::DialogExt;
use uuid::Uuid;

use super::{
    LanDiscovery, STATE_ERROR, clean_name,
    transfer_files::{
        self, Entry, Offer, ReceiveProgress, Reply, Selection, StagedDrop, check_running,
        read_frame, write_frame,
    },
};

const PROTOCOL_VERSION: &str = "1";
const PROGRESS_INTERVAL: Duration = Duration::from_millis(150);
const OFFER_TIMEOUT: Duration = Duration::from_secs(90);
const DATA_TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Clone)]
pub(super) struct Peer {
    addresses: Vec<SocketAddr>,
    hostname: String,
    certificate: Vec<u8>,
}

impl Peer {
    pub(super) fn resolve(service: &ResolvedService, id: &str) -> Option<Self> {
        let hostname = format!("arrodes-{id}.local");
        if service.get_property_val_str("transfer") != Some(PROTOCOL_VERSION)
            || service.port == 0
            || !service
                .host
                .trim_end_matches('.')
                .eq_ignore_ascii_case(&hostname)
        {
            return None;
        }
        let encoded = (0..4)
            .map_while(|index| service.get_property_val_str(&format!("cert{index}")))
            .collect::<String>();
        let certificate = STANDARD.decode(encoded).ok()?;
        if certificate.is_empty() {
            return None;
        }
        let mut addresses: Vec<_> = service
            .get_addresses()
            .iter()
            .filter_map(|address| match address {
                ScopedIp::V4(address) => {
                    Some(SocketAddr::new((*address.addr()).into(), service.port))
                }
                ScopedIp::V6(address) => Some(
                    SocketAddrV6::new(*address.addr(), service.port, 0, address.scope_id().index)
                        .into(),
                ),
                _ => None,
            })
            .collect();
        addresses.sort_by_key(|address| !address.is_ipv4());
        Some(Self {
            addresses,
            hostname,
            certificate,
        })
    }
}

fn on_link(address: IpAddr) -> bool {
    let address = address.to_canonical();
    if address.is_unspecified() || address.is_multicast() {
        return false;
    }
    if_addrs::get_if_addrs().is_ok_and(|interfaces| {
        interfaces
            .iter()
            .any(|interface| match (&interface.addr, address) {
                (IfAddr::V4(local), IpAddr::V4(peer)) => {
                    (u32::from(local.ip) ^ u32::from(peer)) & u32::from(local.netmask) == 0
                }
                (IfAddr::V6(local), IpAddr::V6(peer)) => {
                    (u128::from(local.ip) ^ u128::from(peer)) & u128::from(local.netmask) == 0
                }
                _ => false,
            })
    })
}

#[derive(Clone, Default)]
pub(crate) struct TransferInbox(Arc<Mutex<Option<IncomingJob>>>);

struct IncomingJob {
    view: IncomingTransfer,
    decision: Option<mpsc::Sender<bool>>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct IncomingTransfer {
    id: Uuid,
    sender: String,
    file_name: String,
    total: u64,
    transferred: u64,
    phase: ReceivePhase,
    error: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
enum ReceivePhase {
    Pending,
    Receiving,
    Failed,
}

impl TransferInbox {
    fn notify(&self, available: bool) {
        #[cfg(target_os = "macos")]
        crate::notch_panel::set_lan_receive_available(available);
        #[cfg(not(target_os = "macos"))]
        let _ = available;
    }

    fn update(&self, id: Uuid, change: impl FnOnce(&mut IncomingTransfer)) {
        if let Some(job) = self
            .0
            .lock()
            .unwrap()
            .as_mut()
            .filter(|job| job.view.id == id)
        {
            change(&mut job.view);
        }
    }

    fn clear(&self, id: Uuid) {
        let mut current = self.0.lock().unwrap();
        if current.as_ref().is_some_and(|job| job.view.id == id) {
            current.take();
            self.notify(false);
        }
    }
}

pub(super) struct TransferServer {
    pub(super) stop: Arc<AtomicBool>,
    port: u16,
    hostname: String,
    certificate: String,
}

impl TransferServer {
    pub(super) fn start(
        hostname: &str,
        inbox: TransferInbox,
        directory: impl Fn() -> Result<PathBuf, String> + Send + 'static,
    ) -> Result<Self, Box<dyn std::error::Error>> {
        let listener =
            dual_stack_listener().or_else(|_| TcpListener::bind((Ipv4Addr::UNSPECIFIED, 0)))?;
        Self::serve(listener, hostname, inbox, directory)
    }

    #[cfg(debug_assertions)]
    pub(super) fn loopback(
        hostname: &str,
        inbox: TransferInbox,
        directory: impl Fn() -> Result<PathBuf, String> + Send + 'static,
    ) -> Result<(Self, Peer), Box<dyn std::error::Error>> {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?;
        let address = listener.local_addr()?;
        let server = Self::serve(listener, hostname, inbox, directory)?;
        let peer = Peer {
            addresses: vec![address],
            hostname: hostname.to_owned(),
            certificate: STANDARD.decode(&server.certificate)?,
        };
        Ok((server, peer))
    }

    fn serve(
        listener: TcpListener,
        hostname: &str,
        inbox: TransferInbox,
        directory: impl Fn() -> Result<PathBuf, String> + Send + 'static,
    ) -> Result<Self, Box<dyn std::error::Error>> {
        let identity = rcgen::generate_simple_self_signed(vec![hostname.to_owned()])?;
        let certificate = STANDARD.encode(identity.cert.der());
        let config = ServerConfig::builder()
            .with_no_client_auth()
            .with_single_cert(
                vec![identity.cert.der().clone()],
                PrivatePkcs8KeyDer::from(identity.signing_key.serialize_der()).into(),
            )?;
        listener.set_nonblocking(true)?;
        let port = listener.local_addr()?.port();
        let stop = Arc::new(AtomicBool::new(false));
        let listening = stop.clone();
        let config = Arc::new(config);
        thread::Builder::new()
            .name("arrodes-lan-receive".into())
            .spawn(move || {
                while !listening.load(Ordering::Acquire) {
                    match listener.accept() {
                        Ok((socket, address)) if on_link(address.ip()) => {
                            let _ = receive_connection(
                                socket,
                                config.clone(),
                                &inbox,
                                &directory,
                                &listening,
                            );
                        }
                        Ok(_) => {}
                        Err(error) if error.kind() == io::ErrorKind::WouldBlock => {
                            thread::sleep(Duration::from_millis(80))
                        }
                        Err(_) => break,
                    }
                }
            })?;
        Ok(Self {
            stop,
            port,
            hostname: hostname.to_owned(),
            certificate,
        })
    }

    pub(super) fn advertisement(
        &self,
        service_type: &str,
        id: &str,
        name: &str,
    ) -> mdns_sd::Result<ServiceInfo> {
        let mut properties = vec![
            ("name".into(), name.to_owned()),
            ("os".into(), std::env::consts::OS.into()),
            ("transfer".into(), PROTOCOL_VERSION.into()),
        ];
        for (index, chunk) in self.certificate.as_bytes().chunks(180).enumerate() {
            properties.push((
                format!("cert{index}"),
                String::from_utf8_lossy(chunk).into_owned(),
            ));
        }
        let properties: Vec<_> = properties
            .iter()
            .map(|(key, value)| (key.as_str(), value.as_str()))
            .collect();
        ServiceInfo::new(
            service_type,
            id,
            &format!("{}.", self.hostname),
            "",
            self.port,
            &properties[..],
        )
        .map(ServiceInfo::enable_addr_auto)
    }
}

impl Drop for TransferServer {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Release);
    }
}

fn dual_stack_listener() -> io::Result<TcpListener> {
    let socket = Socket::new(Domain::IPV6, Type::STREAM, Some(Protocol::TCP))?;
    socket.set_only_v6(false)?;
    socket.bind(&SocketAddr::from((Ipv6Addr::UNSPECIFIED, 0)).into())?;
    socket.listen(8)?;
    Ok(socket.into())
}

fn receive_connection(
    socket: TcpStream,
    config: Arc<ServerConfig>,
    inbox: &TransferInbox,
    directory: &impl Fn() -> Result<PathBuf, String>,
    stop: &AtomicBool,
) -> io::Result<()> {
    // Accepted sockets can inherit the listener's nonblocking mode on some platforms.
    socket.set_nonblocking(false)?;
    socket.set_read_timeout(Some(Duration::from_secs(8)))?;
    socket.set_write_timeout(Some(DATA_TIMEOUT))?;
    let connection = ServerConnection::new(config).map_err(io::Error::other)?;
    let mut stream = StreamOwned::new(connection, socket);
    let offer: Offer = read_frame(&mut stream)?;
    offer.validate()?;
    let (file_name, total) = offer
        .first_item()
        .ok_or_else(|| io::Error::other("传输清单为空。"))?;
    check_running(stop)?;
    let id = Uuid::new_v4();
    let view = IncomingTransfer {
        id,
        sender: clean_name(&offer.sender).unwrap_or_else(|| "附近的设备".into()),
        file_name: file_name.to_owned(),
        total,
        transferred: 0,
        phase: ReceivePhase::Pending,
        error: None,
    };
    let (sender, decision) = mpsc::channel();
    {
        let mut current = inbox.0.lock().unwrap();
        if current.as_ref().is_some_and(|job| {
            matches!(
                job.view.phase,
                ReceivePhase::Pending | ReceivePhase::Receiving
            )
        }) {
            return write_frame(&mut stream, &Reply::Failed);
        }
        *current = Some(IncomingJob {
            view,
            decision: Some(sender),
        });
        inbox.notify(true);
    }

    let until = Instant::now() + OFFER_TIMEOUT;
    let accepted = loop {
        if stop.load(Ordering::Acquire) || Instant::now() >= until {
            break false;
        }
        match decision.recv_timeout(Duration::from_millis(200)) {
            Ok(accepted) => break accepted,
            Err(mpsc::RecvTimeoutError::Disconnected) => break false,
            Err(mpsc::RecvTimeoutError::Timeout) => {}
        }
    };
    if !accepted {
        inbox.clear(id);
        return write_frame(&mut stream, &Reply::Decline);
    }

    inbox.update(id, |view| view.phase = ReceivePhase::Receiving);
    let result = (|| {
        check_running(stop)?;
        let root = directory().map_err(io::Error::other)?;
        stream.sock.set_read_timeout(Some(DATA_TIMEOUT))?;
        write_frame(&mut stream, &Reply::Accept)?;
        let mut last = Instant::now();
        let mut file_size = total;
        transfer_files::receive(&offer, &root, &mut stream, stop, |event| match event {
            ReceiveProgress::File { name, bytes } => {
                last = Instant::now();
                file_size = bytes;
                inbox.update(id, |view| {
                    view.file_name = name.to_owned();
                    view.total = bytes;
                    view.transferred = 0;
                });
            }
            ReceiveProgress::Bytes(bytes)
                if bytes == file_size || last.elapsed() >= PROGRESS_INTERVAL =>
            {
                last = Instant::now();
                inbox.update(id, |view| view.transferred = bytes);
            }
            ReceiveProgress::Bytes(_) => {}
        })
    })();
    match result {
        Ok(_) => {
            inbox.clear(id);
            write_frame(&mut stream, &Reply::Done)
        }
        Err(error) => {
            inbox.update(id, |view| {
                view.phase = ReceivePhase::Failed;
                view.error = Some(format!("接收失败：{error}"));
            });
            let _ = write_frame(&mut stream, &Reply::Failed);
            Err(error)
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SendProgress {
    phase: &'static str,
    transferred: u64,
    total: u64,
}

fn send_selection(
    paths: Vec<PathBuf>,
    sender: String,
    peer: Peer,
    stop: &AtomicBool,
    mut progress: impl FnMut(SendProgress),
) -> Result<(), String> {
    let selection =
        Selection::scan(paths, sender, stop).map_err(|error| format!("无法准备文件：{error}"))?;
    let total = selection
        .offer
        .validate()
        .map_err(|error| error.to_string())?;
    let mut report = |phase, transferred| {
        progress(SendProgress {
            phase,
            transferred,
            total,
        })
    };
    report("connecting", 0);

    let mut roots = RootCertStore::empty();
    roots
        .add(CertificateDer::from(peer.certificate))
        .map_err(|_| "无法验证对方设备的传输证书。")?;
    let config = ClientConfig::builder()
        .with_root_certificates(roots)
        .with_no_client_auth();
    let hostname = ServerName::try_from(peer.hostname).map_err(|_| "对方设备地址无效。")?;
    let socket = peer
        .addresses
        .into_iter()
        .take(12)
        .filter(|address| on_link(address.ip()))
        .find_map(|address| {
            check_running(stop).ok()?;
            TcpStream::connect_timeout(&address, Duration::from_secs(2)).ok()
        })
        .ok_or("无法连接到对方设备，请确认双方仍在同一局域网。")?;
    let result = (|| -> io::Result<Reply> {
        socket.set_read_timeout(Some(DATA_TIMEOUT))?;
        socket.set_write_timeout(Some(DATA_TIMEOUT))?;
        let connection =
            ClientConnection::new(Arc::new(config), hostname).map_err(io::Error::other)?;
        let mut stream = StreamOwned::new(connection, socket);
        check_running(stop)?;
        write_frame(&mut stream, &selection.offer)?;
        report("waiting", 0);
        stream
            .sock
            .set_read_timeout(Some(OFFER_TIMEOUT + Duration::from_secs(5)))?;
        match read_frame(&mut stream)? {
            Reply::Accept => {}
            Reply::Decline => return Ok(Reply::Decline),
            _ => return Ok(Reply::Failed),
        }
        report("sending", 0);
        stream.sock.set_read_timeout(Some(DATA_TIMEOUT))?;
        let mut last = Instant::now();
        selection.send(&mut stream, stop, |bytes| {
            if last.elapsed() >= PROGRESS_INTERVAL {
                last = Instant::now();
                report("sending", bytes);
            }
        })?;
        report("confirming", total);
        read_frame(&mut stream)
    })()
    .map_err(|error| format!("传输中断：{error}"))?;
    match result {
        Reply::Done => Ok(()),
        Reply::Decline => Err("对方拒绝了传输，或接收请求已超时。".into()),
        _ => Err("对方未能保存本次传输，请检查接收设备。".into()),
    }
}

fn main_window(window: &WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Err("请在主窗口操作局域网传输。".into());
    }
    Ok(())
}

fn receive_window(window: &WebviewWindow) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    if window.label() == "notch-panel" {
        return Ok(());
    }
    main_window(window)
}

#[derive(Default)]
pub(crate) struct DropStaging(Mutex<HashMap<Uuid, StagedDrop>>);

impl DropStaging {
    pub(crate) fn clear(&self) {
        if let Ok(mut stages) = self.0.lock() {
            stages.clear();
        }
    }

    fn take(&self, id: Uuid) -> Result<Option<StagedDrop>, String> {
        Ok(self
            .0
            .lock()
            .map_err(|_| STATE_ERROR.to_owned())?
            .remove(&id))
    }
}

#[tauri::command]
pub(crate) async fn begin_lan_drop(
    window: WebviewWindow,
    entries: Vec<Entry>,
) -> Result<Uuid, String> {
    main_window(&window)?;
    let stage =
        StagedDrop::create(entries).map_err(|error| format!("无法准备拖入的项目：{error}"))?;
    let store = window.state::<DropStaging>();
    let id = Uuid::new_v4();
    store
        .0
        .lock()
        .map_err(|_| STATE_ERROR.to_owned())?
        .insert(id, stage);
    Ok(id)
}

#[tauri::command]
pub(crate) fn write_lan_drop_chunk(
    window: WebviewWindow,
    request: Request<'_>,
) -> Result<(), String> {
    main_window(&window)?;
    let field = |key: &str| {
        request
            .headers()
            .get(key)
            .and_then(|value| value.to_str().ok())
            .ok_or("拖入文件的分段标识无效。")
    };
    let id = Uuid::parse_str(field("x-arrodes-drop")?).map_err(|_| "拖入项目标识无效。")?;
    let index: usize = field("x-arrodes-index")?
        .parse()
        .map_err(|_| "拖入文件索引无效。")?;
    let offset: u64 = field("x-arrodes-offset")?
        .parse()
        .map_err(|_| "拖入文件位置无效。")?;
    let bytes = match request.body() {
        InvokeBody::Raw(bytes) => Cow::Borrowed(bytes.as_slice()),
        InvokeBody::Json(value) => {
            let values = value
                .as_array()
                .filter(|values| values.len() <= transfer_files::DROP_CHUNK_SIZE)
                .ok_or("无法读取拖入文件的内容。")?;
            let bytes: Option<Vec<u8>> = values
                .iter()
                .map(|value| u8::try_from(value.as_u64()?).ok())
                .collect();
            Cow::Owned(bytes.ok_or("拖入文件的数据分段无效。")?)
        }
    };
    let store = window.state::<DropStaging>();
    let mut stages = store.0.lock().map_err(|_| STATE_ERROR.to_owned())?;
    let stage = stages.get_mut(&id).ok_or("拖入的文件已失效。")?;
    stage
        .append(index, offset, &bytes)
        .map_err(|error| format!("读取拖入文件失败：{error}"))
}

#[tauri::command]
pub(crate) fn discard_lan_drop(window: WebviewWindow, id: Uuid) -> Result<(), String> {
    main_window(&window)?;
    window.state::<DropStaging>().take(id)?;
    Ok(())
}

#[tauri::command]
pub(crate) async fn pick_lan_send_paths(
    window: WebviewWindow,
    folders: bool,
) -> Result<Vec<PathBuf>, String> {
    main_window(&window)?;
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = folders;
        Err("请使用桌面应用选择文件。".into())
    }
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let dialog = window.dialog().file().set_parent(&window);
        let paths = if folders {
            dialog.blocking_pick_folders()
        } else {
            dialog.blocking_pick_files()
        };
        paths
            .unwrap_or_default()
            .into_iter()
            .map(|path| path.into_path().map_err(|error| error.to_string()))
            .collect()
    }
}

#[tauri::command]
pub(crate) async fn send_lan_files(
    window: WebviewWindow,
    id: String,
    paths: Vec<PathBuf>,
    staged: Option<Uuid>,
    progress: Channel<SendProgress>,
) -> Result<(), String> {
    main_window(&window)?;
    let store = window.state::<DropStaging>();
    let staged = staged
        .map(|id| {
            store
                .take(id)?
                .ok_or_else(|| "拖入的文件已失效。".to_owned())
        })
        .transpose()?;
    let (device, sender, stop) = window.state::<LanDiscovery>().transfer_target(&id)?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut paths = paths;
        let _directory = if let Some(staged) = staged {
            let (directory, roots) = staged.finish().map_err(|error| error.to_string())?;
            paths.extend(roots);
            Some(directory)
        } else {
            None
        };
        send_selection(paths, sender, device.peer, &stop, |event| {
            let _ = progress.send(event);
        })
    })
    .await
    .map_err(|error| format!("无法执行局域网传输：{error}"))?
}

#[tauri::command]
pub(crate) fn get_lan_incoming(window: WebviewWindow) -> Result<Option<IncomingTransfer>, String> {
    receive_window(&window)?;
    let inbox = window.state::<TransferInbox>();
    let current = inbox.0.lock().map_err(|_| STATE_ERROR.to_owned())?;
    Ok(current.as_ref().map(|job| job.view.clone()))
}

#[tauri::command]
pub(crate) fn respond_lan_incoming(
    window: WebviewWindow,
    id: Uuid,
    accept: bool,
) -> Result<(), String> {
    receive_window(&window)?;
    let inbox = window.state::<TransferInbox>();
    let mut current = inbox.0.lock().map_err(|_| STATE_ERROR.to_owned())?;
    let job = current
        .as_mut()
        .filter(|job| job.view.id == id)
        .ok_or("接收请求已失效。")?;
    let decision = job.decision.take().ok_or("接收请求已处理。")?;
    decision.send(accept).map_err(|_| "接收请求已失效。")?;
    if accept {
        job.view.phase = ReceivePhase::Receiving;
    } else {
        current.take();
        inbox.notify(false);
    }
    Ok(())
}

#[tauri::command]
pub(crate) fn dismiss_lan_incoming(window: WebviewWindow, id: Uuid) -> Result<(), String> {
    receive_window(&window)?;
    let inbox = window.state::<TransferInbox>();
    let mut current = inbox.0.lock().map_err(|_| STATE_ERROR.to_owned())?;
    if current
        .as_ref()
        .is_some_and(|job| job.view.id == id && job.view.phase == ReceivePhase::Failed)
    {
        current.take();
        inbox.notify(false);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs, path::Path};

    fn local_peer(server: &TransferServer, hostname: &str) -> Peer {
        Peer {
            addresses: vec![SocketAddr::new(Ipv4Addr::LOCALHOST.into(), server.port)],
            hostname: hostname.into(),
            certificate: STANDARD.decode(&server.certificate).unwrap(),
        }
    }

    fn decide_when_pending(inbox: &TransferInbox, accept: bool, expected_bytes: u64) {
        let until = Instant::now() + Duration::from_secs(5);
        loop {
            {
                let mut current = inbox.0.lock().unwrap();
                if let Some(job) = current.as_mut() {
                    assert_eq!(job.view.total, expected_bytes);
                    assert_eq!(job.view.phase, ReceivePhase::Pending);
                    job.decision.take().unwrap().send(accept).unwrap();
                    return;
                }
            }
            assert!(Instant::now() < until, "transfer offer was not received");
            thread::sleep(Duration::from_millis(15));
        }
    }

    fn received_batch(inbox: &TransferInbox, destination: &Path) -> PathBuf {
        assert!(inbox.0.lock().unwrap().is_none());
        let mut entries = destination.read_dir().unwrap();
        let batch = entries.next().unwrap().unwrap().path();
        assert!(entries.next().is_none());
        batch
    }

    #[test]
    fn encrypted_transfer_preserves_folders_and_waits_for_saved_confirmation() {
        let temporary = tempfile::tempdir().unwrap();
        let folder = temporary.path().join("照片");
        fs::create_dir_all(folder.join("空文件夹")).unwrap();
        fs::create_dir(folder.join("原图")).unwrap();
        let contents = vec![42; 300_000];
        fs::write(folder.join("原图").join("image.dat"), &contents).unwrap();
        let file = temporary.path().join("说明.txt");
        fs::write(&file, b"readme").unwrap();
        let bytes = (contents.len() + 6) as u64;
        let destination = temporary.path().join("Downloads");
        let inbox = TransferInbox::default();
        let hostname = "arrodes-transfer-test.local";
        let root = destination.clone();
        let server =
            TransferServer::start(hostname, inbox.clone(), move || Ok(root.clone())).unwrap();
        let peer = local_peer(&server, hostname);
        let sender = thread::spawn(move || {
            let mut phases = Vec::new();
            send_selection(
                vec![folder, file],
                "测试电脑".into(),
                peer,
                &AtomicBool::new(false),
                |event| {
                    assert_eq!(event.total, bytes);
                    phases.push(event.phase);
                },
            )
            .unwrap();
            assert!(phases.starts_with(&["connecting", "waiting", "sending"]));
            assert_eq!(phases.last(), Some(&"confirming"));
        });
        assert!(!destination.exists());
        decide_when_pending(&inbox, true, bytes - 6);
        sender.join().unwrap();
        let batch = received_batch(&inbox, &destination);
        assert_eq!(
            fs::read(batch.join("照片/原图/image.dat")).unwrap(),
            contents
        );
        assert_eq!(fs::read(batch.join("说明.txt")).unwrap(), b"readme");
        assert!(batch.join("照片/空文件夹").is_dir());
    }

    #[test]
    fn declining_creates_no_files() {
        let temporary = tempfile::tempdir().unwrap();
        let file = temporary.path().join("example.txt");
        fs::write(&file, b"example").unwrap();
        let destination = temporary.path().join("Downloads");
        let inbox = TransferInbox::default();
        let hostname = "arrodes-decline-test.local";
        let root = destination.clone();
        let server =
            TransferServer::start(hostname, inbox.clone(), move || Ok(root.clone())).unwrap();
        let peer = local_peer(&server, hostname);
        let sender = thread::spawn(move || {
            send_selection(
                vec![file],
                "测试电脑".into(),
                peer,
                &AtomicBool::new(false),
                |_| {},
            )
        });
        decide_when_pending(&inbox, false, 7);
        assert!(sender.join().unwrap().unwrap_err().contains("拒绝"));
        assert!(!destination.exists());
    }

    #[cfg(debug_assertions)]
    #[test]
    fn virtual_peer_transfers_via_the_local_receive_inbox() {
        let temporary = tempfile::tempdir().unwrap();
        let source = temporary.path().join("测试.txt");
        fs::write(&source, b"loopback").unwrap();
        let destination = temporary.path().join("virtual-device-test");
        let root = destination.clone();
        let inbox = TransferInbox::default();
        let (_server, peer) =
            TransferServer::loopback("arrodes-virtual-test.local", inbox.clone(), move || {
                Ok(root.clone())
            })
            .unwrap();
        assert_eq!(peer.addresses.len(), 1);
        assert_eq!(peer.addresses[0].ip(), IpAddr::V4(Ipv4Addr::LOCALHOST));

        let sender = thread::spawn(move || {
            send_selection(
                vec![source],
                "本机开发测试".into(),
                peer,
                &AtomicBool::new(false),
                |_| {},
            )
        });
        decide_when_pending(&inbox, true, 8);
        sender.join().unwrap().unwrap();
        let batch = received_batch(&inbox, &destination);
        assert_eq!(fs::read(batch.join("测试.txt")).unwrap(), b"loopback");
    }

    #[test]
    #[ignore = "requires a multicast-capable local interface"]
    fn discovered_peer_can_receive_over_the_advertised_tls_endpoint() {
        use mdns_sd::{ServiceDaemon, ServiceEvent};

        let temporary = tempfile::tempdir().unwrap();
        let source = temporary.path().join("送信.txt");
        fs::write(&source, b"discovered").unwrap();
        let destination = temporary.path().join("received");
        let inbox = TransferInbox::default();
        let id = Uuid::new_v4().simple().to_string();
        let hostname = format!("arrodes-{id}.local");
        let root = destination.clone();
        let server =
            TransferServer::start(&hostname, inbox.clone(), move || Ok(root.clone())).unwrap();
        let broadcast = ServiceDaemon::new_with_port(43877).unwrap();
        let browse = ServiceDaemon::new_with_port(43877).unwrap();
        let service_type = "_arrodes-test._tcp.local.";
        broadcast
            .register(server.advertisement(service_type, &id, "接收设备").unwrap())
            .unwrap();
        let events = browse.browse(service_type).unwrap();
        let peer = loop {
            match events.recv_timeout(Duration::from_secs(8)).unwrap() {
                ServiceEvent::ServiceResolved(service) if service.fullname.starts_with(&id) => {
                    break Peer::resolve(&service, &id).unwrap();
                }
                _ => {}
            }
        };
        let sender = thread::spawn(move || {
            send_selection(
                vec![source],
                "发送设备".into(),
                peer,
                &AtomicBool::new(false),
                |_| {},
            )
        });
        decide_when_pending(&inbox, true, 10);
        sender.join().unwrap().unwrap();
        assert_eq!(
            fs::read(received_batch(&inbox, &destination).join("送信.txt")).unwrap(),
            b"discovered"
        );
        broadcast
            .shutdown()
            .unwrap()
            .recv_timeout(Duration::from_secs(1))
            .unwrap();
        browse
            .shutdown()
            .unwrap()
            .recv_timeout(Duration::from_secs(1))
            .unwrap();
    }
}
