use crate::events::EventSink;
use futures_util::future::{select, Either};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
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

pub const SIMO_HOST: &str = "com.monkeythief.browser_guide";
pub const SIMO_EXTENSION_ID: &str = "bdgeggdaaddepidehgjdnpibdlnaghhe";
pub const SIMO_ORIGIN: &str = "chrome-extension://bdgeggdaaddepidehgjdnpibdlnaghhe/";
const FRAME_LIMIT: usize = 256 * 1024;
const SIMO_SKILL_NAME: &str = "simo-browser-control";

#[cfg(windows)]
const SIMO_REGISTRY: &str =
    r"Software\Google\Chrome\NativeMessagingHosts\com.monkeythief.browser_guide";

#[derive(Debug, Error)]
pub enum SimoError {
    #[error("{0}")]
    System(String),
    #[error(transparent)]
    Io(#[from] std::io::Error),
    #[error(transparent)]
    Json(#[from] serde_json::Error),
    #[error(transparent)]
    Zip(#[from] zip::result::ZipError),
}

fn error(message: &str) -> SimoError {
    SimoError::System(message.into())
}

#[derive(Clone)]
struct Connection {
    id: Uuid,
    output: mpsc::Sender<Value>,
    closed: CancellationToken,
    pending: Arc<Mutex<HashMap<String, oneshot::Sender<Value>>>>,
}

#[derive(Clone)]
struct Run {
    id: String,
    binding: String,
    tab_id: Option<u64>,
    connection: Connection,
    cancel: CancellationToken,
}

pub struct SimoBridge {
    storage_dir: PathBuf,
    listener: Mutex<Option<CancellationToken>>,
    #[cfg(windows)]
    installer: Mutex<()>,
    active: Mutex<HashMap<String, Run>>,
    connections: AtomicUsize,
    connected_profiles: Mutex<HashMap<Uuid, String>>,
    #[cfg(windows)]
    profiles: Mutex<profiles::Pairing>,
}

impl SimoBridge {
    pub fn new(storage_dir: PathBuf) -> Self {
        Self {
            storage_dir,
            listener: Mutex::new(None),
            #[cfg(windows)]
            installer: Mutex::new(()),
            active: Mutex::new(HashMap::new()),
            connections: AtomicUsize::new(0),
            connected_profiles: Mutex::new(HashMap::new()),
            #[cfg(windows)]
            profiles: Mutex::new(profiles::Pairing::default()),
        }
    }

    pub async fn dispatch(
        self: &Arc<Self>,
        events: &EventSink,
        action: &str,
        payload: Option<&Value>,
    ) -> Result<Value, SimoError> {
        match action {
            "ping" => Ok(json!({ "pong": true })),
            "direct-skill-status" => {
                let (_, exists) = managed_skill_path()?;
                Ok(json!({
                    "name": SIMO_SKILL_NAME,
                    "status": if exists { "installed" } else { "not-installed" }
                }))
            }
            "install-direct-skill" => {
                let (destination, replacing) = managed_skill_path()?;
                let bundle = skill_bundle_dir()?;
                if destination.exists() {
                    std::fs::remove_dir_all(&destination)?;
                }
                copy_dir_recursive(&bundle, &destination)?;
                Ok(json!({
                    "status": if replacing { "updated" } else { "installed" },
                    "path": destination.to_string_lossy()
                }))
            }
            "export-direct-skill" => {
                let bundle = skill_bundle_dir()?;
                let target = payload
                    .and_then(|value| value["targetPath"].as_str())
                    .filter(|value| !value.trim().is_empty())
                    .ok_or_else(|| error("未选择导出路径"))?;
                write_zip_from_dir(&bundle, Path::new(target))?;
                Ok(json!({ "canceled": false, "filePath": target }))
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
                    .map_err(|_| error("SIMO 正在安装"))?;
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
            "history" | "history-messages" => Ok(json!({
                "threads": [],
                "messages": [],
                "hasMore": false
            })),
            _ => Err(error("未知 SIMO 桥接操作")),
        }
    }

    #[cfg(windows)]
    pub async fn restore(self: &Arc<Self>, events: &EventSink) {
        use winreg::{enums::HKEY_CURRENT_USER, RegKey};
        if RegKey::predef(HKEY_CURRENT_USER)
            .open_subkey(SIMO_REGISTRY)
            .is_ok()
        {
            if let Err(cause) = self.start(events).await {
                eprintln!("SIMO 桥接启动失败：{cause}");
            }
        }
    }

    #[cfg(windows)]
    async fn start(self: &Arc<Self>, events: &EventSink) -> Result<(), SimoError> {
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
        for run in self.active.lock().await.values() {
            run.cancel.cancel();
        }
    }

    async fn serve(
        self: &Arc<Self>,
        _events: EventSink,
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
            SIMO_HOST.as_bytes(),
        );
        if ring::hmac::verify(&key, SIMO_HOST.as_bytes(), candidate.as_ref()).is_err() {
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
            if message["type"] == "tool-result" {
                if let Some(reply) = connection.pending.lock().await.remove(id) {
                    let _ = reply.send(message);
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
                let result = bridge.request(&client, &request_id, &message).await;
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
        self.connections.fetch_sub(1, Ordering::Relaxed);
    }

    async fn request(
        &self,
        client: &Connection,
        id: &str,
        request: &Value,
    ) -> Result<Value, SimoError> {
        let params = &request["params"];
        let method = request["method"].as_str().unwrap_or("");
        if client.closed.is_cancelled() {
            return Err(error("Chrome 连接已关闭"));
        }
        if method == "cancel" {
            if let Some(run) = self
                .active
                .lock()
                .await
                .get(params["runId"].as_str().unwrap_or(""))
                .filter(|run| run.connection.id == client.id)
            {
                run.cancel.cancel();
            }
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
        if method == "catalog" {
            let accounts = crate::host_rpc::call("codex.accounts.list", json!({})).await.unwrap_or(json!([]));
            return Ok(json!({
                "providers": [],
                "codexAccounts": accounts,
                "routingMode": "plugin",
                "localModels": [],
                "skills": [],
                "runtimeModels": []
            }));
        }
        if method == "send" {
            let binding = params["bindingId"]
                .as_str()
                .filter(|binding| Uuid::parse_str(binding).is_ok())
                .ok_or_else(|| error("网页授权已失效，请重新点击扩展图标"))?;
            let run = Run {
                id: id.into(),
                binding: binding.into(),
                tab_id: params["tabId"].as_u64(),
                connection: client.clone(),
                cancel: client.closed.child_token(),
            };
            self.active.lock().await.insert(id.to_owned(), run);
            let _ = client
                .output
                .send(json!({
                    "type": "event",
                    "runId": id,
                    "event": { "type": "thread", "threadId": Uuid::new_v4().to_string() }
                }))
                .await;
            self.active.lock().await.remove(id);
            return Ok(json!({ "text": "请在宿主 AI 面板或扩展侧栏中查看结果" }));
        }
        Err(error("SIMO 扩展不支持此操作"))
    }
}

fn skill_bundle_dir() -> Result<PathBuf, SimoError> {
    let mut candidates = Vec::new();
    if let Some(plugin_dir) = std::env::var_os("MT_PLUGIN_DIR") {
        candidates.push(
            PathBuf::from(plugin_dir)
                .join("assets")
                .join("simo-browser-control"),
        );
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(root) = exe.parent().and_then(Path::parent) {
            candidates.push(root.join("assets").join("simo-browser-control"));
        }
    }
    candidates.push(PathBuf::from("assets").join("simo-browser-control"));
    for dir in candidates {
        if dir.join("SKILL.md").is_file() {
            return Ok(dir);
        }
    }
    Err(error("找不到 SIMO 技能包资源"))
}

fn managed_skill_path() -> Result<(PathBuf, bool), SimoError> {
    let home = std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .ok_or_else(|| error("无法定位用户目录"))?;
    let path = PathBuf::from(home)
        .join(".codex")
        .join("skills")
        .join(SIMO_SKILL_NAME);
    let exists = path.exists();
    Ok((path, exists))
}

fn write_zip_from_dir(src: &Path, dst: &Path) -> Result<(), SimoError> {
    if let Some(parent) = dst.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent)?;
        }
    }
    let file = std::fs::File::create(dst)?;
    let mut writer = zip::ZipWriter::new(file);
    let options = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated);
    append_dir_to_zip(&mut writer, src, src, options)?;
    writer.finish()?;
    Ok(())
}

fn append_dir_to_zip<W: std::io::Write + std::io::Seek>(
    writer: &mut zip::ZipWriter<W>,
    root: &Path,
    current: &Path,
    options: zip::write::SimpleFileOptions,
) -> Result<(), SimoError> {
    use std::io::Write;
    for entry in std::fs::read_dir(current)? {
        let entry = entry?;
        let path = entry.path();
        let rel = path
            .strip_prefix(root)
            .map_err(|err| error(&format!("计算导出相对路径失败：{err}")))?;
        let zip_name = rel
            .components()
            .map(|c| c.as_os_str().to_string_lossy())
            .collect::<Vec<_>>()
            .join("/");
        if entry.file_type()?.is_dir() {
            if !zip_name.is_empty() {
                writer.add_directory(format!("{zip_name}/"), options)?;
            }
            append_dir_to_zip(writer, root, &path, options)?;
        } else {
            let bytes = std::fs::read(&path)?;
            writer.start_file(zip_name, options)?;
            writer.write_all(&bytes)?;
        }
    }
    Ok(())
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> Result<(), SimoError> {
    std::fs::create_dir_all(dst)?;
    for entry in std::fs::read_dir(src)? {
        let entry = entry?;
        let target = dst.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            copy_dir_recursive(&entry.path(), &target)?;
        } else {
            std::fs::copy(entry.path(), target)?;
        }
    }
    Ok(())
}

async fn read_frame(input: &mut (impl AsyncRead + Unpin)) -> Result<Value, SimoError> {
    let length = input.read_u32_le().await? as usize;
    if length == 0 || length > FRAME_LIMIT {
        return Err(error("SIMO 消息超过大小限制"));
    }
    let mut bytes = vec![0; length];
    input.read_exact(&mut bytes).await?;
    Ok(serde_json::from_slice(&bytes)?)
}

async fn write_frame(output: &mut (impl AsyncWrite + Unpin), value: &Value) -> Result<(), SimoError> {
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

async fn write_packet(output: &mut (impl AsyncWrite + Unpin), bytes: &[u8]) -> Result<(), SimoError> {
    output.write_u32_le(bytes.len() as u32).await?;
    output.write_all(bytes).await?;
    output.flush().await?;
    Ok(())
}

#[cfg(windows)]
fn extension_directory() -> Result<PathBuf, SimoError> {
    let mut candidates = Vec::new();
    if let Some(plugin_dir) = std::env::var_os("MT_PLUGIN_DIR") {
        candidates.push(PathBuf::from(plugin_dir).join("assets").join("simo-extension"));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(root) = exe.parent().and_then(Path::parent) {
            candidates.push(root.join("assets").join("simo-extension"));
        }
    }
    candidates.push(PathBuf::from("assets").join("simo-extension"));
    for dir in candidates {
        if dir.join("manifest.json").is_file() {
            return Ok(dir);
        }
    }
    Err(error("找不到 SIMO 扩展资源，请重新安装 SIMO 插件"))
}

#[cfg(windows)]
async fn install_extension(
    mut command: std::process::Command,
    chrome: &Path,
    directory: &Path,
) -> Result<(), SimoError> {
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
        .env("AI_MANAGER_INSTALL_EXTENSION", SIMO_EXTENSION_ID)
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
fn chrome_profiles() -> Result<Vec<Value>, SimoError> {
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
fn register_host(directory: &Path, port: u16, secret: &str) -> Result<(), SimoError> {
    use winreg::{enums::HKEY_CURRENT_USER, RegKey};
    std::fs::create_dir_all(directory)?;
    let manifest = directory.join("chrome-native-host.json");
    let executable = std::env::current_exe()?;
    std::fs::write(
        &manifest,
        serde_json::to_vec(&json!({
            "name": SIMO_HOST,
            "description": "SIMO · Monkey Thief",
            "type": "stdio",
            "path": executable,
            "allowed_origins": [SIMO_ORIGIN]
        }))?,
    )?;
    let (key, _) = RegKey::predef(HKEY_CURRENT_USER).create_subkey(SIMO_REGISTRY)?;
    key.set_value("Endpoint", &format!("{port}:{secret}"))?;
    key.set_value("", &manifest.to_string_lossy().into_owned())?;
    Ok(())
}

#[cfg(windows)]
fn forget_registration() -> Result<(), SimoError> {
    use winreg::{enums::HKEY_CURRENT_USER, RegKey};
    match RegKey::predef(HKEY_CURRENT_USER).delete_subkey(SIMO_REGISTRY) {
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
    if origin != SIMO_ORIGIN {
        return true;
    }
    if let Err(cause) = relay_native_messages() {
        eprintln!("SIMO 连接失败：{cause}");
    }
    true
}

#[cfg(windows)]
fn relay_native_messages() -> Result<(), SimoError> {
    use std::io::{Read, Write};
    use winreg::{enums::HKEY_CURRENT_USER, RegKey};
    let endpoint: String = RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey(SIMO_REGISTRY)?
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
        .map_err(|_| error("请先启动 SIMO 插件"))?;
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
