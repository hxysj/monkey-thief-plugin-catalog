use crate::transport::{self, secure_call, TransportAuth};
use crate::ServiceError;
use base64::Engine;
use bytes::Bytes;
use http::{header::CONTENT_TYPE, Method, Request, Response, StatusCode};
use http_body_util::{BodyExt, Full, Limited};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::sync::Mutex;
use url::Url;

pub const DISCOVERY_PROTOCOL: &str = "monkey-thief-device-drop-v2";
pub const INPUT_PREFIX: &str = "native-input-";
pub const INPUT_PROTOCOL: &str = "monkey-thief-input-share-v1";
pub const INPUT_ENDPOINT: &str = "/api/input-share/secure";
pub const INPUT_PORT: u16 = 17632;
pub const INPUT_ALTERNATE_PORTS: std::ops::RangeInclusive<u16> = 17652..=17671;
pub const PAIRING_LIFETIME: u64 = 90_000;
pub const REMOTE_DELETED_MESSAGE: &str = "对方已删除该设备，请重新配对。";

pub fn is_input_port(port: u16) -> bool {
    port == INPUT_PORT || INPUT_ALTERNATE_PORTS.contains(&port)
}

pub fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub fn string_value(value: Option<&Value>) -> String {
    value
        .and_then(Value::as_str)
        .unwrap_or_default()
        .trim()
        .to_string()
}

pub fn lan_share_response(data: Value) -> Value {
    json!({ "status": "success", "data": data, "message": "" })
}

pub fn network_error(error: reqwest::Error) -> ServiceError {
    format!("设备连接失败：{}", error.without_url())
}

fn is_remote_deleted_error(error: &str) -> bool {
    error.contains(REMOTE_DELETED_MESSAGE)
}

pub async fn write_json(path: &Path, value: &Value) -> Result<(), ServiceError> {
    if let Some(parent) = path.parent() {
        tokio::fs::create_dir_all(parent)
            .await
            .map_err(|e| e.to_string())?;
    }
    let text = serde_json::to_string_pretty(value).map_err(|e| e.to_string())?;
    tokio::fs::write(path, format!("{text}\n"))
        .await
        .map_err(|e| e.to_string())
}

fn is_lan_ipv4(ip: Ipv4Addr) -> bool {
    ip.is_private() || ip.is_link_local()
}

pub fn available_lan_ips() -> Result<Vec<String>, ServiceError> {
    let interfaces = local_ip_address::list_afinet_netifas().map_err(|e| e.to_string())?;
    let mut ips = Vec::new();
    for (_, ip) in interfaces {
        if let IpAddr::V4(ipv4) = ip {
            if is_lan_ipv4(ipv4) {
                let address = ipv4.to_string();
                if !ips.contains(&address) {
                    ips.push(address);
                }
            }
        }
    }
    Ok(ips)
}

pub fn peer_origin(peer: &Peer) -> Result<String, ServiceError> {
    let ip: Ipv4Addr = peer
        .ip
        .parse()
        .map_err(|_| "请输入局域网 IPv4 地址。".to_string())?;
    if !(ip.is_private() || ip.is_loopback() || ip.is_link_local()) || peer.port == 0 {
        return Err("键鼠共享仅连接局域网地址。".to_string());
    }
    Ok(format!("http://{}:{}", ip, peer.port))
}

fn client_ip(address: SocketAddr) -> String {
    match address.ip() {
        IpAddr::V4(ip) => ip.to_string(),
        IpAddr::V6(ip) => ip
            .to_ipv4_mapped()
            .map(|v4| v4.to_string())
            .unwrap_or_else(|| ip.to_string()),
    }
}

fn is_native_id(id: &str) -> bool {
    (uuid::Uuid::parse_str(id).is_ok() || id.starts_with("native-") || id.starts_with("native_"))
        && id.len() <= 80
        && id
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || character == '-' || character == '_')
}

