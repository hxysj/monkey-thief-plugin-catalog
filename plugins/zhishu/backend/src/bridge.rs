use crate::events::EventSink;
use futures_util::future::{select, Either};
use serde_json::{json, Value};
use std::{
    collections::{BTreeSet, HashMap},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicUsize, Ordering},
        Arc,
    },
};
use thiserror::Error;
use tokio::{
    io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt},
    net::{TcpListener, TcpStream},
    sync::{mpsc, oneshot, Mutex},
};
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

#[cfg(windows)]
use crate::profiles;

pub const ZHISHU_HOST: &str = "com.monkeythief.zhishu";
pub const ZHISHU_EXTENSION_ID: &str = "cbeagljnmjmokooifoaaefpdhhiaclkh";
pub const ZHISHU_ORIGIN: &str = "chrome-extension://cbeagljnmjmokooifoaaefpdhhiaclkh/";
const ZHISHU_WORKSPACE_PROTOCOL: u64 = 2;
const ZHISHU_EXTENSION_UPDATE: &str =
    "Chrome 正在运行旧版智枢扩展，请在 chrome://extensions 重新加载智枢 1.2.0。";
const FRAME_LIMIT: usize = 256 * 1024;

#[cfg(windows)]
const ZHISHU_REGISTRY: &str =
    r"Software\Google\Chrome\NativeMessagingHosts\com.monkeythief.zhishu";

