use crate::events::output;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::OnceLock;
use tokio::sync::{oneshot, Mutex};

type PendingHostCalls = HashMap<u64, oneshot::Sender<Result<Value, String>>>;

fn pending_map() -> &'static Mutex<PendingHostCalls> {
    static MAP: OnceLock<Mutex<PendingHostCalls>> = OnceLock::new();
    MAP.get_or_init(|| Mutex::new(HashMap::new()))
}

static NEXT_HOST_CALL_ID: AtomicU64 = AtomicU64::new(1);

pub async fn call(method: &str, payload: Value) -> Result<Value, String> {
    let host_call_id = NEXT_HOST_CALL_ID.fetch_add(1, Ordering::Relaxed);
    let (tx, rx) = oneshot::channel();
    pending_map().lock().await.insert(host_call_id, tx);

    let msg = json!({
        "hostCallId": host_call_id,
        "method": method,
        "payload": payload
    });
    if let Err(err) = output(&msg) {
        pending_map().lock().await.remove(&host_call_id);
        return Err(err.to_string());
    }

    match rx.await {
        Ok(Ok(val)) => Ok(val),
        Ok(Err(msg)) => Err(msg),
        Err(_) => Err("宿主反向调用通道已关闭".into()),
    }
}
