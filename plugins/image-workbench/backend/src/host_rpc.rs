use crate::core::error::ManagerError;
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

// 反向调用基座受控能力，凭据仅在进程间管道流转，不暴露给前端。
pub async fn call_host(method: &str, payload: Value) -> Result<Value, ManagerError> {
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
        return Err(ManagerError::Io(err));
    }

    match rx.await {
        Ok(Ok(val)) => Ok(val),
        Ok(Err(msg)) => Err(ManagerError::System(msg)),
        Err(_) => Err(ManagerError::System("宿主反向调用通道已关闭".into())),
    }
}

pub async fn resolve_reply(reply_id: u64, ok: bool, result: Value, error: &str) {
    if let Some(tx) = pending_map().lock().await.remove(&reply_id) {
        if ok {
            let _ = tx.send(Ok(result));
        } else {
            let _ = tx.send(Err(error.to_string()));
        }
    }
}

pub async fn list_codex_accounts() -> Result<Value, ManagerError> {
    call_host("codex.accounts.list", json!({})).await
}

pub async fn get_codex_account_auth(account_id: &str) -> Result<Value, ManagerError> {
    call_host("codex.accounts.auth", json!({ "accountId": account_id })).await
}
