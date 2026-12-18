use crate::runtime::{Config, ServiceRegistry};
use crate::ServiceError;
use serde_json::{json, Value};
use std::path::PathBuf;
use uuid::Uuid;

pub const PLUGIN_ID: &str = "input-share";
pub const FORMAT_VERSION: u64 = 1;

pub fn manifest() -> Value {
    json!({
        "supported": true,
        "formatVersion": FORMAT_VERSION,
        "title": "键鼠共享配置与配对信息"
    })
}

async fn read_config_from_disk(registry: &ServiceRegistry) -> Result<Option<Config>, ServiceError> {
    let path = registry.config_file();
    if !path.is_file() {
        return Ok(None);
    }
    let bytes = tokio::fs::read(&path)
        .await
        .map_err(|err| format!("读取键鼠共享配置失败：{err}"))?;
    let config: Config = serde_json::from_slice(&bytes)
        .map_err(|err| format!("解析键鼠共享配置失败：{err}"))?;
    Ok(Some(config))
}

pub async fn export_data(
    registry: &ServiceRegistry,
    payload: &Value,
) -> Result<Value, ServiceError> {
    if let Some(version) = payload.get("formatVersion").and_then(Value::as_u64) {
        if version != FORMAT_VERSION {
            return Err(format!("不支持的备份格式版本：{version}"));
        }
    }
    let _storage = registry.storage.lock().await;
    let config = read_config_from_disk(registry).await?;
    Ok(json!({
        "config": config
    }))
}

fn parse_backup_entry(entry: &Value) -> Result<Option<Config>, String> {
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
    let raw = data
        .get("config")
        .ok_or_else(|| "备份数据损坏：缺少 config 字段".to_string())?;
    if raw.is_null() {
        return Ok(None);
    }
    let config: Config = serde_json::from_value(raw.clone())
        .map_err(|err| format!("备份数据损坏：配置结构无效（{err}）"))?;
    for trusted in &config.peers {
        if trusted.peer.id.trim().is_empty() {
            return Err("备份数据损坏：配对设备缺少 id".into());
        }
    }
    Ok(Some(config))
}

pub async fn validate_backup(registry: &ServiceRegistry, entry: &Value) -> Value {
    let local = {
        let _storage = registry.storage.lock().await;
        read_config_from_disk(registry).await
    };
    let (current_summary, has_local) = match local {
        Ok(Some(cfg)) => (
            format!(
                "当前本机：设备名「{}」，{} 台已配对设备。",
                if cfg.name.is_empty() { "未命名" } else { &cfg.name },
                cfg.peers.len()
            ),
            !cfg.name.is_empty() || !cfg.peers.is_empty() || cfg.input_layout.is_some(),
        ),
        Ok(None) => ("当前本机暂无键鼠共享配置。".to_string(), false),
        Err(err) => (format!("读取本机配置失败：{err}"), true),
    };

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

    let backup_summary = match &parsed {
        Some(cfg) => format!(
            "备份包含：设备名「{}」，{} 台已配对设备。",
            if cfg.name.is_empty() { "未命名" } else { &cfg.name },
            cfg.peers.len()
        ),
        None => "备份为空配置（无已保存的键鼠共享配置）。".to_string(),
    };

    json!({
        "available": true,
        "compatible": true,
        "conflict": has_local,
        "message": if has_local { "恢复将替换当前键鼠共享配置与配对信息，请确认。" } else { "" },
        "currentSummary": current_summary,
        "backupSummary": backup_summary
    })
}