fn pairing_code(secret: &str) -> String {
    let digest = Sha256::digest(secret.as_bytes());
    format!("{:02X}{:02X}{:02X}", digest[0], digest[1], digest[2])
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Peer {
    pub id: String,
    pub name: String,
    pub ip: String,
    pub port: u16,
    #[serde(default)]
    pub last_seen_at: u64,
    #[serde(default)]
    pub supports_groups: bool,
}

#[derive(Clone, Default, Serialize, Deserialize)]
pub struct TrustedPeer {
    pub peer: Peer,
    pub secret: String,
    #[serde(default)]
    pub secure: bool,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum InputEdge {
    Left,
    Right,
    Top,
    Bottom,
}

#[derive(Clone, Copy, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum InputRole {
    Source,
    Receiver,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InputPreference {
    pub peer_id: String,
    pub role: InputRole,
    pub edge: InputEdge,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InputLayout {
    pub two_rows: bool,
    pub slots: [String; 4],
}

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Config {
    pub id: String,
    pub name: String,
    pub hidden: bool,
    pub peers: Vec<TrustedPeer>,
    pub ignored_peers: Vec<String>,
    #[serde(default)]
    pub remote_deleted_peers: Vec<String>,
    #[serde(default)]
    pub revoked_peers: Vec<TrustedPeer>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub input_preference: Option<InputPreference>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub input_layout: Option<InputLayout>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub input_port: Option<u16>,
}

pub struct Pairing {
    pub peer: Peer,
    pub secret: String,
    pub created_at: u64,
    pub status: String,
}

#[derive(Default)]
pub struct NativeState {
    #[cfg(windows)]
    pub input_share: crate::input_share::Sessions,
    pub config: Config,
    pub nearby: HashMap<String, Peer>,
    pub pairing: HashMap<String, Pairing>,
    pub connecting: HashMap<String, String>,
    pub tasks: HashMap<String, tokio::task::JoinHandle<()>>,
    pub discovery_tasks: HashMap<String, (Peer, tokio::task::JoinHandle<()>)>,
    pub replay: transport::ReplayGuard,
    pub error: String,
}

impl NativeState {
    pub fn stop(&mut self) {
        #[cfg(windows)]
        self.input_share.stop();
        for (_, task) in self.tasks.drain() {
            task.abort();
        }
        for (_, (_, task)) in self.discovery_tasks.drain() {
            task.abort();
        }
        self.replay = transport::ReplayGuard::default();
        self.nearby.clear();
        self.pairing.clear();
        self.connecting.clear();
    }

    pub fn online(&self, id: &str) -> bool {
        let lifetime = if self.config.peers.iter().any(|t| t.peer.id == id) {
            15_000
        } else {
            60_000
        };
        self.nearby
            .get(id)
            .map(|peer| now_millis().saturating_sub(peer.last_seen_at) < lifetime)
            .unwrap_or(false)
    }

    pub fn authenticate(&self, id: &str) -> Option<TrustedPeer> {
        self.config
            .peers
            .iter()
            .find(|trusted| {
                trusted.peer.id == id
                    && trusted.secure
                    && !trusted.secret.is_empty()
                    && !self.config.remote_deleted_peers.iter().any(|rid| rid == id)
            })
            .cloned()
    }

    pub fn snapshot(&self) -> Value {
        let mut peers = self
            .config
            .peers
            .iter()
            .map(|trusted| trusted.peer.clone())
            .collect::<Vec<_>>();
        for discovered in self
            .nearby
            .values()
            .filter(|peer| self.online(&peer.id) || self.connecting.contains_key(&peer.id))
        {
            if let Some(peer) = peers.iter_mut().find(|peer| peer.id == discovered.id) {
                *peer = discovered.clone();
            } else {
                peers.push(discovered.clone());
            }
        }
        peers.sort_by(|left, right| left.name.cmp(&right.name));
        json!({
            "deviceName": self.config.name,
            "deviceId": self.config.id,
            "hidden": self.config.hidden,
            "error": self.error,
            "peers": peers.iter().map(|peer| json!({
                "id": peer.id,
                "name": peer.name,
                "ip": peer.ip,
                "port": peer.port,
                "groupSupported": peer.supports_groups,
                "online": self.online(&peer.id),
                "paired": self.authenticate(&peer.id).is_some(),
                "remoteDeleted": self.config.remote_deleted_peers.iter().any(|id| id == &peer.id),
                "pairingCode": self.connecting.get(&peer.id)
            })).collect::<Vec<_>>(),
            "pairingRequests": self.pairing.iter()
                .filter(|(_, req)| req.status == "pending" && now_millis().saturating_sub(req.created_at) < PAIRING_LIFETIME)
                .map(|(id, req)| json!({
                    "id": id,
                    "name": req.peer.name,
                    "ip": req.peer.ip,
                    "code": pairing_code(&req.secret)
                }))
                .collect::<Vec<_>>()
        })
    }
}

#[derive(Default)]
pub struct RuntimeInner {
    pub native: NativeState,
    pub handle: Option<tokio::task::JoinHandle<()>>,
    pub lan_ip: String,
    pub port: u16,
}

#[derive(Clone)]
pub struct ServiceRegistry {
    pub inner: Arc<Mutex<RuntimeInner>>,
    pub storage: Arc<Mutex<()>>,
    pub data_dir: PathBuf,
}

impl ServiceRegistry {
    pub fn new(data_dir: PathBuf) -> Self {
        Self {
            inner: Arc::new(Mutex::new(RuntimeInner::default())),
            storage: Arc::new(Mutex::new(())),
            data_dir,
        }
    }

    pub fn config_file(&self) -> PathBuf {
        self.data_dir.join("config.json")
    }

    pub async fn shutdown(&self) {
        let mut runtime = self.inner.lock().await;
        runtime.native.stop();
        if let Some(handle) = runtime.handle.take() {
            handle.abort();
        }
    }
}

pub async fn dispatch(registry: &ServiceRegistry, payload: Value) -> Result<Value, ServiceError> {
    #[cfg(windows)]
    {
        crate::input_share::start_service(registry).await?;
        return match payload["action"].as_str() {
            Some("pair") => connect_peer(registry, payload).await,
            Some("respond-pairing") => respond_pairing(registry, payload).await,
            _ => crate::input_share::action(registry, payload)
                .await
                .map(lan_share_response),
        };
    }
    #[cfg(not(windows))]
    {
        let _ = (registry, payload);
        Ok(lan_share_response(json!({ "supported": false })))
    }
}

async fn remember(registry: &ServiceRegistry, trusted: TrustedPeer) -> Result<(), ServiceError> {
    let _storage = registry.storage.lock().await;
    let mut runtime = registry.inner.lock().await;
    let mut config = runtime.native.config.clone();
    if trusted.secure {
        if let Some(layout) = &mut config.input_layout {
            if !layout.slots.contains(&trusted.peer.id) {
                if let Some(slot) = layout.slots.iter_mut().find(|slot| slot.is_empty()) {
                    *slot = trusted.peer.id.clone();
                }
            }
        }
    }
    config
        .peers
        .retain(|current| current.peer.id != trusted.peer.id);
    config.ignored_peers.retain(|id| id != &trusted.peer.id);
    config
        .remote_deleted_peers
        .retain(|remote_id| remote_id != &trusted.peer.id);
    config
        .revoked_peers
        .retain(|revoked| revoked.peer.id != trusted.peer.id);
    config.peers.push(trusted.clone());
    write_json(&registry.config_file(), &json!(config)).await?;
    runtime
        .native
        .nearby
        .insert(trusted.peer.id.clone(), trusted.peer.clone());
    runtime.native.config = config;
    Ok(())
}

async fn refresh_peer(
    registry: &ServiceRegistry,
    peer: &Peer,
    secret: &str,
) -> Result<bool, ServiceError> {
    let _storage = registry.storage.lock().await;
    let mut runtime = registry.inner.lock().await;
    let mut changed = false;
    if let Some(trusted) = runtime
        .native
        .config
        .peers
        .iter_mut()
        .find(|t| t.peer.id == peer.id && t.secret == secret)
    {
        if trusted.peer.ip != peer.ip
            || trusted.peer.port != peer.port
            || (!peer.name.is_empty() && trusted.peer.name != peer.name)
        {
            trusted.peer.ip = peer.ip.clone();
            trusted.peer.port = peer.port;
            if !peer.name.is_empty() {
                trusted.peer.name = peer.name.clone();
            }
            changed = true;
        }
    }
    if changed {
        write_json(&registry.config_file(), &json!(runtime.native.config)).await?;
    }
    runtime.native.nearby.insert(peer.id.clone(), peer.clone());
    Ok(changed)
}

async fn mark_remote_deleted(
    registry: &ServiceRegistry,
    device_id: &str,
) -> Result<(), ServiceError> {
    let _storage = registry.storage.lock().await;
    let mut runtime = registry.inner.lock().await;
    let mut config = runtime.native.config.clone();
    if !config.remote_deleted_peers.iter().any(|id| id == device_id) {
        config.remote_deleted_peers.push(device_id.to_string());
    }
    if config
        .input_preference
        .as_ref()
        .is_some_and(|pref| pref.peer_id == device_id)
    {
        config.input_preference = None;
    }
    write_json(&registry.config_file(), &json!(config)).await?;
    runtime.native.config = config;
    runtime.native.nearby.remove(device_id);
    Ok(())
}

pub async fn probe_known_peers(registry: &ServiceRegistry) {
    let known = {
        let runtime = registry.inner.lock().await;
        runtime
            .native
            .config
            .peers
            .iter()
            .filter(|trusted| trusted.secure && !trusted.secret.is_empty())
            .cloned()
            .collect::<Vec<_>>()
    };
    for trusted in known {
        schedule_peer_check(registry, trusted.peer.clone(), trusted).await;
    }
}

async fn schedule_peer_check(registry: &ServiceRegistry, candidate: Peer, trusted: TrustedPeer) {
    let mut runtime = registry.inner.lock().await;
    if let Some((checking, task)) = runtime.native.discovery_tasks.get(&candidate.id) {
        if !task.is_finished() && checking.ip == candidate.ip && checking.port == candidate.port {
            return;
        }
    }
    if let Some((_, task)) = runtime.native.discovery_tasks.remove(&candidate.id) {
        task.abort();
    }
    let reg = registry.clone();
    let auth = TransportAuth {
        sender: runtime.native.config.id.clone(),
        receiver: candidate.id.clone(),
        secret: trusted.secret.clone(),
        pairing_id: String::new(),
    };
    let checking = candidate.clone();
    let input_port = runtime.port;
    let task = tokio::spawn(async move {
        let Ok(client) = reqwest::Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .build()
        else {
            return;
        };
        let response = match tokio::time::timeout(
            Duration::from_secs(2),
            secure_call(
                &client,
                &candidate,
                &auth,
                "ping",
                json!({ "listenPort": input_port }),
                &[],
            ),
        )
        .await
        {
            Ok(Ok(response)) => response,
            Ok(Err(error)) => {
                if is_remote_deleted_error(&error) {
                    let _ = mark_remote_deleted(&reg, &candidate.id).await;
                }
                return;
            }
            Err(_) => return,
        };
        let Ok(mut verified) = serde_json::from_value::<Peer>(response) else {
            return;
        };
        verified.ip = candidate.ip;
        verified.port = candidate.port;
        verified.last_seen_at = now_millis();
        if verified.id != candidate.id {
            return;
        }
        if refresh_peer(&reg, &verified, &trusted.secret).await.is_err() {
            return;
        }
        #[cfg(windows)]
        crate::input_share::auto_connect(&reg).await;
    });
    runtime
        .native
        .discovery_tasks
        .insert(checking.id.clone(), (checking, task));
}

pub async fn connect_peer(
    registry: &ServiceRegistry,
    payload: Value,
) -> Result<Value, ServiceError> {
    let peer_id = string_value(payload.get("peerId"));
    let address = string_value(payload.get("address"));
    let peer = if !address.is_empty() {
        let address = if address.contains("://") {
            address.clone()
        } else {
            format!("http://{address}")
        };
        let url = Url::parse(&address).map_err(|_| "连接地址格式不正确。".to_string())?;
        Peer {
            ip: url.host_str().unwrap_or_default().into(),
            port: url.port().unwrap_or(INPUT_PORT),
            ..Peer::default()
        }
    } else {
        registry
            .inner
            .lock()
            .await
            .native
            .nearby
            .get(&peer_id)
            .cloned()
            .ok_or_else(|| "设备暂未发现，请检查对方是否已打开键鼠共享。".to_string())?
    };
    peer_origin(&peer)?;
    let client = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(network_error)?;
    let (identity, own_port) = {
        let runtime = registry.inner.lock().await;
        if runtime.handle.is_none() {
            return Err("键鼠共享服务尚未启动。".to_string());
        }
        (runtime.native.config.clone(), runtime.port)
    };
    let mut auth = TransportAuth {
        sender: identity.id.clone(),
        receiver: String::new(),
        secret: String::new(),
        pairing_id: String::new(),
    };
    let info = secure_call(&client, &peer, &auth, "info", json!({}), &[]).await?;
    let mut peer: Peer = serde_json::from_value(info).map_err(|e| e.to_string())?;
    peer.ip = if !address.is_empty() {
        let addr = if address.contains("://") {
            address
        } else {
            format!("http://{address}")
        };
        Url::parse(&addr)
            .ok()
            .and_then(|u| u.host_str().map(str::to_string))
            .unwrap_or(peer.ip)
    } else {
        peer.ip
    };
    peer.last_seen_at = now_millis();
    if peer.id == identity.id {
        return Err("不能与本机配对。".to_string());
    }
    if !is_native_id(&peer.id) || !peer.id.starts_with(INPUT_PREFIX) {
        return Err("对方没有开启对应的配对服务。".to_string());
    }
    {
        let runtime = registry.inner.lock().await;
        if runtime.native.authenticate(&peer.id).is_some() {
            return Ok(lan_share_response(json!(true)));
        }
        if runtime.native.connecting.contains_key(&peer.id) {
            return Ok(lan_share_response(json!(true)));
        }
    }
    let (private_key, public_key) = transport::keypair()?;
    let request_id = uuid::Uuid::new_v4().to_string();
    auth.receiver = peer.id.clone();
    let response = secure_call(
        &client,
        &peer,
        &auth,
        "pair",
        json!({
            "requestId": request_id,
            "publicKey": public_key,
            "peer": {
                "id": identity.id,
                "name": identity.name,
                "ip": "",
                "port": own_port,
                "supportsGroups": true
            }
        }),
        &[],
    )
    .await?;
    let receiver_key = string_value(response.get("publicKey"));
    let secret = transport::pair_secret(
        private_key,
        &receiver_key,
        &identity.id,
        &peer.id,
        &request_id,
        &public_key,
        &receiver_key,
    )?;
    auth.secret = secret.clone();
    auth.pairing_id = request_id.clone();
    let code = pairing_code(&secret);
    {
        let mut runtime = registry.inner.lock().await;
        runtime.native.error.clear();
        runtime.native.nearby.insert(peer.id.clone(), peer.clone());
        runtime.native.connecting.insert(peer.id.clone(), code.clone());
    }
    let task_registry = registry.clone();
    let task_peer_id = peer.id.clone();
    let handle = tokio::spawn(async move {
        let result = async {
            let started = now_millis();
            while now_millis().saturating_sub(started) < PAIRING_LIFETIME {
                tokio::time::sleep(Duration::from_secs(1)).await;
                let status = secure_call(
                    &client,
                    &peer,
                    &auth,
                    "pair-status",
                    json!({ "requestId": request_id }),
                    &[],
                )
                .await?;
                match status["status"].as_str() {
                    Some("accepted") => {
                        return remember(
                            &task_registry,
                            TrustedPeer {
                                peer: peer.clone(),
                                secret: secret.clone(),
                                secure: true,
                            },
                        )
                        .await;
                    }
                    Some("rejected") => return Err("对方拒绝了连接请求。".to_string()),
                    _ => {}
                }
            }
            Err("连接确认已过期，请重新连接。".to_string())
        }
        .await;
        let mut runtime = task_registry.inner.lock().await;
        runtime.native.connecting.remove(&peer.id);
        if let Err(error) = result {
            runtime.native.error = error;
        }
    });
    {
        let mut runtime = registry.inner.lock().await;
        if runtime.native.connecting.get(&task_peer_id) == Some(&code) {
            if let Some(previous) = runtime.native.tasks.insert(task_peer_id, handle) {
                previous.abort();
            }
        } else {
            handle.abort();
        }
    }
    Ok(lan_share_response(json!(true)))
}

pub async fn respond_pairing(
    registry: &ServiceRegistry,
    payload: Value,
) -> Result<Value, ServiceError> {
    let identifier = string_value(payload.get("requestId"));
    let accepted = payload
        .get("accept")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let trusted = {
        let runtime = registry.inner.lock().await;
        let request = runtime
            .native
            .pairing
            .get(&identifier)
            .ok_or_else(|| "连接请求已过期。".to_string())?;
        if now_millis().saturating_sub(request.created_at) >= PAIRING_LIFETIME
            || request.status != "pending"
        {
            return Err("连接请求已过期或已处理。".to_string());
        }
        TrustedPeer {
            peer: request.peer.clone(),
            secret: request.secret.clone(),
            secure: true,
        }
    };
    if accepted {
        remember(registry, trusted).await?;
    }
    if let Some(request) = registry
        .inner
        .lock()
        .await
        .native
        .pairing
        .get_mut(&identifier)
    {
        request.status = if accepted { "accepted" } else { "rejected" }.into();
    }
    Ok(lan_share_response(json!(true)))
}

fn api_error(status: StatusCode, message: &str) -> Response<Full<Bytes>> {
    let body = serde_json::to_vec(&json!({
        "status": "error",
        "data": null,
        "message": message
    }))
    .unwrap_or_default();
    Response::builder()
        .status(status)
        .header(CONTENT_TYPE, "application/json; charset=utf-8")
        .body(Full::new(Bytes::from(body)))
        .unwrap()
}

fn device_removed_response() -> Response<Full<Bytes>> {
    Response::builder()
        .status(StatusCode::UNAUTHORIZED)
        .header("x-lan-device-removed", "true")
        .body(Full::new(Bytes::new()))
        .unwrap()
}

pub async fn handle_secure_request<B>(
    request: Request<B>,
    registry: &ServiceRegistry,
    address: SocketAddr,
) -> Result<Response<Full<Bytes>>, std::convert::Infallible>
where
    B: hyper::body::Body<Data = Bytes> + Unpin,
    B::Error: Into<Box<dyn std::error::Error + Send + Sync>>,
{
    if request.method() != Method::POST || request.uri().path() != INPUT_ENDPOINT {
        return Ok(api_error(
            StatusCode::UPGRADE_REQUIRED,
            "键鼠共享已启用加密，请更新双方软件并重新配对。",
        ));
    }
    let header = |key: &str| {
        request
            .headers()
            .get(key)
            .and_then(|value| value.to_str().ok())
            .unwrap_or_default()
            .to_string()
    };
    if header("x-lan-version") != transport::VERSION {
        return Ok(api_error(
            StatusCode::UPGRADE_REQUIRED,
            "键鼠共享加密版本不匹配。",
        ));
    }
    let sender = header("x-lan-sender");
    let receiver = header("x-lan-receiver");
    let scope = header("x-lan-scope");
    let pairing_id = header("x-lan-pairing");
    if !is_native_id(&sender) || !sender.starts_with(INPUT_PREFIX) {
        return Ok(api_error(StatusCode::UNAUTHORIZED, "设备身份无效。"));
    }
    let (mut peer, secret, revoked) = {
        let runtime = registry.inner.lock().await;
        if (!receiver.is_empty() && receiver != runtime.native.config.id)
            || sender == runtime.native.config.id
        {
            return Ok(api_error(StatusCode::UNAUTHORIZED, "接收设备不匹配。"));
        }
        if runtime.native.config.hidden && scope == "software" {
            return Ok(api_error(StatusCode::NOT_FOUND, "设备不可用。"));
        }
        match scope.as_str() {
            "software" if pairing_id.is_empty() => (
                Peer {
                    id: sender.clone(),
                    ip: client_ip(address),
                    ..Peer::default()
                },
                String::new(),
                false,
            ),
            "paired" if pairing_id.is_empty() => {
                if let Some(trusted) = runtime.native.authenticate(&sender) {
                    (trusted.peer, trusted.secret, false)
                } else if runtime
                    .native
                    .config
                    .remote_deleted_peers
                    .iter()
                    .any(|id| id == &sender)
                {
                    let Some(deleted) = runtime.native.config.peers.iter().find(|t| {
                        t.peer.id == sender && t.secure && !t.secret.is_empty()
                    }) else {
                        return Ok(api_error(StatusCode::UNAUTHORIZED, "设备尚未安全配对。"));
                    };
                    (deleted.peer.clone(), deleted.secret.clone(), true)
                } else if let Some(revoked) = runtime.native.config.revoked_peers.iter().find(|t| {
                    t.peer.id == sender && t.secure && !t.secret.is_empty()
                }) {
                    (revoked.peer.clone(), revoked.secret.clone(), true)
                } else {
                    return Ok(api_error(StatusCode::UNAUTHORIZED, "设备尚未安全配对。"));
                }
            }
            "pairing" => {
                let Some(pairing) = runtime.native.pairing.get(&pairing_id).filter(|p| {
                    p.peer.id == sender
                        && p.peer.ip == client_ip(address)
                        && now_millis().saturating_sub(p.created_at) < PAIRING_LIFETIME
                }) else {
                    return Ok(api_error(StatusCode::UNAUTHORIZED, "连接确认无效或已过期。"));
                };
                (pairing.peer.clone(), pairing.secret.clone(), false)
            }
            _ => return Ok(api_error(StatusCode::UNAUTHORIZED, "设备密钥类型无效。")),
        }
    };
    let auth = TransportAuth {
        sender: sender.clone(),
        receiver,
        secret,
        pairing_id: pairing_id.clone(),
    };
    let aad = auth.aad();
    let mut body = Limited::new(request.into_body(), transport::MAX_BODY);
    let mut ciphertext = Vec::new();
    while let Some(frame) = body.frame().await {
        let Ok(frame) = frame else {
            return Ok(api_error(
                StatusCode::PAYLOAD_TOO_LARGE,
                "加密载荷过大或接收中断。",
            ));
        };
        if let Ok(bytes) = frame.into_data() {
            ciphertext.extend_from_slice(&bytes);
        }
    }
    let request_nonce = ciphertext
        .get(..12)
        .map(|nonce| <[u8; 12]>::try_from(nonce).unwrap());
    let plaintext = match transport::decrypt_owned(&auth.secret, &aad, ciphertext) {
        Ok(plaintext) => plaintext,
        Err(_) => {
            return Ok(api_error(
                StatusCode::UNAUTHORIZED,
                "密钥不匹配或内容已被篡改。",
            ));
        }
    };
    if revoked {
        return Ok(device_removed_response());
    }

    let result = async {
        let (metadata, bytes) = transport::unpack(plaintext)?;
        let operation = string_value(metadata.get("operation"));
        let permitted = match scope.as_str() {
            "software" => matches!(operation.as_str(), "info" | "pair"),
            "pairing" => {
                operation == "pair-status" && metadata["payload"]["requestId"] == pairing_id
            }
            "paired" => matches!(
                operation.as_str(),
                "ping" | "device-removed" | "input-open" | "input-frame" | "input-close" | "input-rejoin"
            ),
            _ => false,
        } && !(auth.receiver.is_empty() && operation != "info");
        if !permitted {
            return Err("当前密钥无权执行此操作。".to_string());
        }
        if !registry.inner.lock().await.native.replay.accept(
            &format!("{sender}|{scope}|{pairing_id}"),
            &request_nonce.unwrap(),
            metadata["sentAt"].as_u64().unwrap_or(0),
            now_millis(),
        ) {
            return Err("加密请求已重复或过期，请检查双方时间。".to_string());
        }
        peer.ip = client_ip(address);
        if scope == "paired" {
            peer.last_seen_at = now_millis();
            if operation == "ping" {
                if let Some(port) = metadata["payload"]["listenPort"]
                    .as_u64()
                    .and_then(|value| u16::try_from(value).ok())
                    .filter(|port| is_input_port(*port))
                {
                    peer.port = port;
                }
            }
            peer_origin(&peer)?;
            if !operation.starts_with("input-") {
                let _ = refresh_peer(registry, &peer, &auth.secret).await?;
            }
        }
        process_secure_operation(
            registry,
            &peer,
            &operation,
            metadata["payload"].clone(),
            bytes,
        )
        .await
    }
    .await;

    let (status, payload) = match result {
        Ok(data) => (StatusCode::OK, lan_share_response(data)),
        Err(error) => (
            StatusCode::BAD_REQUEST,
            json!({ "status": "error", "data": null, "message": error }),
        ),
    };
    let request_nonce =
        base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(request_nonce.unwrap());
    let Ok(bytes) = serde_json::to_vec(&payload) else {
        return Ok(api_error(StatusCode::INTERNAL_SERVER_ERROR, "响应序列化失败"));
    };
    let Ok(response) = transport::encrypt(
        &auth.secret,
        &format!("{aad}|response|{request_nonce}"),
        &bytes,
    ) else {
        return Ok(api_error(StatusCode::INTERNAL_SERVER_ERROR, "响应加密失败"));
    };
    Ok(Response::builder()
        .status(status)
        .header(CONTENT_TYPE, "application/octet-stream")
        .header("x-lan-version", transport::VERSION)
        .body(Full::new(Bytes::from(response)))
        .unwrap())
}

async fn process_secure_operation(
    registry: &ServiceRegistry,
    peer: &Peer,
    operation: &str,
    payload: Value,
    bytes: Bytes,
) -> Result<Value, ServiceError> {
    match operation {
        #[cfg(windows)]
        "input-open" | "input-frame" | "input-close" | "input-rejoin" => {
            crate::input_share::remote(registry, peer, operation, payload, bytes).await
        }
        "info" | "ping" => {
            let runtime = registry.inner.lock().await;
            Ok(json!(Peer {
                id: runtime.native.config.id.clone(),
                name: runtime.native.config.name.clone(),
                ip: runtime.lan_ip.clone(),
                port: runtime.port,
                last_seen_at: now_millis(),
                supports_groups: true,
            }))
        }
        "pair" => {
            let identifier = string_value(payload.get("requestId"));
            let initiator_key = string_value(payload.get("publicKey"));
            let mut offered: Peer =
                serde_json::from_value(payload["peer"].clone()).map_err(|e| e.to_string())?;
            offered.ip = peer.ip.clone();
            offered.last_seen_at = now_millis();
            peer_origin(&offered)?;
            if offered.id != peer.id
                || offered.name.len() > 128
                || identifier.is_empty()
                || identifier.len() > 80
                || initiator_key.len() != 43
            {
                return Err("连接请求无效。".to_string());
            }
            let (private_key, public_key) = transport::keypair()?;
            let own_id = registry.inner.lock().await.native.config.id.clone();
            let secret = transport::pair_secret(
                private_key,
                &initiator_key,
                &offered.id,
                &own_id,
                &identifier,
                &initiator_key,
                &public_key,
            )?;
            let mut runtime = registry.inner.lock().await;
            runtime.native.pairing.retain(|_, pairing| {
                now_millis().saturating_sub(pairing.created_at) < PAIRING_LIFETIME
            });
            if runtime.native.pairing.len() >= 20
                || runtime.native.pairing.contains_key(&identifier)
            {
                return Err("连接请求过多或已存在，请稍后重试。".to_string());
            }
            runtime.native.pairing.insert(
                identifier,
                Pairing {
                    peer: offered,
                    secret,
                    created_at: now_millis(),
                    status: "pending".into(),
                },
            );
            Ok(json!({ "publicKey": public_key }))
        }
        "pair-status" => {
            let identifier = string_value(payload.get("requestId"));
            let runtime = registry.inner.lock().await;
            let pairing = runtime
                .native
                .pairing
                .get(&identifier)
                .filter(|pairing| {
                    pairing.peer.id == peer.id
                        && now_millis().saturating_sub(pairing.created_at) < PAIRING_LIFETIME
                })
                .ok_or_else(|| "连接确认已过期。".to_string())?;
            Ok(json!({ "status": pairing.status }))
        }
        "device-removed" => {
            mark_remote_deleted(registry, &peer.id).await?;
            Ok(json!({ "removed": true }))
        }
        _ => Err(format!("不支持的操作：{operation}")),
    }
}
