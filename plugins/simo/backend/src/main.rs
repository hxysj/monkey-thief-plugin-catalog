mod bridge;
mod events;
mod host_rpc;
#[cfg(windows)]
mod profiles;

use bridge::SimoBridge;
use events::{output, EventSink};
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::Arc;
use tokio::io::{AsyncBufReadExt, BufReader};

fn storage_dir() -> PathBuf {
    if let Some(dir) = std::env::var_os("MT_PLUGIN_DATA_DIR") {
        return PathBuf::from(dir).join("browser-assistant");
    }
    if let Some(dir) = std::env::var_os("MT_HOST_DATA_DIR") {
        return PathBuf::from(dir)
            .join("plugins")
            .join("data")
            .join("simo")
            .join("browser-assistant");
    }
    std::env::temp_dir().join("monkey-thief-simo-browser")
}

fn main() {
    #[cfg(windows)]
    if bridge::run_browser_host() {
        return;
    }

    let runtime = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .expect("无法创建 tokio 运行时");

    runtime.block_on(async move {
        let bridge = Arc::new(SimoBridge::new(storage_dir()));
        let sink = EventSink::default();

        #[cfg(windows)]
        {
            let restore_bridge = Arc::clone(&bridge);
            let restore_sink = sink.clone();
            tokio::spawn(async move {
                restore_bridge.restore(&restore_sink).await;
            });
        }

        let stdin = tokio::io::stdin();
        let mut lines = BufReader::new(stdin).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            let req: Value = match serde_json::from_str(trimmed) {
                Ok(value) => value,
                Err(_) => continue,
            };
            let id = req.get("id").cloned().unwrap_or(Value::Null);
            let method = req["method"].as_str().unwrap_or_default().to_string();
            let payload = req.get("payload").cloned();
            let bridge = Arc::clone(&bridge);
            let sink = sink.clone();
            tokio::spawn(async move {
                let response = match bridge.dispatch(&sink, &method, payload.as_ref()).await {
                    Ok(result) => json!({ "id": id, "ok": true, "result": result }),
                    Err(error) => json!({ "id": id, "ok": false, "error": error.to_string() }),
                };
                let _ = output(&response);
            });
        }

        bridge.shutdown().await;
    });
}
