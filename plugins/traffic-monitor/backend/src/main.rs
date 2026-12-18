mod service;
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, BufReader};
#[derive(Debug, thiserror::Error)]
pub enum ManagerError {
    #[error("{0}")]
    System(String),
    #[error("{0}")]
    Io(#[from] std::io::Error),
    #[error("{0}")]
    Json(#[from] serde_json::Error),
    #[error("{0}")]
    Sqlite(#[from] rusqlite::Error),
}
fn plugin_data_root() -> Result<std::path::PathBuf, ManagerError> {
    let dir: std::path::PathBuf = std::env::var_os("MT_PLUGIN_DATA_DIR")
        .map(Into::into)
        .ok_or_else(|| ManagerError::System("缺少插件数据路径".into()))?;
    std::fs::create_dir_all(&dir)?;
    Ok(dir)
}
async fn dispatch(req: Value) -> Result<Value, ManagerError> {
    let method = req["method"].as_str().unwrap_or_default();
    if method == "ping" {
        return Ok(json!({"pong":true}));
    }
    if method == "backup.manifest" {
        return Ok(service::backup_manifest());
    }
    let payload = req["payload"].clone();
    let root = plugin_data_root()?;
    match method {
        "backup.export" => service::backup_export(&root, payload).await,
        "backup.validate" => service::backup_validate(&root, payload).await,
        "backup.restore" => service::backup_restore(&root, payload).await,
        "snapshot" => service::snapshot().await,
        "installedApps" => service::installed_apps().await,
        "appIcons" => service::app_icons(payload).await,
        "checkProxy" => service::check_proxy(payload).await,
        "getProfile" => service::get_profile(&root).await,
        "saveProfile" => service::save_profile(&root, payload).await,
        "previewRule" => service::preview_rule(payload),
        _ => Err(ManagerError::System(format!("不支持的方法 {method}"))),
    }
}
#[tokio::main]
async fn main() {
    let mut lines = BufReader::new(tokio::io::stdin()).lines();
    while let Ok(Some(line)) = lines.next_line().await {
        let Ok(req) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        let Some(id) = req["id"].as_u64() else {
            continue;
        };
        tokio::spawn(async move {
            let reply = match dispatch(req).await {
                Ok(result) => json!({"id":id,"ok":true,"result":result}),
                Err(e) => json!({"id":id,"ok":false,"error":e.to_string()}),
            };
            println!("{reply}");
        });
    }
}
