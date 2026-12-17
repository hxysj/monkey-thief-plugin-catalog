use crate::ManagerError;
use base64::Engine;
use serde::Deserialize;
use serde_json::{json, Value};
use std::path::{Component, Path, PathBuf};

pub struct AppPaths {
    pets_dir: String,
    disabled_pets_dir: String,
}
fn path_text(path: impl AsRef<Path>) -> String {
    path.as_ref().to_string_lossy().into_owned()
}
pub fn resolve_app_paths(root: &Path) -> AppPaths {
    AppPaths {
        pets_dir: path_text(root.join("workspace/pets")),
        disabled_pets_dir: path_text(root.join("workspace/pets-disabled")),
    }
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RenameCodexPetPayload {
    id: String,
    display_name: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ToggleCodexPetPayload {
    id: String,
    enabled: bool,
}

#[derive(Deserialize)]
struct CodexPetIdPayload {
    id: String,
}

pub async fn list_codex_pets(paths: &AppPaths, cli_targets: &Value) -> Result<Value, ManagerError> {
    let codex_pets_dir = codex_pets_dir(cli_targets)?;

    tokio::fs::create_dir_all(&codex_pets_dir).await?;
    tokio::fs::create_dir_all(&paths.disabled_pets_dir).await?;
    migrate_legacy_codex_pets(paths, &codex_pets_dir).await?;

    let mut pets = read_pets(&codex_pets_dir, true).await?;
    let disabled_pets = read_pets(Path::new(&paths.disabled_pets_dir), false).await?;
    if disabled_pets.iter().any(|disabled_pet| {
        pets.iter()
            .any(|pet| pet_string(pet, "id") == pet_string(disabled_pet, "id"))
    }) {
        return Err(ManagerError::System(
            "Codex 目录与已禁用目录存在同名宠物".to_string(),
        ));
    }
    pets.extend(disabled_pets);
    pets.sort_by(|left, right| {
        pet_string(left, "displayName").cmp(&pet_string(right, "displayName"))
    });

    Ok(json!({
      "codexPetsPath": path_text(&codex_pets_dir),
      "disabledPetsPath": paths.disabled_pets_dir,
      "pets": pets
    }))
}

pub async fn rename_codex_pet(
    paths: &AppPaths,
    cli_targets: &Value,
    payload: Value,
) -> Result<Value, ManagerError> {
    let payload: RenameCodexPetPayload = serde_json::from_value(payload)?;
    let id = valid_pet_id(&payload.id)?;
    let display_name = payload.display_name.trim();

    if display_name.is_empty() {
        return Err(ManagerError::System("宠物名称不能为空".to_string()));
    }

    let codex_pets_dir = codex_pets_dir(cli_targets)?;
    let pet_dir = codex_pet_dir(&codex_pets_dir, Path::new(&paths.disabled_pets_dir), id)?;
    let pet_json_path = pet_dir.join("pet.json");
    let content = tokio::fs::read_to_string(&pet_json_path).await?;
    let mut pet_json: Value = serde_json::from_str(&content)?;
    let Some(pet) = pet_json.as_object_mut() else {
        return Err(ManagerError::System(format!(
            "宠物配置不是 JSON 对象：{}",
            path_text(&pet_json_path)
        )));
    };

    pet.insert("displayName".to_string(), json!(display_name));
    tokio::fs::write(
        &pet_json_path,
        format!("{}\n", serde_json::to_string_pretty(&pet_json)?),
    )
    .await?;

    Ok(json!({ "id": id, "displayName": display_name }))
}

pub async fn toggle_codex_pet(
    paths: &AppPaths,
    cli_targets: &Value,
    payload: Value,
) -> Result<Value, ManagerError> {
    let payload: ToggleCodexPetPayload = serde_json::from_value(payload)?;
    let id = valid_pet_id(&payload.id)?;
    let codex_pets_dir = codex_pets_dir(cli_targets)?;

    let active_path = codex_pets_dir.join(id);
    let disabled_path = Path::new(&paths.disabled_pets_dir).join(id);

    if payload.enabled {
        if active_path.exists() {
            return Ok(json!({ "id": id, "enabled": true }));
        }
        if !disabled_path.exists() {
            return Err(ManagerError::System(format!("未找到宠物：{}", id)));
        }

        move_pet_dir(&disabled_path, &active_path).await?;
    } else {
        if disabled_path.exists() {
            return Ok(json!({ "id": id, "enabled": false }));
        }
        if !active_path.exists() {
            return Err(ManagerError::System(format!("未找到宠物：{}", id)));
        }

        move_pet_dir(&active_path, &disabled_path).await?;
    }

    Ok(json!({ "id": id, "enabled": payload.enabled }))
}

pub async fn delete_codex_pet(
    paths: &AppPaths,
    cli_targets: &Value,
    payload: Value,
) -> Result<Value, ManagerError> {
    let payload: CodexPetIdPayload = serde_json::from_value(payload)?;
    let id = valid_pet_id(&payload.id)?;
    let codex_pets_dir = codex_pets_dir(cli_targets)?;

    let active_path = codex_pets_dir.join(id);
    let disabled_path = Path::new(&paths.disabled_pets_dir).join(id);

    if active_path.exists() {
        tokio::fs::remove_dir_all(&active_path).await?;
    } else if disabled_path.exists() {
        tokio::fs::remove_dir_all(&disabled_path).await?;
    } else {
        return Err(ManagerError::System(format!("未找到宠物：{}", id)));
    }

    Ok(json!({ "id": id }))
}

fn codex_pets_dir(cli_targets: &Value) -> Result<PathBuf, ManagerError> {
    let Some(codex_target) = cli_targets.as_array().and_then(|targets| {
        targets.iter().find(|target| {
            target.get("id").and_then(Value::as_str) == Some("codex")
                && target.get("installed").and_then(Value::as_bool) == Some(true)
        })
    }) else {
        return Err(ManagerError::System("未检测到已安装的 Codex".to_string()));
    };
    let config_path = pet_string(codex_target, "configPath");

    if config_path.is_empty() {
        return Err(ManagerError::System("Codex 配置目录不存在".to_string()));
    }

    Ok(Path::new(&config_path).join("pets"))
}

// 将旧版本遗留在应用目录中的启用宠物还原到 Codex 目录，后续不再创建链接。
async fn migrate_legacy_codex_pets(
    paths: &AppPaths,
    codex_pets_dir: &Path,
) -> Result<(), ManagerError> {
    let legacy_pets_dir = Path::new(&paths.pets_dir);
    let Ok(mut entries) = tokio::fs::read_dir(legacy_pets_dir).await else {
        return Ok(());
    };

    while let Some(entry) = entries.next_entry().await? {
        let source_path = entry.path();
        let id = entry.file_name().to_string_lossy().to_string();

        if valid_pet_id(&id).is_err() || !is_codex_pet_directory(&source_path).await {
            continue;
        }

        let target_path = codex_pets_dir.join(&id);
        if target_path.exists() {
            let stat = tokio::fs::symlink_metadata(&target_path).await?;
            if !stat.file_type().is_symlink() || !linked_to(&target_path, &source_path).await {
                return Err(ManagerError::System(format!(
                    "Codex 宠物目录与旧版受管宠物冲突：{}",
                    path_text(&target_path)
                )));
            }

            remove_legacy_pet_link(&target_path).await?;
        }

        move_pet_dir(&source_path, &target_path).await?;
    }

    Ok(())
}

async fn read_pets(pets_dir: &Path, enabled: bool) -> Result<Vec<Value>, ManagerError> {
    let mut entries = tokio::fs::read_dir(pets_dir).await?;
    let mut pets = Vec::new();

    while let Some(entry) = entries.next_entry().await? {
        let pet_dir = entry.path();
        let id = entry.file_name().to_string_lossy().to_string();

        if valid_pet_id(&id).is_err() || !is_codex_pet_directory(&pet_dir).await {
            continue;
        }

        let pet_json_path = pet_dir.join("pet.json");
        let pet_json = tokio::fs::read_to_string(&pet_json_path)
            .await
            .ok()
            .and_then(|content| serde_json::from_str::<Value>(&content).ok())
            .unwrap_or_else(|| json!({}));
        let spritesheet = tokio::fs::read(pet_dir.join("spritesheet.webp")).await?;
        let display_name = pet_string(&pet_json, "displayName");

        pets.push(json!({
          "id": id,
          "displayName": if display_name.is_empty() { pet_string(&pet_json, "id") } else { display_name },
          "description": pet_string(&pet_json, "description"),
          "enabled": enabled,
          "shape": "8 x 9 动画精灵",
          "spritesheetData": format!("data:image/webp;base64,{}", base64::engine::general_purpose::STANDARD.encode(spritesheet))
        }));
    }

    Ok(pets)
}

pub(crate) async fn is_codex_pet_directory(path: &Path) -> bool {
    tokio::fs::metadata(path)
        .await
        .map(|stat| stat.is_dir())
        .unwrap_or(false)
        && tokio::fs::metadata(path.join("pet.json"))
            .await
            .map(|stat| stat.is_file())
            .unwrap_or(false)
        && tokio::fs::metadata(path.join("spritesheet.webp"))
            .await
            .map(|stat| stat.is_file())
            .unwrap_or(false)
}

fn codex_pet_dir(
    codex_pets_dir: &Path,
    disabled_pets_dir: &Path,
    id: &str,
) -> Result<PathBuf, ManagerError> {
    let active_path = codex_pets_dir.join(id);

    if active_path.exists() {
        return Ok(active_path);
    }

    let disabled_path = disabled_pets_dir.join(id);
    if disabled_path.exists() {
        return Ok(disabled_path);
    }

    Err(ManagerError::System(format!("未找到宠物：{}", id)))
}

fn valid_pet_id(id: &str) -> Result<&str, ManagerError> {
    let id = id.trim();
    let path = Path::new(id);

    if id.is_empty()
        || path.components().count() != 1
        || !matches!(path.components().next(), Some(Component::Normal(_)))
    {
        return Err(ManagerError::System("宠物标识不合法".to_string()));
    }

    Ok(id)
}

fn pet_string(value: &Value, key: &str) -> String {
    value
        .get(key)
        .and_then(Value::as_str)
        .unwrap_or_default()
        .trim()
        .to_string()
}

async fn linked_to(target_path: &Path, source_path: &Path) -> bool {
    matches!(
        (
            tokio::fs::canonicalize(target_path).await,
            tokio::fs::canonicalize(source_path).await
        ),
        (Ok(target), Ok(source)) if target == source
    )
}

async fn remove_legacy_pet_link(target_path: &Path) -> Result<(), ManagerError> {
    let Ok(stat) = tokio::fs::symlink_metadata(target_path).await else {
        return Ok(());
    };

    if !stat.file_type().is_symlink() {
        return Err(ManagerError::System(format!(
            "Codex 宠物目录不是旧版链接：{}",
            path_text(target_path)
        )));
    }

    match tokio::fs::remove_dir(target_path).await {
        Ok(_) => Ok(()),
        Err(_) => {
            tokio::fs::remove_file(target_path).await?;
            Ok(())
        }
    }
}

async fn move_pet_dir(source_path: &Path, target_path: &Path) -> Result<(), ManagerError> {
    if let Some(parent) = target_path.parent() {
        tokio::fs::create_dir_all(parent).await?;
    }

    match tokio::fs::rename(source_path, target_path).await {
        Ok(_) => Ok(()),
        Err(_) => {
            copy_pet_dir(source_path, target_path).await?;
            tokio::fs::remove_dir_all(source_path).await?;
            Ok(())
        }
    }
}

async fn copy_pet_dir(source_path: &Path, target_path: &Path) -> Result<(), ManagerError> {
    tokio::fs::create_dir_all(target_path).await?;
    let mut entries = tokio::fs::read_dir(source_path).await?;

    while let Some(entry) = entries.next_entry().await? {
        let source_child = entry.path();
        let target_child = target_path.join(entry.file_name());
        let stat = tokio::fs::symlink_metadata(&source_child).await?;

        if stat.file_type().is_symlink() {
            return Err(ManagerError::System(format!(
                "宠物目录包含链接，已拒绝迁移：{}",
                path_text(&source_child)
            )));
        }

        if stat.is_dir() {
            Box::pin(copy_pet_dir(&source_child, &target_child)).await?;
        } else if stat.is_file() {
            tokio::fs::copy(&source_child, &target_child).await?;
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn manages_codex_pet_lifecycle() {
        tokio::runtime::Runtime::new().unwrap().block_on(async {
            let root = std::env::temp_dir().join(format!(
                "ai-manager-codex-pets-{}-{}",
                std::process::id(),
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap()
                    .as_nanos()
            ));
            let paths = resolve_app_paths(&root);
            let config_path = root.join("codex");
            let runtime_pet = config_path.join("pets").join("demo");
            tokio::fs::create_dir_all(&runtime_pet).await.unwrap();
            tokio::fs::write(
                runtime_pet.join("pet.json"),
                r#"{"id":"demo","displayName":"演示宠物","description":"用于测试"}"#,
            )
            .await
            .unwrap();
            tokio::fs::write(runtime_pet.join("spritesheet.webp"), [0_u8, 1, 2])
                .await
                .unwrap();
            let cli_targets = json!([{
              "id": "codex",
              "installed": true,
              "configPath": path_text(&config_path)
            }]);

            let result = list_codex_pets(&paths, &cli_targets).await.unwrap();
            assert_eq!(result["pets"].as_array().unwrap().len(), 1);
            assert!(runtime_pet.exists());
            assert!(!tokio::fs::symlink_metadata(&runtime_pet)
                .await
                .unwrap()
                .file_type()
                .is_symlink());

            rename_codex_pet(
                &paths,
                &cli_targets,
                json!({ "id": "demo", "displayName": "新的名称" }),
            )
            .await
            .unwrap();
            let content = tokio::fs::read_to_string(runtime_pet.join("pet.json"))
                .await
                .unwrap();
            assert_eq!(
                serde_json::from_str::<Value>(&content).unwrap()["displayName"],
                "新的名称"
            );

            toggle_codex_pet(
                &paths,
                &cli_targets,
                json!({ "id": "demo", "enabled": false }),
            )
            .await
            .unwrap();
            assert!(Path::new(&paths.disabled_pets_dir).join("demo").exists());
            assert!(!config_path.join("pets").join("demo").exists());

            toggle_codex_pet(
                &paths,
                &cli_targets,
                json!({ "id": "demo", "enabled": true }),
            )
            .await
            .unwrap();
            assert!(runtime_pet.exists());
            assert!(!tokio::fs::symlink_metadata(&runtime_pet)
                .await
                .unwrap()
                .file_type()
                .is_symlink());

            delete_codex_pet(&paths, &cli_targets, json!({ "id": "demo" }))
                .await
                .unwrap();
            assert!(!runtime_pet.exists());

            let _ = tokio::fs::remove_dir_all(&root).await;
        });
    }
}