#[derive(Debug, Error)]
pub enum ZhishuError {
    #[error("{0}")]
    System(String),
    #[error(transparent)]
    Io(#[from] std::io::Error),
    #[error(transparent)]
    Json(#[from] serde_json::Error),
}

fn error(message: &str) -> ZhishuError {
    ZhishuError::System(message.into())
}

#[derive(Clone)]
struct Connection {
    id: Uuid,
    output: mpsc::Sender<Value>,
    closed: CancellationToken,
    pending: Arc<Mutex<HashMap<String, oneshot::Sender<Value>>>>,
}

pub struct ZhishuBridge {
    storage_dir: PathBuf,
    listener: Mutex<Option<CancellationToken>>,
    #[cfg(windows)]
    installer: Mutex<()>,
    connections: AtomicUsize,
    connected_profiles: Mutex<HashMap<Uuid, String>>,
    web_clients: Mutex<HashMap<Uuid, (Connection, u64)>>,
    web_window_open: Mutex<()>,
    #[cfg(windows)]
    profiles: Mutex<profiles::Pairing>,
}

impl ZhishuBridge {
    pub fn new(storage_dir: PathBuf) -> Self {
        Self {
            storage_dir,
            listener: Mutex::new(None),
            #[cfg(windows)]
            installer: Mutex::new(()),
            connections: AtomicUsize::new(0),
            connected_profiles: Mutex::new(HashMap::new()),
            web_clients: Mutex::new(HashMap::new()),
            web_window_open: Mutex::new(()),
            #[cfg(windows)]
            profiles: Mutex::new(profiles::Pairing::default()),
        }
    }

    pub async fn dispatch(
        self: &Arc<Self>,
        events: &EventSink,
        action: &str,
        payload: Option<&Value>,
    ) -> Result<Value, ZhishuError> {
        match action {
            "ping" => Ok(json!({ "pong": true })),
            "web-profiles" => {
                let profiles = self.connected_profiles.lock().await;
                let clients = self.web_clients.lock().await;
                let online = clients
                    .keys()
                    .filter_map(|id| profiles.get(id))
                    .cloned()
                    .collect::<BTreeSet<_>>();
                Ok(json!(online))
            }
            "web-status" | "web-open" | "web-send" | "web-stop" => {
                self.web_command(action, payload).await
            }
            "status" => Ok(json!({
                "enabled": self.listener.lock().await.is_some(),
                "connected": self.connections.load(Ordering::Relaxed) > 0,
                "available": cfg!(windows)
            })),
            #[cfg(windows)]
            "profiles" => {
                let connected = self.connected_profiles.lock().await;
                let mut profiles = chrome_profiles()?;
                for profile in &mut profiles {
                    let online = connected.values().any(|id| profile["id"] == *id);
                    profile["connected"] = json!(online);
                    if online {
                        profile["installed"] = json!(true);
                    }
                }
                Ok(json!(profiles))
            }
            #[cfg(windows)]
            "start" => {
                self.start(events).await?;
                Ok(json!({}))
            }
            #[cfg(windows)]
            "setup" | "pair" => {
                let _guard = self
                    .installer
                    .try_lock()
                    .map_err(|_| error("智枢正在安装"))?;
                let profile_id = payload
                    .and_then(|value| value["profile"].as_str())
                    .ok_or_else(|| error("请选择 Chrome 配置"))?;
                let profile = chrome_profiles()?
                    .into_iter()
                    .find(|item| item["id"] == profile_id)
                    .ok_or_else(|| error("找不到所选 Chrome 配置，请刷新工具页"))?;
                let chrome = chrome_executable()
                    .ok_or_else(|| error("找不到 Google Chrome，请先安装 Chrome"))?;
                self.start(events).await?;
                if action == "setup" {
                    let mut command = std::process::Command::new(&chrome);
                    command.arg(format!("--profile-directory={profile_id}"));
                    install_extension(command, &chrome, &extension_directory()?).await?;
                } else if profile["installed"] == false {
                    return Err(error("此 Chrome 配置尚未安装扩展"));
                }
                let stop = self
                    .listener
                    .lock()
                    .await
                    .clone()
                    .ok_or_else(|| error("浏览器桥接已停止"))?;
                let ticket = self.profiles.lock().await.issue(profile_id);
                profiles::open_pairing(&chrome, profile_id, ticket, stop).await?;
                Ok(json!({}))
            }
            "disconnect" => {
                #[cfg(windows)]
                forget_registration()?;
                self.shutdown().await;
                Ok(json!({}))
            }
            _ => Err(error("未知智枢桥接操作")),
        }
    }

    #[cfg(windows)]
    pub async fn restore(self: &Arc<Self>, events: &EventSink) {
        use winreg::{enums::HKEY_CURRENT_USER, RegKey};
        if RegKey::predef(HKEY_CURRENT_USER)
            .open_subkey(ZHISHU_REGISTRY)
            .is_ok()
        {
            if let Err(cause) = self.start(events).await {
                eprintln!("智枢桥接启动失败：{cause}");
            }
        }
    }

    #[cfg(windows)]
    async fn start(self: &Arc<Self>, events: &EventSink) -> Result<(), ZhishuError> {
        let mut slot = self.listener.lock().await;
        if slot.is_some() {
            return Ok(());
        }
        let listener = TcpListener::bind("127.0.0.1:0").await?;
        let secret = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
        register_host(&self.storage_dir, listener.local_addr()?.port(), &secret)?;
        let stop = CancellationToken::new();
        *slot = Some(stop.clone());
        let bridge = Arc::clone(self);
        let events = events.clone();
        tokio::spawn(async move {
            loop {
                let stream =
                    match select(Box::pin(stop.cancelled()), Box::pin(listener.accept())).await {
                        Either::Right((Ok((stream, _)), _)) => stream,
                        _ => break,
                    };
                let bridge = Arc::clone(&bridge);
                let events = events.clone();
                let token = secret.clone();
                let closed = stop.child_token();
                tokio::spawn(async move {
                    bridge.serve(events, stream, token, closed).await;
                });
            }
        });
        Ok(())
    }

    pub async fn shutdown(&self) {
        if let Some(stop) = self.listener.lock().await.take() {
            stop.cancel();
        }
    }

    async fn serve(
        self: &Arc<Self>,
        events: EventSink,
        mut stream: TcpStream,
        secret: String,
        closed: CancellationToken,
    ) {
        let mut supplied = [0u8; 64];
        if !matches!(
            tokio::time::timeout(
                std::time::Duration::from_secs(5),
                stream.read_exact(&mut supplied),
            )
            .await,
            Ok(Ok(_))
        ) {
            return;
        }
        let key = ring::hmac::Key::new(ring::hmac::HMAC_SHA256, secret.as_bytes());
        let candidate = ring::hmac::sign(
            &ring::hmac::Key::new(ring::hmac::HMAC_SHA256, &supplied),
            ZHISHU_HOST.as_bytes(),
        );
        if ring::hmac::verify(&key, ZHISHU_HOST.as_bytes(), candidate.as_ref()).is_err() {
            return;
        }
        self.connections.fetch_add(1, Ordering::Relaxed);
        let (mut input, mut output) = stream.into_split();
        let (tx, mut rx) = mpsc::channel(64);
        let connection = Connection {
            id: Uuid::new_v4(),
            output: tx,
            closed: closed.clone(),
            pending: Default::default(),
        };
        let writer = tokio::spawn(async move {
            while let Some(value) = rx.recv().await {
                if write_frame(&mut output, &value).await.is_err() {
                    break;
                }
            }
        });
        let mut web_parts = HashMap::<String, String>::new();
        loop {
            let message =
                match select(Box::pin(closed.cancelled()), Box::pin(read_frame(&mut input))).await {
                    Either::Right((Ok(value), _)) => value,
                    _ => break,
                };
            let Some(id) = message["id"]
                .as_str()
                .filter(|id| Uuid::parse_str(id).is_ok())
            else {
                continue;
            };
            if message["type"] == "web-result-part" {
                let mut pending = connection.pending.lock().await;
                web_parts.retain(|key, _| pending.contains_key(key));
                if !pending.contains_key(id) {
                    continue;
                }
                let Some(text) = message["text"].as_str() else {
                    continue;
                };
                let buffer = web_parts.entry(id.to_owned()).or_default();
                let response = if buffer.len() + text.len() > 8 * 1024 * 1024 {
                    json!({ "error": "回答超过原生通信容量" })
                } else {
                    buffer.push_str(text);
                    if message["last"] != true {
                        continue;
                    }
                    serde_json::from_str::<Value>(buffer)
                        .ok()
                        .filter(|value| value["type"] == "web-result" && value["id"] == id)
                        .unwrap_or_else(|| json!({ "error": "网页回答分片无效" }))
                };
                web_parts.remove(id);
                if let Some(reply) = pending.remove(id) {
                    let _ = reply.send(response);
                }
                continue;
            }
            if message["type"] == "web-result" {
                web_parts.remove(id);
                if let Some(reply) = connection.pending.lock().await.remove(id) {
                    let _ = reply.send(message);
                }
                continue;
            }
            if message["type"] == "web-progress" {
                if connection.pending.lock().await.contains_key(id) {
                    let _ = events.emit(
                        "zhishu:web-progress",
                        json!({ "requestId": id, "data": message["data"] }),
                    );
                }
                continue;
            }
            if message["type"] != "request" {
                continue;
            }
            let request_id = id.to_owned();
            let bridge = Arc::clone(self);
            let client = connection.clone();
            tokio::spawn(async move {
                let result = bridge.request(&client, &message).await;
                let response = match result {
                    Ok(data) => json!({ "type": "response", "id": request_id, "data": data }),
                    Err(cause) => {
                        json!({ "type": "response", "id": request_id, "error": cause.to_string() })
                    }
                };
                let _ = client.output.send(response).await;
            });
        }
        closed.cancel();
        writer.abort();
        connection.pending.lock().await.clear();
        self.connected_profiles.lock().await.remove(&connection.id);
        self.web_clients.lock().await.remove(&connection.id);
        self.connections.fetch_sub(1, Ordering::Relaxed);
    }

    async fn request(&self, client: &Connection, request: &Value) -> Result<Value, ZhishuError> {
        let params = &request["params"];
        let method = request["method"].as_str().unwrap_or("");
        if client.closed.is_cancelled() {
            return Err(error("Chrome 连接已关闭"));
        }
        #[cfg(windows)]
        if method == "web-ready" {
            let key = params["profileKey"].as_str().unwrap_or_default();
            let profile = profiles::profile_by_key(&self.storage_dir, key)?
                .ok_or_else(|| error("请在智枢插件中配对当前 Chrome 配置"))?;
            self.connected_profiles
                .lock()
                .await
                .insert(client.id, profile);
            let protocol = params["workspaceProtocol"].as_u64().unwrap_or_default();
            self.web_clients
                .lock()
                .await
                .insert(client.id, (client.clone(), protocol));
            return Ok(json!({}));
        }
        #[cfg(windows)]
        if method == "pair-profile" {
            let ticket = params["ticket"].as_str().unwrap_or_default();
            let (profile_id, key) = self
                .profiles
                .lock()
                .await
                .accept(&self.storage_dir, ticket)?;
            self.connected_profiles
                .lock()
                .await
                .insert(client.id, profile_id);
            return Ok(json!({ "profileKey": key }));
        }
        Err(error("智枢扩展不支持此操作"))
    }

    async fn web_command(
        &self,
        action: &str,
        payload: Option<&Value>,
    ) -> Result<Value, ZhishuError> {
        let params = payload.ok_or_else(|| error("缺少 Chrome 配置信息"))?;
        let profile = params["profile"]
            .as_str()
            .ok_or_else(|| error("请选择 Chrome 配置"))?;
        let opens_workspace = action == "web-open" && params["sessionId"].is_null();
        let _opening = if opens_workspace {
            Some(self.web_window_open.lock().await)
        } else {
            None
        };
        let (client, other_profiles) = {
            let profiles = self.connected_profiles.lock().await;
            let clients = self.web_clients.lock().await;
            let (current, protocol) = clients
                .iter()
                .filter(|(id, (client, _))| {
                    profiles.get(id).is_some_and(|value| value == profile)
                        && !client.closed.is_cancelled()
                })
                .max_by_key(|(_, (_, protocol))| *protocol)
                .map(|(_, client)| client.clone())
                .ok_or_else(|| error("智枢未连接这个 Chrome 配置，请启用智枢扩展并配对"))?;
            if protocol != ZHISHU_WORKSPACE_PROTOCOL {
                return Err(error(ZHISHU_EXTENSION_UPDATE));
            }
            let mut others = HashMap::new();
            if opens_workspace {
                for (id, (client, protocol)) in clients.iter() {
                    if let Some(name) = profiles.get(id).filter(|name| name.as_str() != profile) {
                        if !client.closed.is_cancelled() {
                            others
                                .entry(name.clone())
                                .or_insert_with(|| (client.clone(), *protocol));
                        }
                    }
                }
            }
            (current, others)
        };
        for (name, (other, protocol)) in other_profiles {
            if protocol != ZHISHU_WORKSPACE_PROTOCOL {
                return Err(error(&format!(
                    "Chrome 配置「{name}」正在运行旧版智枢扩展，请重新加载扩展以检查工作窗口。"
                )));
            }
            if Self::request_web(&other, "web-window", &Value::Null, Uuid::new_v4().to_string())
                .await?
                == json!(true)
            {
                return Err(error(&format!(
                    "智枢工作窗口已在 Chrome 配置「{name}」中打开，请切回该配置或关闭那个窗口后再打开。"
                )));
            }
        }
        let id = if action == "web-send" {
            let id = params["requestId"]
                .as_str()
                .filter(|id| Uuid::parse_str(id).is_ok())
                .ok_or_else(|| error("无效的网页请求编号"))?;
            if params["text"]
                .as_str()
                .is_none_or(|text| text.trim().is_empty() || text.len() > 96_000)
            {
                return Err(error("问题为空或超过长度限制"));
            }
            id.to_owned()
        } else {
            Uuid::new_v4().to_string()
        };
        Self::request_web(&client, action, params, id).await
    }

    async fn request_web(
        client: &Connection,
        action: &str,
        params: &Value,
        id: String,
    ) -> Result<Value, ZhishuError> {
        let (tx, rx) = oneshot::channel();
        {
            let mut pending = client.pending.lock().await;
            if pending.contains_key(&id) {
                return Err(error("此网页请求已发送"));
            }
            pending.insert(id.clone(), tx);
        }
        let limit = std::time::Duration::from_secs(if action == "web-send" { 620 } else { 15 });
        let result = tokio::time::timeout(limit, async {
            client
                .output
                .send(json!({ "type": "web-command", "id": id, "method": action, "params": params }))
                .await
                .map_err(|_| error("Chrome 连接已断开"))?;
            rx.await.map_err(|_| error("Chrome 连接已断开"))
        })
        .await;
        client.pending.lock().await.remove(&id);
        let result = result.map_err(|_| error("Chrome 未及时响应，请检查网页和扩展连接"))??;
        if let Some(message) = result["error"].as_str() {
            return Err(error(message));
        }
        Ok(result["data"].clone())
    }
}

async fn read_frame(input: &mut (impl AsyncRead + Unpin)) -> Result<Value, ZhishuError> {
    let length = input.read_u32_le().await? as usize;
    if length == 0 || length > FRAME_LIMIT {
        return Err(error("智枢消息超过大小限制"));
    }
    let mut bytes = vec![0; length];
    input.read_exact(&mut bytes).await?;
    Ok(serde_json::from_slice(&bytes)?)
}

async fn write_frame(output: &mut (impl AsyncWrite + Unpin), value: &Value) -> Result<(), ZhishuError> {
    let mut bytes = serde_json::to_vec(value)?;
    let route = if value["type"] == "event" {
        &value["runId"]
    } else {
        &value["id"]
    };
    if bytes.len() > FRAME_LIMIT && bytes.len() <= 12 * 1024 * 1024 && route.is_string() {
        let response = std::str::from_utf8(&bytes).map_err(|_| error("消息编码无效"))?;
        let mut start = 0;
        while start < response.len() {
            let mut end = (start + 32 * 1024).min(response.len());
            while !response.is_char_boundary(end) {
                end -= 1;
            }
            let packet = serde_json::to_vec(&json!({
                "type": "response-part",
                "id": route,
                "text": &response[start..end],
                "last": end == response.len()
            }))?;
            write_packet(output, &packet).await?;
            start = end;
        }
        return Ok(());
    }
    if bytes.len() > FRAME_LIMIT {
        let overflow = json!({
            "type": "response",
            "id": route,
            "error": "响应内容过长，请缩小读取范围"
        });
        bytes = serde_json::to_vec(&overflow)?;
    }
    write_packet(output, &bytes).await
}

async fn write_packet(output: &mut (impl AsyncWrite + Unpin), bytes: &[u8]) -> Result<(), ZhishuError> {
    output.write_u32_le(bytes.len() as u32).await?;
    output.write_all(bytes).await?;
    output.flush().await?;
    Ok(())
}

#[cfg(windows)]
fn extension_directory() -> Result<PathBuf, ZhishuError> {
    let mut candidates = Vec::new();
    if let Some(plugin_dir) = std::env::var_os("MT_PLUGIN_DIR") {
        candidates.push(PathBuf::from(plugin_dir).join("assets").join("zhishu-extension"));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(root) = exe.parent().and_then(Path::parent) {
            candidates.push(root.join("assets").join("zhishu-extension"));
        }
    }
    candidates.push(PathBuf::from("assets").join("zhishu-extension"));
    for dir in candidates {
        if dir.join("manifest.json").is_file() {
            return Ok(dir);
        }
    }
    Err(error("找不到智枢扩展资源，请重新安装智枢插件"))
}

#[cfg(windows)]
async fn install_extension(
    mut command: std::process::Command,
    chrome: &Path,
    directory: &Path,
) -> Result<(), ZhishuError> {
    use base64::Engine;
    use std::process::Stdio;

    let marker = format!("ai-manager-install-{}", Uuid::new_v4());
    let mut target = url::Url::from_file_path(directory.join("manifest.json"))
        .map_err(|_| error("扩展目录无法转换为浏览器地址"))?;
    target.set_fragment(Some(&marker));
    command.arg(target.as_str()).spawn()?;

    let script = format!(
        "& {{\n{}\n}} -Chrome $env:AI_MANAGER_INSTALL_CHROME -Directory $env:AI_MANAGER_INSTALL_DIRECTORY -Marker $env:AI_MANAGER_INSTALL_MARKER -ExtensionId $env:AI_MANAGER_INSTALL_EXTENSION",
        include_str!("browser-guide-install.ps1")
    );
    let bootstrap = "[Console]::InputEncoding = [System.Text.Encoding]::UTF8; & ([scriptblock]::Create([Console]::In.ReadToEnd()))";
    let encoded = base64::engine::general_purpose::STANDARD.encode(
        bootstrap
            .encode_utf16()
            .flat_map(u16::to_le_bytes)
            .collect::<Vec<_>>(),
    );
    let mut helper = tokio::process::Command::new("powershell.exe");
    helper
        .args(["-NoProfile", "-NonInteractive", "-STA", "-EncodedCommand", &encoded])
        .env("AI_MANAGER_INSTALL_CHROME", chrome)
        .env("AI_MANAGER_INSTALL_DIRECTORY", directory)
        .env("AI_MANAGER_INSTALL_MARKER", marker)
        .env("AI_MANAGER_INSTALL_EXTENSION", ZHISHU_EXTENSION_ID)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .creation_flags(0x08000000);
    let result = tokio::time::timeout(std::time::Duration::from_secs(48), async {
        let mut child = helper.spawn()?;
        let mut input = child
            .stdin
            .take()
            .ok_or_else(|| std::io::Error::other("无法创建 Chrome 安装脚本输入"))?;
        input.write_all(script.as_bytes()).await?;
        drop(input);
        child.wait_with_output().await
    })
    .await
    .map_err(|_| error("等待 Chrome 安装超时"))??;
    let message = String::from_utf8_lossy(&result.stdout);
    match (result.status.success(), message.trim()) {
        (true, "INSTALLED") => Ok(()),
        (_, "WINDOW_MISSING") => Err(error("没有识别到所选配置打开的安装窗口")),
        (_, "WINDOW_FOCUS") => Err(error("请解锁 Windows，并保持 Chrome 安装窗口在前台后重试")),
        (_, "EXTENSIONS_PAGE") => Err(error("无法从 Chrome 安装窗口读取扩展管理页")),
        (_, "DEVELOPER_MODE_BLOCKED" | "LOAD_BLOCKED") => {
            Err(error("所选 Chrome 配置不允许加载本地扩展，请检查其管理策略"))
        }
        (_, "FOLDER_DIALOG") => Err(error("未识别到 Chrome 的扩展目录选择器")),
        (_, "FOLDER_PATH") => Err(error(&format!(
            "Chrome 无法提交扩展目录。请在加载已解压的扩展程序时选择 {}",
            directory.display()
        ))),
        (_, "INSTALL_NOT_CONFIRMED") => Err(error("Chrome 尚未确认扩展已安装，请检查扩展页提示")),
        _ => Err(error("Windows 无法执行 Chrome 扩展安装")),
    }
}

#[cfg(windows)]
fn chrome_executable() -> Option<PathBuf> {
    use winreg::{
        enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE},
        RegKey,
    };
    let lookup = r"Software\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe";
    for root in [HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE] {
        if let Ok(key) = RegKey::predef(root).open_subkey(lookup) {
            if let Ok(value) = key.get_value::<String, _>("") {
                let path = PathBuf::from(value);
                if path.is_file() {
                    return Some(path);
                }
            }
        }
    }
    ["ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"]
        .into_iter()
        .filter_map(std::env::var_os)
        .map(|base| PathBuf::from(base).join(r"Google\Chrome\Application\chrome.exe"))
        .find(|path| path.is_file())
}

#[cfg(windows)]
fn chrome_profiles() -> Result<Vec<Value>, ZhishuError> {
    let Some(root) = std::env::var_os("LOCALAPPDATA") else {
        return Ok(Vec::new());
    };
    let root = PathBuf::from(root).join(r"Google\Chrome\User Data");
    let content = match std::fs::read(root.join("Local State")) {
        Ok(bytes) => bytes,
        Err(cause) if cause.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(cause) => return Err(cause.into()),
    };
    let state: Value = serde_json::from_slice(&content)?;
    let profiles = state["profile"]["info_cache"]
        .as_object()
        .into_iter()
        .flatten()
        .filter(|(id, entry)| {
            entry["is_omitted"] != true
                && (id.as_str() == "Default"
                    || id
                        .strip_prefix("Profile ")
                        .is_some_and(|number| number.parse::<u32>().is_ok()))
        })
        .map(|(id, entry)| {
            json!({
                "id": id,
                "name": entry["name"].as_str().filter(|name| !name.is_empty()).unwrap_or(id),
                "installed": profiles::extension_installed(&root.join(id))
            })
        })
        .collect();
    Ok(profiles)
}

#[cfg(windows)]
fn register_host(directory: &Path, port: u16, secret: &str) -> Result<(), ZhishuError> {
    use winreg::{enums::HKEY_CURRENT_USER, RegKey};
    std::fs::create_dir_all(directory)?;
    let manifest = directory.join("chrome-native-host.json");
    let executable = std::env::current_exe()?;
    std::fs::write(
        &manifest,
        serde_json::to_vec(&json!({
            "name": ZHISHU_HOST,
            "description": "智枢 · Monkey Thief",
            "type": "stdio",
            "path": executable,
            "allowed_origins": [ZHISHU_ORIGIN]
        }))?,
    )?;
    let (key, _) = RegKey::predef(HKEY_CURRENT_USER).create_subkey(ZHISHU_REGISTRY)?;
    key.set_value("Endpoint", &format!("{port}:{secret}"))?;
    key.set_value("", &manifest.to_string_lossy().into_owned())?;
    Ok(())
}

#[cfg(windows)]
fn forget_registration() -> Result<(), ZhishuError> {
    use winreg::{enums::HKEY_CURRENT_USER, RegKey};
    match RegKey::predef(HKEY_CURRENT_USER).delete_subkey(ZHISHU_REGISTRY) {
        Ok(()) => Ok(()),
        Err(cause) if cause.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(cause) => Err(cause.into()),
    }
}

#[cfg(windows)]
pub fn run_browser_host() -> bool {
    let mut args = std::env::args_os().skip(1);
    let Some(origin) = args.next() else {
        return false;
    };
    if !origin.to_string_lossy().starts_with("chrome-extension://") {
        return false;
    }
    if origin != ZHISHU_ORIGIN {
        return true;
    }
    if let Err(cause) = relay_native_messages() {
        eprintln!("智枢连接失败：{cause}");
    }
    true
}

#[cfg(windows)]
fn relay_native_messages() -> Result<(), ZhishuError> {
    use std::io::{Read, Write};
    use winreg::{enums::HKEY_CURRENT_USER, RegKey};
    let endpoint: String = RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey(ZHISHU_REGISTRY)?
        .get_value("Endpoint")?;
    let (port, token) = endpoint
        .split_once(':')
        .ok_or_else(|| error("本地连接配置无效"))?;
    let port: u16 = port
        .parse()
        .map_err(|_| error("本地连接端口无效"))?;
    if token.len() != 64 {
        return Err(error("本地连接凭证无效"));
    }
    let mut stream = std::net::TcpStream::connect((std::net::Ipv4Addr::LOCALHOST, port))
        .map_err(|_| error("请先启动智枢插件"))?;
    stream.write_all(token.as_bytes())?;
    let mut writer = stream.try_clone()?;
    std::thread::spawn(move || {
        let _ = std::io::copy(&mut std::io::stdin().lock(), &mut writer);
        let _ = writer.shutdown(std::net::Shutdown::Write);
    });
    let mut output = std::io::stdout().lock();
    let mut bytes = [0; 8192];
    loop {
        let count = stream.read(&mut bytes)?;
        if count == 0 {
            break;
        }
        output.write_all(&bytes[..count])?;
        output.flush()?;
    }
    Ok(())
}
