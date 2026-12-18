use crate::core::{error::ManagerError, paths::AppPaths};
use crate::lan_share::LanShareServerRegistry;
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::path::{Component, Path, PathBuf};
use uuid::Uuid;

pub const PLUGIN_ID: &str = "lan-share";
pub const FORMAT_VERSION: u64 = 1;
const MAX_UPLOAD_BACKUP_BYTES: usize = 200 * 1024 * 1024;

pub fn manifest() -> Value {
    json!({
        "supported": true,
        "formatVersion": FORMAT_VERSION,
        "title": "设备快传记录、配置与文件"
    })
}

fn is_safe_rel_path(rel: &str) -> bool {
    if rel.is_empty() || rel.contains('\0') || rel.ends_with(".part") {
        return false;
    }
    let path = Path::new(rel);
    if path.is_absolute() {
        return false;
    }
    let mut count = 0usize;
    for comp in path.components() {
        match comp {
            Component::Normal(_) => count += 1,
            _ => return false,
        }
    }
    count > 0
}

fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut out = String::with_capacity(digest.len() * 2);
    for byte in digest {
        out.push_str(&format!("{byte:02x}"));
    }
    out
}

fn read_json_value(path: &str) -> Result<Option<Value>, ManagerError> {
    let p = Path::new(path);
    if !p.is_file() {
        return Ok(None);
    }
    let text = std::fs::read_to_string(p)?;
    Ok(Some(serde_json::from_str(&text)?))
}

fn read_json_array(path: &str) -> Result<Vec<Value>, ManagerError> {
    match read_json_value(path)? {
        Some(Value::Array(items)) => Ok(items),
        Some(_) => Err(ManagerError::System(format!("记录文件格式无效：{path}"))),
        None => Ok(Vec::new()),
    }
}

fn collect_upload_files(
    root: &Path,
    current: &Path,
    out: &mut Vec<Value>,
    total_bytes: &mut usize,
) -> Result<(), ManagerError> {
    if !current.is_dir() {
        return Ok(());
    }
    let mut entries = std::fs::read_dir(current)?.collect::<Result<Vec<_>, _>>()?;
    entries.sort_by_key(|entry| entry.file_name());
    for entry in entries {
        let path = entry.path();
        let file_type = entry.file_type()?;
        if file_type.is_symlink() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        // 跳过传输中的临时分片文件，避免备份不完整数据。
        if name.ends_with(".part") || name.ends_with(".tmp") {
            continue;
        }
        if file_type.is_dir() {
            collect_upload_files(root, &path, out, total_bytes)?;
        } else if file_type.is_file() {
            let rel = path
                .strip_prefix(root)
                .map_err(|err| ManagerError::System(format!("计算上传文件相对路径失败：{err}")))?;
            let rel_str = rel
                .components()
                .map(|c| c.as_os_str().to_string_lossy().into_owned())
                .collect::<Vec<_>>()
                .join("/");
            if !is_safe_rel_path(&rel_str) {
                continue;
            }
            let bytes = std::fs::read(&path)?;
            *total_bytes = total_bytes.saturating_add(bytes.len());
            if *total_bytes > MAX_UPLOAD_BACKUP_BYTES {
                return Err(ManagerError::System("设备快传备份文件体积超过 200 MiB 限制".into()));
            }
            out.push(json!({
                "path": rel_str,
                "size": bytes.len(),
                "sha256": sha256_hex(&bytes),
                "contentBase64": STANDARD.encode(&bytes)
            }));
        }
    }
    Ok(())
}

