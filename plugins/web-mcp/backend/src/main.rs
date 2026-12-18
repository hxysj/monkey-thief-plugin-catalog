mod api;
mod backup;
mod core;

use crate::api::web_mcp::WebMcp;
use crate::core::{error::ManagerError, paths::{resolve_app_paths, AppPaths}};
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::Arc;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::sync::Mutex;

fn resolve_data_root() -> PathBuf {
    if let Some(dir) = std::env::var_os("MT_PLUGIN_DATA_DIR") {
        if !dir.is_empty() {
            return PathBuf::from(dir);
        }
    }
    std::env::temp_dir().join("monkey-thief-web-mcp")
}

async fn dispatch(
    service: &WebMcp,
    paths: &AppPaths,
    method: &str,
    payload: Value,
) -> Result<Value, ManagerError> {
    match method {
        "ping" => Ok(json!({ "pong": true })),
        "backup.manifest" => Ok(backup::manifest()),
        "backup.export" => backup::export_data(paths, &payload),
        "backup.validate" => Ok(backup::validate_backup(paths, &payload)),
        "backup.restore" => backup::restore_backup(service, paths, &payload).await,
        _ => service.dispatch(paths, method, payload).await,
    }
}

#[tokio::main]
async fn main() {
    let root = resolve_data_root();
    let _ = std::fs::create_dir_all(&root);
    let paths = Arc::new(resolve_app_paths(&root));
    let service = Arc::new(WebMcp::default());
    let stdout = Arc::new(Mutex::new(tokio::io::stdout()));

    // 后台插件启动后自动恢复上次记住的隧道连接。
    {
        let restore_service = Arc::clone(&service);
        let restore_paths = Arc::clone(&paths);
        tokio::spawn(async move {
            restore_service.restore(&restore_paths).await;
        });
    }

    let mut lines = BufReader::new(tokio::io::stdin()).lines();
    while let Ok(Some(line)) = lines.next_line().await {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Ok(req) = serde_json::from_str::<Value>(trimmed) else {
            continue;
        };
        let Some(id) = req.get("id").and_then(Value::as_u64) else {
            continue;
        };
        let method = req
            .get("method")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        let payload = req.get("payload").cloned().unwrap_or(Value::Null);

        let svc = Arc::clone(&service);
        let p = Arc::clone(&paths);
        let out = Arc::clone(&stdout);
        tokio::spawn(async move {
            let reply = match dispatch(&svc, &p, &method, payload).await {
                Ok(result) => json!({ "id": id, "ok": true, "result": result }),
                Err(error) => json!({ "id": id, "ok": false, "error": error.to_string() }),
            };
            if let Ok(text) = serde_json::to_string(&reply) {
                let mut guard = out.lock().await;
                let _ = guard.write_all(text.as_bytes()).await;
                let _ = guard.write_all(b"\n").await;
                let _ = guard.flush().await;
            }
        });
    }

    service.shutdown().await;
}
