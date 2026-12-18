use crate::api::web_mcp;
use crate::core::{error::ManagerError, paths::AppPaths};
use serde_json::{json, Value};

pub const PLUGIN_ID: &str = "web-mcp";
pub const FORMAT_VERSION: u64 = 1;

pub fn manifest() -> Value {
    json!({
        "supported": true,
        "formatVersion": FORMAT_VERSION,
        "title": "网页端 MCP 连接配置"
    })
}

pub fn export_data(paths: &AppPaths, payload: &Value) -> Result<Value, ManagerError> {
    if let Some(version) = payload.get("formatVersion").and_then(Value::as_u64) {
        if version != FORMAT_VERSION {
            return Err(ManagerError::System(format!(
                "不支持的备份格式版本：{version}"
            )));
        }
    }
    let backup = web_mcp::collect_backup(paths)?;
    Ok(serde_json::to_value(backup)?)
}

fn parse_backup(entry: &Value) -> Result<web_mcp::Backup, String> {
    if let Some(plugin_id) = entry.get("pluginId").and_then(Value::as_str) {
        if !plugin_id.is_empty() && plugin_id != PLUGIN_ID {
            return Err(format!("插件标识不匹配：{plugin_id}"));
        }
    }
    let format_version = entry
        .get("formatVersion")
        .and_then(Value::as_u64)
        .ok_or_else(|| "缺少备份格式版本".to_string())?;
    if format_version != FORMAT_VERSION {
        return Err(format!(
            "不支持的备份格式版本 v{format_version}（当前仅支持 v{FORMAT_VERSION}）"
        ));
    }
    let data = entry
        .get("data")
        .cloned()
        .ok_or_else(|| "备份数据损坏：缺少 data 对象".to_string())?;
    serde_json::from_value(data).map_err(|err| format!("备份数据损坏：结构无效（{err}）"))
}

fn describe_backup(b: &web_mcp::Backup) -> String {
    let mut parts = Vec::new();
    if let Some(cg) = &b.chatgpt {
        parts.push(format!("ChatGPT 隧道 {}", cg.tunnel_id));
    }
    if let Some(url) = &b.gemini_mcp_url {
        parts.push(format!("Gemini 地址 {url}"));
    }
    if parts.is_empty() {
        "暂无已保存的连接配置。".to_string()
    } else {
        parts.join("；")
    }
}

pub fn validate_backup(paths: &AppPaths, entry: &Value) -> Value {
    let local = web_mcp::collect_backup(paths).unwrap_or_default();
    let has_local = local.chatgpt.is_some() || local.gemini_mcp_url.is_some();
    let current_summary = format!("当前本机：{}", describe_backup(&local));

    let parsed = match parse_backup(entry) {
        Ok(parsed) => parsed,
        Err(message) => {
            return json!({
                "available": true,
                "compatible": false,
                "conflict": true,
                "message": message,
                "currentSummary": current_summary,
                "backupSummary": "备份数据校验未通过。"
            });
        }
    };

    json!({
        "available": true,
        "compatible": true,
        "conflict": has_local,
        "message": if has_local { "恢复将覆盖当前 ChatGPT / Gemini 网页端 MCP 连接配置，请确认。" } else { "" },
        "currentSummary": current_summary,
        "backupSummary": format!("备份包含：{}", describe_backup(&parsed))
    })
}

pub async fn restore_backup(
    service: &web_mcp::WebMcp,
    paths: &AppPaths,
    entry: &Value,
) -> Result<Value, ManagerError> {
    let parsed = parse_backup(entry).map_err(ManagerError::System)?;
    let has_chatgpt = parsed.chatgpt.is_some();
    let has_gemini = parsed.gemini_mcp_url.is_some();
    web_mcp::restore_backup(paths, parsed, false, false)?;
    service.reconcile_chatgpt(paths).await?;
    Ok(json!({
        "restored": true,
        "chatgpt": has_chatgpt,
        "gemini": has_gemini
    }))
}