pub async fn export_data(
    registry: &LanShareServerRegistry,
    paths: &AppPaths,
    payload: &Value,
) -> Result<Value, ManagerError> {
    if let Some(version) = payload.get("formatVersion").and_then(Value::as_u64) {
        if version != FORMAT_VERSION {
            return Err(ManagerError::System(format!(
                "不支持的备份格式版本：{version}"
            )));
        }
    }
    let _storage = registry.storage.lock().await;
    let config = read_json_value(&paths.lan_share_files.config)?;
    let devices = read_json_array(&paths.lan_share_files.devices)?;
    let sessions = read_json_array(&paths.lan_share_files.sessions)?;
    let groups = read_json_array(&paths.lan_share_files.groups)?;
    let messages = read_json_array(&paths.lan_share_files.messages)?;
    let files = read_json_array(&paths.lan_share_files.files)?;
    let downloads = read_json_array(&paths.lan_share_files.downloads)?;
    let saved_files = read_json_array(&paths.lan_share_files.saved_files)?;

    let uploads_dir = Path::new(&paths.lan_share_dir).join("uploads");
    let mut upload_files = Vec::new();
    let mut total_bytes = 0usize;
    collect_upload_files(&uploads_dir, &uploads_dir, &mut upload_files, &mut total_bytes)?;

    Ok(json!({
        "records": {
            "config": config,
            "devices": devices,
            "sessions": sessions,
            "groups": groups,
            "messages": messages,
            "files": files,
            "downloads": downloads,
            "savedFiles": saved_files
        },
        "uploadFiles": upload_files
    }))
}

struct ParsedUploadFile {
    rel_path: String,
    bytes: Vec<u8>,
}

struct ParsedBackup {
    config: Option<Value>,
    devices: Vec<Value>,
    sessions: Vec<Value>,
    groups: Vec<Value>,
    messages: Vec<Value>,
    files: Vec<Value>,
    downloads: Vec<Value>,
    saved_files: Vec<Value>,
    upload_files: Vec<ParsedUploadFile>,
}

fn require_array(obj: &serde_json::Map<String, Value>, key: &str) -> Result<Vec<Value>, String> {
    obj.get(key)
        .and_then(Value::as_array)
        .cloned()
        .ok_or_else(|| format!("备份数据损坏：records.{key} 必须为数组"))
}

fn parse_backup_entry(entry: &Value) -> Result<ParsedBackup, String> {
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
        .and_then(Value::as_object)
        .ok_or_else(|| "备份数据损坏：缺少 data 对象".to_string())?;
    let records = data
        .get("records")
        .and_then(Value::as_object)
        .ok_or_else(|| "备份数据损坏：缺少 records 对象".to_string())?;
    let config = match records.get("config") {
        None | Some(Value::Null) => None,
        Some(value) if value.is_object() => Some(value.clone()),
        Some(_) => return Err("备份数据损坏：records.config 必须为对象或 null".into()),
    };
    let devices = require_array(records, "devices")?;
    let sessions = require_array(records, "sessions")?;
    let groups = require_array(records, "groups")?;
    let messages = require_array(records, "messages")?;
    let files = require_array(records, "files")?;
    let downloads = require_array(records, "downloads")?;
    let saved_files = require_array(records, "savedFiles")?;

    let raw_uploads = data
        .get("uploadFiles")
        .and_then(Value::as_array)
        .ok_or_else(|| "备份数据损坏：uploadFiles 必须为数组".to_string())?;

    let mut seen = HashSet::new();
    let mut upload_files = Vec::with_capacity(raw_uploads.len());
    let mut total_bytes = 0usize;

    for item in raw_uploads {
        let obj = item
            .as_object()
            .ok_or_else(|| "备份数据损坏：uploadFiles 条目必须为对象".to_string())?;
        let rel_path = obj
            .get("path")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        if !is_safe_rel_path(&rel_path) {
            return Err(format!("备份数据损坏：非法文件路径 {rel_path:?}"));
        }
        if !seen.insert(rel_path.clone()) {
            return Err(format!("备份数据损坏：重复的文件路径 {rel_path}"));
        }
        let encoded = obj
            .get("contentBase64")
            .and_then(Value::as_str)
            .ok_or_else(|| format!("备份数据损坏：缺少文件内容 {rel_path}"))?;
        let bytes = STANDARD
            .decode(encoded)
            .map_err(|_| format!("备份数据损坏：文件 Base64 解码失败 {rel_path}"))?;
        if let Some(expected_size) = obj.get("size").and_then(Value::as_u64) {
            if bytes.len() as u64 != expected_size {
                return Err(format!("备份数据损坏：文件大小校验失败 {rel_path}"));
            }
        }
        if let Some(expected_hash) = obj.get("sha256").and_then(Value::as_str) {
            if !expected_hash.is_empty() && sha256_hex(&bytes) != expected_hash {
                return Err(format!("备份数据损坏：文件校验和不匹配 {rel_path}"));
            }
        }
        total_bytes = total_bytes.saturating_add(bytes.len());
        if total_bytes > MAX_UPLOAD_BACKUP_BYTES {
            return Err("备份文件总大小超过体积限制".into());
        }
        upload_files.push(ParsedUploadFile { rel_path, bytes });
    }

    Ok(ParsedBackup {
        config,
        devices,
        sessions,
        groups,
        messages,
        files,
        downloads,
        saved_files,
        upload_files,
    })
}