pub async fn restore_backup(
    registry: &ServiceRegistry,
    entry: &Value,
) -> Result<Value, ServiceError> {
    let parsed = parse_backup_entry(entry)?;
    let _storage = registry.storage.lock().await;
    let target = registry.config_file();
    let parent = target
        .parent()
        .map(PathBuf::from)
        .unwrap_or_else(|| registry.data_dir.clone());
    tokio::fs::create_dir_all(&parent)
        .await
        .map_err(|err| err.to_string())?;

    let backup_path = parent.join(format!("config.json.bak-{}", Uuid::new_v4()));
    let had_existing = target.is_file();

    match parsed {
        Some(config) => {
            let staging_path = parent.join(format!("config.json.restore-{}", Uuid::new_v4()));
            let text = serde_json::to_string_pretty(&config).map_err(|err| err.to_string())?;
            tokio::fs::write(&staging_path, format!("{text}\n"))
                .await
                .map_err(|err| err.to_string())?;

            if had_existing {
                if let Err(err) = tokio::fs::rename(&target, &backup_path).await {
                    let _ = tokio::fs::remove_file(&staging_path).await;
                    return Err(err.to_string());
                }
            }

            if let Err(err) = tokio::fs::rename(&staging_path, &target).await {
                if had_existing && backup_path.is_file() {
                    let _ = tokio::fs::rename(&backup_path, &target).await;
                }
                let _ = tokio::fs::remove_file(&staging_path).await;
                return Err(err.to_string());
            }

            if had_existing && backup_path.is_file() {
                let _ = tokio::fs::remove_file(&backup_path).await;
            }

            let mut runtime = registry.inner.lock().await;
            runtime.native.config = config.clone();
            Ok(json!({
                "restored": true,
                "peers": config.peers.len()
            }))
        }
        None => {
            if had_existing {
                tokio::fs::remove_file(&target)
                    .await
                    .map_err(|err| err.to_string())?;
            }
            let mut runtime = registry.inner.lock().await;
            runtime.native.config = Config::default();
            Ok(json!({
                "restored": true,
                "peers": 0
            }))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::runtime::{Peer, TrustedPeer};

    fn temp_registry() -> (PathBuf, ServiceRegistry) {
        let dir = std::env::temp_dir().join(format!("input-share-backup-test-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        (dir.clone(), ServiceRegistry::new(dir))
    }

    #[tokio::test]
    async fn round_trip_empty_conflict_and_validation() {
        let (src_dir, src_reg) = temp_registry();
        let (dst_dir, dst_reg) = temp_registry();

        // 空数据导出与恢复
        let empty = export_data(&src_reg, &json!({ "formatVersion": 1 }))
            .await
            .unwrap();
        let empty_entry = json!({
            "pluginId": "input-share",
            "formatVersion": 1,
            "manifest": manifest(),
            "data": empty
        });
        let v_empty = validate_backup(&dst_reg, &empty_entry).await;
        assert_eq!(v_empty["compatible"], true);
        assert_eq!(v_empty["conflict"], false);
        assert_eq!(
            restore_backup(&dst_reg, &empty_entry).await.unwrap()["restored"],
            true
        );

        // 写入配置后导出与恢复
        let sample = Config {
            id: "dev-1".into(),
            name: "Workstation".into(),
            hidden: false,
            peers: vec![TrustedPeer {
                peer: Peer {
                    id: "peer-1".into(),
                    name: "Laptop".into(),
                    ip: "192.168.1.20".into(),
                    port: 17632,
                    last_seen_at: 0,
                    supports_groups: true,
                },
                secret: "sec-123".into(),
                secure: true,
            }],
            ..Config::default()
        };
        std::fs::write(
            src_reg.config_file(),
            serde_json::to_string_pretty(&sample).unwrap(),
        )
        .unwrap();

        let exported = export_data(&src_reg, &json!({ "formatVersion": 1 }))
            .await
            .unwrap();
        let entry = json!({
            "pluginId": "input-share",
            "formatVersion": 1,
            "manifest": manifest(),
            "data": exported
        });
        assert_eq!(validate_backup(&dst_reg, &entry).await["conflict"], false);
        restore_backup(&dst_reg, &entry).await.unwrap();
        assert_eq!(dst_reg.inner.lock().await.native.config.name, "Workstation");
        assert_eq!(validate_backup(&dst_reg, &entry).await["conflict"], true);

        // 版本不兼容与损坏数据不覆盖原配置
        let bad_ver = json!({
            "pluginId": "input-share",
            "formatVersion": 3,
            "data": { "config": null }
        });
        assert_eq!(validate_backup(&dst_reg, &bad_ver).await["compatible"], false);
        assert!(restore_backup(&dst_reg, &bad_ver).await.is_err());

        let bad_peer = json!({
            "pluginId": "input-share",
            "formatVersion": 1,
            "data": { "config": { "id": "x", "name": "Bad", "peers": [{ "peer": { "id": "", "name": "NoId", "ip": "127.0.0.1", "port": 1 }, "secret": "s" }] } }
        });
        assert_eq!(validate_backup(&dst_reg, &bad_peer).await["compatible"], false);
        assert!(restore_backup(&dst_reg, &bad_peer).await.is_err());
        assert_eq!(dst_reg.inner.lock().await.native.config.name, "Workstation");

        let _ = std::fs::remove_dir_all(&src_dir);
        let _ = std::fs::remove_dir_all(&dst_dir);
    }
}
