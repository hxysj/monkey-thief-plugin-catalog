mod core;
mod events;
mod host_rpc;
mod image_prompt_store;
mod image_store;
mod image_workbench;

use core::{
    error::ManagerError,
    paths::{resolve_app_paths, AppPaths},
};
use serde_json::{json, Value};
use std::path::PathBuf;
use tokio::io::{AsyncBufReadExt, BufReader};

fn data_root() -> Result<PathBuf, ManagerError> {
    if let Some(dir) = std::env::var_os("MT_PLUGIN_DATA_DIR") {
        return Ok(PathBuf::from(dir));
    }
    if let Some(dir) = std::env::var_os("MT_HOST_DATA_DIR") {
        return Ok(PathBuf::from(dir).join("plugins").join("data").join("image-workbench"));
    }
    Err(ManagerError::System("缺少 MT_PLUGIN_DATA_DIR 环境变量".into()))
}

fn prompt_seed_path() -> PathBuf {
    let names = ["gpt-image-2-prompts.json.gz", "gpt-image-2-prompts.json"];
    if let Some(dir) = std::env::var_os("MT_PLUGIN_DIR") {
        let base = PathBuf::from(dir).join("assets");
        for name in names {
            let candidate = base.join(name);
            if candidate.is_file() {
                return candidate;
            }
        }
    }
    for name in names {
        let candidate = PathBuf::from("assets").join(name);
        if candidate.is_file() {
            return candidate;
        }
    }
    PathBuf::from("assets").join("gpt-image-2-prompts.json.gz")
}

async fn dispatch(
    app: events::EventSink,
    paths: &AppPaths,
    req: Value,
) -> Result<Value, ManagerError> {
    let method = req["method"].as_str().unwrap_or_default();
    let payload = req.get("payload").cloned().unwrap_or_else(|| json!({}));

    if method == "ping" {
        return Ok(json!({ "pong": true }));
    }

    match method {
        "prompts-catalog" | "prompts-list" | "prompts-detail" | "prompts-import" => {
            let paths = paths.clone();
            let seed_path = prompt_seed_path();
            let channel = format!("tools:image-{method}");
            tokio::task::spawn_blocking(move || {
                image_prompt_store::dispatch(&paths, &seed_path, &channel, payload)
            })
            .await
            .map_err(|err| ManagerError::System(err.to_string()))?
        }
        "accounts" => image_workbench::accounts().await,
        "models" => image_workbench::models(paths, payload).await,
        "quota" => image_workbench::quota(paths, payload).await,
        "submit" => image_workbench::submit(&app, paths, payload).await,
        "submit-batch" => image_workbench::submit_batch(&app, paths, payload).await,
        "resume" => image_workbench::resume(&app, paths, payload).await,
        "wait" => image_workbench::wait_tasks(paths, payload).await,
        "history" => image_store::history(paths),
        "web-conversations" => image_store::list_web_conversations(paths),
        "web-conversations-delete" => image_workbench::delete_web_conversations(paths, payload).await,
        "list" => {
            let paths = paths.clone();
            tokio::task::spawn_blocking(move || image_store::list(&paths, &payload))
                .await
                .map_err(|err| ManagerError::System(err.to_string()))?
        }
        "previews" => {
            let paths = paths.clone();
            let ids: Vec<String> = serde_json::from_value(payload["ids"].clone())?;
            tokio::task::spawn_blocking(move || image_store::previews(&paths, &ids))
                .await
                .map_err(|err| ManagerError::System(err.to_string()))?
        }
        "detail" => image_store::detail(paths, payload["id"].as_str().unwrap_or("")),
        "inputs" => image_store::inputs(paths, payload["id"].as_str().unwrap_or("")),
        "clear-results" => {
            let ids: Vec<String> = serde_json::from_value(payload["ids"].clone())?;
            image_store::clear_results(paths, &ids)
        }
        "delete" => {
            let ids: Vec<String> = serde_json::from_value(payload["ids"].clone())?;
            let result = image_store::delete(paths, &ids)?;
            image_workbench::notify_deleted_tasks(&ids);
            Ok(result)
        }
        "cancel" => {
            let ids: Vec<String> = serde_json::from_value(payload["ids"].clone())?;
            let recoverable = payload["recoverable"] == true;
            let result = image_store::cancel(paths, &ids, recoverable)?;
            if let Some(items) = result["items"].as_array() {
                for task in items {
                    image_workbench::publish_task(&app, task);
                }
            }
            Ok(result)
        }
        "export" => image_workbench::export(&app, paths, payload).await,
        "task-export" => image_workbench::export_task_bundle(paths, payload).await,
        "task-import" => image_workbench::import_task_bundle(paths, payload).await,
        _ => Err(ManagerError::UnknownChannel(method.into())),
    }
}

#[tokio::main]
async fn main() {
    let root = match data_root() {
        Ok(dir) => dir,
        Err(err) => {
            eprintln!("image-workbench-service 启动失败：{err}");
            std::process::exit(1);
        }
    };
    let paths = resolve_app_paths(&root);
    let _ = image_store::initialize(&paths);
    let _ = image_prompt_store::initialize(&paths);
    let sink = events::EventSink;

    let mut lines = BufReader::new(tokio::io::stdin()).lines();
    while let Ok(Some(line)) = lines.next_line().await {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Ok(req) = serde_json::from_str::<Value>(trimmed) else {
            continue;
        };
        if let Some(reply_id) = req.get("hostReplyId").and_then(Value::as_u64) {
            let ok = req.get("ok").and_then(Value::as_bool).unwrap_or(false);
            let result = req.get("result").cloned().unwrap_or(Value::Null);
            let error = req.get("error").and_then(Value::as_str).unwrap_or("");
            host_rpc::resolve_reply(reply_id, ok, result, error).await;
            continue;
        }
        let Some(id) = req.get("id").and_then(Value::as_u64) else {
            continue;
        };
        let app = sink.clone();
        let paths = paths.clone();
        tokio::spawn(async move {
            let reply = match dispatch(app, &paths, req).await {
                Ok(result) => json!({ "id": id, "ok": true, "result": result }),
                Err(err) => json!({ "id": id, "ok": false, "error": err.to_string() }),
            };
            let _ = events::output(&reply);
        });
    }
}