fn summarize_local(paths: &AppPaths) -> (usize, usize, usize, bool) {
    let devices = read_json_array(&paths.lan_share_files.devices)
        .unwrap_or_default()
        .len();
    let messages = read_json_array(&paths.lan_share_files.messages)
        .unwrap_or_default()
        .len();
    let files = read_json_array(&paths.lan_share_files.files)
        .unwrap_or_default()
        .len();
    let has_config = Path::new(&paths.lan_share_files.config).is_file();
    let has_local = has_config || devices > 0 || messages > 0 || files > 0;
    (devices, messages, files, has_local)
}

pub async fn validate_backup(
    registry: &LanShareServerRegistry,
    paths: &AppPaths,
    entry: &Value,
) -> Value {
    let (local_devices, local_messages, local_files, has_local) = {
        let _storage = registry.storage.lock().await;
        summarize_local(paths)
    };
    let current_summary = format!(
        "当前本机：{local_devices} 台设备，{local_messages} 条消息，{local_files} 个文件记录。"
    );

    let parsed = match parse_backup_entry(entry) {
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

    let backup_summary = format!(
        "备份包含：{} 台设备，{} 条消息，{} 个文件记录，{} 个已上传附件文件。",
        parsed.devices.len(),
        parsed.messages.len(),
        parsed.files.len(),
        parsed.upload_files.len()
    );

    json!({
        "available": true,
        "compatible": true,
        "conflict": has_local,
        "message": if has_local { "恢复将替换当前设备快传记录、配置与附件文件，请确认。" } else { "" },
        "currentSummary": current_summary,
        "backupSummary": backup_summary
    })
}

pub async fn restore_backup(
    registry: &LanShareServerRegistry,
    paths: &AppPaths,
    entry: &Value,
) -> Result<Value, ManagerError> {
    let parsed = parse_backup_entry(entry).map_err(ManagerError::System)?;
    let _storage = registry.storage.lock().await;

    let target_dir = PathBuf::from(&paths.lan_share_dir);
    let parent = target_dir
        .parent()
        .map(PathBuf::from)
        .ok_or_else(|| ManagerError::System("无效的设备快传存储路径".into()))?;
    std::fs::create_dir_all(&parent)?;

    let staging_dir = parent.join(format!("lan-share.restore-{}", Uuid::new_v4()));
    let backup_dir = parent.join(format!("lan-share.bak-{}", Uuid::new_v4()));

    let stage_result = (|| -> Result<(), ManagerError> {
        std::fs::create_dir_all(&staging_dir)?;
        if let Some(config) = &parsed.config {
            std::fs::write(
                staging_dir.join("config.json"),
                format!("{}\n", serde_json::to_string_pretty(config)?),
            )?;
        }
        let array_files: [(&str, &Vec<Value>); 7] = [
            ("devices.json", &parsed.devices),
            ("sessions.json", &parsed.sessions),
            ("groups.json", &parsed.groups),
            ("messages.json", &parsed.messages),
            ("files.json", &parsed.files),
            ("downloads.json", &parsed.downloads),
            ("saved-files.json", &parsed.saved_files),
        ];
        for (name, items) in array_files {
            std::fs::write(
                staging_dir.join(name),
                format!("{}\n", serde_json::to_string_pretty(items)?),
            )?;
        }
        if !parsed.upload_files.is_empty() {
            let uploads_root = staging_dir.join("uploads");
            std::fs::create_dir_all(&uploads_root)?;
            for file in &parsed.upload_files {
                let dest = uploads_root.join(&file.rel_path);
                if let Some(p) = dest.parent() {
                    std::fs::create_dir_all(p)?;
                }
                std::fs::write(&dest, &file.bytes)?;
            }
        }
        Ok(())
    })();

    if let Err(err) = stage_result {
        let _ = std::fs::remove_dir_all(&staging_dir);
        return Err(err);
    }

    let had_existing = target_dir.exists();
    if had_existing {
        if let Err(err) = std::fs::rename(&target_dir, &backup_dir) {
            let _ = std::fs::remove_dir_all(&staging_dir);
            return Err(err.into());
        }
    }

    if let Err(err) = std::fs::rename(&staging_dir, &target_dir) {
        if had_existing && backup_dir.exists() {
            let _ = std::fs::rename(&backup_dir, &target_dir);
        }
        let _ = std::fs::remove_dir_all(&staging_dir);
        return Err(err.into());
    }

    if had_existing && backup_dir.exists() {
        let _ = std::fs::remove_dir_all(&backup_dir);
    }

    Ok(json!({
        "restored": true,
        "devices": parsed.devices.len(),
        "messages": parsed.messages.len(),
        "uploadFiles": parsed.upload_files.len()
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::paths::resolve_app_paths;

    fn temp_ctx() -> (PathBuf, AppPaths, LanShareServerRegistry) {
        let root = std::env::temp_dir().join(format!("lan-share-backup-test-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let paths = resolve_app_paths(&root);
        (root, paths, LanShareServerRegistry::new())
    }

    #[tokio::test]
    async fn round_trip_skips_part_files_and_validates_checksum() {
        let (src_root, src_paths, src_reg) = temp_ctx();
        let (dst_root, dst_paths, dst_reg) = temp_ctx();

        // 空数据导出与恢复
        let empty_data = export_data(&src_reg, &src_paths, &json!({ "formatVersion": 1 }))
            .await
            .unwrap();
        let empty_entry = json!({
            "pluginId": "lan-share",
            "formatVersion": 1,
            "manifest": manifest(),
            "data": empty_data
        });
        assert_eq!(
            validate_backup(&dst_reg, &dst_paths, &empty_entry).await["conflict"],
            false
        );

        // 准备持久数据 + 临时 .part 文件
        let uploads = Path::new(&src_paths.lan_share_dir).join("uploads");
        std::fs::create_dir_all(&uploads).unwrap();
        std::fs::write(&src_paths.lan_share_files.config, r#"{"deviceName":"Desk"}"#).unwrap();
        std::fs::write(&src_paths.lan_share_files.messages, r#"[{"id":"m1","text":"hi"}]"#)
            .unwrap();
        std::fs::write(uploads.join("doc.txt"), b"hello-lan-share").unwrap();
        std::fs::write(uploads.join("unfinished.part"), b"partial").unwrap();

        let data = export_data(&src_reg, &src_paths, &json!({ "formatVersion": 1 }))
            .await
            .unwrap();
        let entry = json!({
            "pluginId": "lan-share",
            "formatVersion": 1,
            "manifest": manifest(),
            "data": data
        });

        let v1 = validate_backup(&dst_reg, &dst_paths, &entry).await;
        assert_eq!(v1["compatible"], true);
        assert_eq!(v1["conflict"], false);

        restore_backup(&dst_reg, &dst_paths, &entry).await.unwrap();
        let dst_uploads = Path::new(&dst_paths.lan_share_dir).join("uploads");
        assert_eq!(
            std::fs::read(dst_uploads.join("doc.txt")).unwrap(),
            b"hello-lan-share"
        );
        assert!(!dst_uploads.join("unfinished.part").exists());

        // 已有数据时提示冲突
        assert_eq!(
            validate_backup(&dst_reg, &dst_paths, &entry).await["conflict"],
            true
        );

        // 校验和不匹配时拒绝恢复并保留原数据
        let mut corrupted = entry.clone();
        corrupted["data"]["uploadFiles"][0]["sha256"] = json!("0000");
        assert_eq!(
            validate_backup(&dst_reg, &dst_paths, &corrupted).await["compatible"],
            false
        );
        assert!(restore_backup(&dst_reg, &dst_paths, &corrupted).await.is_err());
        assert_eq!(
            std::fs::read(dst_uploads.join("doc.txt")).unwrap(),
            b"hello-lan-share"
        );

        let _ = std::fs::remove_dir_all(&src_root);
        let _ = std::fs::remove_dir_all(&dst_root);
    }
}
