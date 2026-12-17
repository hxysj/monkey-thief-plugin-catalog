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
}
async fn dispatch(req: Value) -> Result<Value, ManagerError> {
    let method = req["method"].as_str().unwrap_or_default();
    if method == "ping" {
        return Ok(json!({"pong":true}));
    }
    let payload = req["payload"].clone();

    match method {
        "list" => service::list_ports().await,
        "terminate" => service::terminate_port_process(payload).await,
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
