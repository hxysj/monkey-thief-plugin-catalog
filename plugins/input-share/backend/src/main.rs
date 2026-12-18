mod backup;
mod runtime;
mod transport;
#[cfg(windows)]
mod input_share;

use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::Arc;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::sync::Mutex;

pub type ServiceError = String;

fn resolve_data_dir() -> PathBuf {
    if let Ok(dir) = std::env::var("MT_PLUGIN_DATA_DIR") {
        let trimmed = dir.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed);
        }
    }
    std::env::current_dir()
        .unwrap_or_else(|_| PathBuf::from("."))
        .join("data")
}

#[tokio::main]
async fn main() {
    let data_dir = resolve_data_dir();
    let _ = std::fs::create_dir_all(&data_dir);
    let registry = runtime::ServiceRegistry::new(data_dir);
    let stdout = Arc::new(Mutex::new(tokio::io::stdout()));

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
            .unwrap_or("")
            .to_string();
        let payload = req.get("payload").cloned().unwrap_or_else(|| json!({}));

        let reg = registry.clone();
        let out = stdout.clone();
        tokio::spawn(async move {
            let reply = match method.as_str() {
                "action" => match runtime::dispatch(&reg, payload).await {
                    Ok(data) => json!({ "id": id, "ok": true, "result": data }),
                    Err(error) => json!({ "id": id, "ok": false, "error": error }),
                },
                "ping" => json!({ "id": id, "ok": true, "result": { "pong": true } }),
                "backup.manifest" => {
                    json!({ "id": id, "ok": true, "result": backup::manifest() })
                }
                "backup.export" => match backup::export_data(&reg, &payload).await {
                    Ok(data) => json!({ "id": id, "ok": true, "result": data }),
                    Err(error) => json!({ "id": id, "ok": false, "error": error }),
                },
                "backup.validate" => {
                    let result = backup::validate_backup(&reg, &payload).await;
                    json!({ "id": id, "ok": true, "result": result })
                }
                "backup.restore" => match backup::restore_backup(&reg, &payload).await {
                    Ok(data) => json!({ "id": id, "ok": true, "result": data }),
                    Err(error) => json!({ "id": id, "ok": false, "error": error }),
                },
                _ => json!({
                    "id": id,
                    "ok": false,
                    "error": format!("未知后端方法：{method}")
                }),
            };
            if let Ok(text) = serde_json::to_string(&reply) {
                let mut guard = out.lock().await;
                let _ = guard.write_all(text.as_bytes()).await;
                let _ = guard.write_all(b"\n").await;
                let _ = guard.flush().await;
            }
        });
    }

    registry.shutdown().await;
}
