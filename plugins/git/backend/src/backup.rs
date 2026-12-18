use crate::core::{error::ManagerError, paths::AppPaths};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::collections::HashSet;
use std::path::{Component, Path, PathBuf};
use uuid::Uuid;

pub const PLUGIN_ID: &str = "git";
pub const FORMAT_VERSION: u64 = 1;
const MAX_BACKUP_BYTES: usize = 200 * 1024 * 1024;

pub fn manifest() -> Value {
    json!({
        "supported": true,
        "formatVersion": FORMAT_VERSION,
        "title": "Git 管理数据"
    })
}

fn git_tool_dir(paths: &AppPaths) -> PathBuf {
    PathBuf::from(&paths.workspace_root).join("git-tool")
}

fn is_safe_single_segment(name: &str) -> bool {
    !name.is_empty()
        && name != "."
        && name != ".."
        && !name.contains(['/', '\\', ':', '\0'])
}

fn is_safe_rel_path(rel: &str) -> bool {
    if rel.is_empty() || rel.contains('\0') {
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

fn read_json_array(path: &Path) -> Result<Vec<Value>, ManagerError> {
    if !path.is_file() {
        return Ok(Vec::new());
    }
    let text = std::fs::read_to_string(path)?;
    let value: Value = serde_json::from_str(&text)?;
    Ok(value.as_array().cloned().unwrap_or_default())
}

fn collect_archive_git_files(
    root: &Path,
    current: &Path,
    out: &mut Vec<Value>,
    total_bytes: &mut usize,
) -> Result<(), ManagerError> {
    if !current.is_dir() {
        return Ok(());
    }
    let mut entries = std::fs::read_dir(current)?
        .collect::<Result<Vec<_>, _>>()?;
    entries.sort_by_key(|entry| entry.file_name());
    for entry in entries {
        let path = entry.path();
        let file_type = entry.file_type()?;
        if file_type.is_symlink() {
            continue;
        }
        if file_type.is_dir() {
            collect_archive_git_files(root, &path, out, total_bytes)?;
        } else if file_type.is_file() {
            let rel = path
                .strip_prefix(root)
                .map_err(|err| ManagerError::System(format!("计算归档路径失败：{err}")))?;
            let rel_str = rel
                .components()
                .map(|c| c.as_os_str().to_string_lossy().into_owned())
                .collect::<Vec<_>>()
                .join("/");
            let bytes = std::fs::read(&path)?;
            *total_bytes = total_bytes.saturating_add(bytes.len());
            if *total_bytes > MAX_BACKUP_BYTES {
                return Err(ManagerError::System("Git 归档备份数据超过体积限制".into()));
            }
            out.push(json!({
                "path": rel_str,
                "size": bytes.len(),
                "contentBase64": STANDARD.encode(&bytes)
            }));
        }
    }
    Ok(())
}

pub fn export_data(paths: &AppPaths, payload: &Value) -> Result<Value, ManagerError> {
    if let Some(version) = payload.get("formatVersion").and_then(Value::as_u64) {
        if version != FORMAT_VERSION {
            return Err(ManagerError::System(format!(
                "不支持的备份格式版本：{version}"
            )));
        }
    }
    let root = git_tool_dir(paths);
    let projects = read_json_array(&root.join("projects.json"))?;
    let projects_dir = root.join("projects");
    let mut repo_archives = Vec::new();
    let mut total_bytes = 0usize;

    if projects_dir.is_dir() {
        let mut dirs = std::fs::read_dir(&projects_dir)?
            .collect::<Result<Vec<_>, _>>()?;
        dirs.sort_by_key(|entry| entry.file_name());
        for entry in dirs {
            if !entry.file_type()?.is_dir() {
                continue;
            }
            let repo_id = entry.file_name().to_string_lossy().into_owned();
            if !is_safe_single_segment(&repo_id) {
                continue;
            }
            let project_dir = entry.path();
            // 仅导出插件自身管理的归档索引与裸归档仓库，跳过可再生的 commit-check-cache.json。
            let archives = read_json_array(&project_dir.join("archives.json"))?;
            let stash_archives = read_json_array(&project_dir.join("stash-archives.json"))?;
            let archive_git_dir = project_dir.join("archive.git");
            let mut archive_git_files = Vec::new();
            collect_archive_git_files(
                &archive_git_dir,
                &archive_git_dir,
                &mut archive_git_files,
                &mut total_bytes,
            )?;
            if archives.is_empty() && stash_archives.is_empty() && archive_git_files.is_empty() {
                continue;
            }
            repo_archives.push(json!({
                "repoId": repo_id,
                "archives": archives,
                "stashArchives": stash_archives,
                "archiveGitFiles": archive_git_files
            }));
        }
    }

    Ok(json!({
        "projects": projects,
        "repoArchives": repo_archives
    }))
}

struct ParsedFile {
    rel_path: String,
    bytes: Vec<u8>,
}

struct ParsedRepoArchive {
    repo_id: String,
    archives: Vec<Value>,
    stash_archives: Vec<Value>,
    files: Vec<ParsedFile>,
}

struct ParsedBackup {
    projects: Vec<Value>,
    repos: Vec<ParsedRepoArchive>,
}

fn parse_and_check_backup(entry: &Value) -> Result<ParsedBackup, String> {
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
    let projects = data
        .get("projects")
        .and_then(Value::as_array)
        .ok_or_else(|| "备份数据损坏：projects 必须为数组".to_string())?
        .clone();
    let repo_archives = data
        .get("repoArchives")
        .and_then(Value::as_array)
        .ok_or_else(|| "备份数据损坏：repoArchives 必须为数组".to_string())?;

    let mut seen_repos = HashSet::new();
    let mut parsed_repos = Vec::with_capacity(repo_archives.len());
    let mut total_bytes = 0usize;

    for item in repo_archives {
        let obj = item
            .as_object()
            .ok_or_else(|| "备份数据损坏：repoArchives 条目必须为对象".to_string())?;
        let repo_id = obj
            .get("repoId")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_string();
        if !is_safe_single_segment(&repo_id) {
            return Err(format!("备份数据损坏：非法仓库标识 {repo_id:?}"));
        }
        if !seen_repos.insert(repo_id.clone()) {
            return Err(format!("备份数据损坏：重复的仓库归档 {repo_id}"));
        }
        let archives = obj
            .get("archives")
            .and_then(Value::as_array)
            .ok_or_else(|| format!("备份数据损坏：{repo_id} 的 archives 必须为数组"))?
            .clone();
        let stash_archives = obj
            .get("stashArchives")
            .and_then(Value::as_array)
            .ok_or_else(|| format!("备份数据损坏：{repo_id} 的 stashArchives 必须为数组"))?
            .clone();
        let raw_files = obj
            .get("archiveGitFiles")
            .and_then(Value::as_array)
            .ok_or_else(|| format!("备份数据损坏：{repo_id} 的 archiveGitFiles 必须为数组"))?;

        let mut seen_paths = HashSet::new();
        let mut parsed_files = Vec::with_capacity(raw_files.len());
        let mut has_head = false;

        for file in raw_files {
            let fobj = file
                .as_object()
                .ok_or_else(|| format!("备份数据损坏：{repo_id} 包含无效归档文件条目"))?;
            let rel_path = fobj
                .get("path")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            if !is_safe_rel_path(&rel_path) {
                return Err(format!("备份数据损坏：非法归档文件路径 {rel_path:?}"));
            }
            if !seen_paths.insert(rel_path.clone()) {
                return Err(format!("备份数据损坏：重复的归档文件路径 {rel_path}"));
            }
            if rel_path == "HEAD" {
                has_head = true;
            }
            let encoded = fobj
                .get("contentBase64")
                .and_then(Value::as_str)
                .ok_or_else(|| format!("备份数据损坏：缺少文件内容 {rel_path}"))?;
            let bytes = STANDARD
                .decode(encoded)
                .map_err(|_| format!("备份数据损坏：归档文件 Base64 解码失败 {rel_path}"))?;
            if let Some(expected_size) = fobj.get("size").and_then(Value::as_u64) {
                if bytes.len() as u64 != expected_size {
                    return Err(format!("备份数据损坏：归档文件大小校验失败 {rel_path}"));
                }
            }
            total_bytes = total_bytes.saturating_add(bytes.len());
            if total_bytes > MAX_BACKUP_BYTES {
                return Err("备份数据超过体积限制".into());
            }
            parsed_files.push(ParsedFile { rel_path, bytes });
        }

        if (!archives.is_empty() || !stash_archives.is_empty()) && !has_head {
            return Err(format!(
                "备份数据不完整：仓库 {repo_id} 存在归档索引但缺少 archive.git/HEAD"
            ));
        }

        parsed_repos.push(ParsedRepoArchive {
            repo_id,
            archives,
            stash_archives,
            files: parsed_files,
        });
    }

    Ok(ParsedBackup {
        projects,
        repos: parsed_repos,
    })
}

fn summarize_local(paths: &AppPaths) -> (usize, usize, usize) {
    let root = git_tool_dir(paths);
    let projects = read_json_array(&root.join("projects.json")).unwrap_or_default().len();
    let mut archives = 0usize;
    let mut stash_archives = 0usize;
    if let Ok(entries) = std::fs::read_dir(root.join("projects")) {
        for entry in entries.flatten() {
            if entry.path().is_dir() {
                archives += read_json_array(&entry.path().join("archives.json"))
                    .unwrap_or_default()
                    .len();
                stash_archives += read_json_array(&entry.path().join("stash-archives.json"))
                    .unwrap_or_default()
                    .len();
            }
        }
    }
    (projects, archives, stash_archives)
}

pub fn validate_backup(paths: &AppPaths, entry: &Value) -> Value {
    let (local_projects, local_archives, local_stashes) = summarize_local(paths);
    let current_summary = format!(
        "当前本机：{local_projects} 个项目配置，{local_archives} 条分支归档，{local_stashes} 条贮藏归档。"
    );

    let parsed = match parse_and_check_backup(entry) {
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

    let backup_projects = parsed.projects.len();
    let backup_archives: usize = parsed.repos.iter().map(|r| r.archives.len()).sum();
    let backup_stashes: usize = parsed.repos.iter().map(|r| r.stash_archives.len()).sum();
    let backup_files: usize = parsed.repos.iter().map(|r| r.files.len()).sum();
    let backup_summary = format!(
        "备份包含：{backup_projects} 个项目配置，{backup_archives} 条分支归档，{backup_stashes} 条贮藏归档，{backup_files} 个归档仓库文件。"
    );
    let has_local = local_projects > 0 || local_archives > 0 || local_stashes > 0;

    json!({
        "available": true,
        "compatible": true,
        "conflict": has_local,
        "message": if has_local { "恢复将替换当前 Git 归档与项目元数据，请确认。" } else { "" },
        "currentSummary": current_summary,
        "backupSummary": backup_summary
    })
}

pub fn restore_backup(paths: &AppPaths, entry: &Value) -> Result<Value, ManagerError> {
    let parsed = parse_and_check_backup(entry).map_err(ManagerError::System)?;
    let workspace = PathBuf::from(&paths.workspace_root);
    std::fs::create_dir_all(&workspace)?;

    let target_dir = git_tool_dir(paths);
    let staging_dir = workspace.join(format!("git-tool.restore-{}", Uuid::new_v4()));
    let backup_dir = workspace.join(format!("git-tool.bak-{}", Uuid::new_v4()));

    let stage_result = (|| -> Result<(), ManagerError> {
        std::fs::create_dir_all(&staging_dir)?;
        let projects_json = serde_json::to_string_pretty(&parsed.projects)?;
        std::fs::write(staging_dir.join("projects.json"), format!("{projects_json}\n"))?;

        if !parsed.repos.is_empty() {
            let projects_root = staging_dir.join("projects");
            std::fs::create_dir_all(&projects_root)?;
            for repo in &parsed.repos {
                let repo_dir = projects_root.join(&repo.repo_id);
                std::fs::create_dir_all(&repo_dir)?;
                std::fs::write(
                    repo_dir.join("archives.json"),
                    format!("{}\n", serde_json::to_string_pretty(&repo.archives)?),
                )?;
                std::fs::write(
                    repo_dir.join("stash-archives.json"),
                    format!("{}\n", serde_json::to_string_pretty(&repo.stash_archives)?),
                )?;
                if !repo.files.is_empty() {
                    let archive_git_root = repo_dir.join("archive.git");
                    for file in &repo.files {
                        let dest = archive_git_root.join(&file.rel_path);
                        if let Some(parent) = dest.parent() {
                            std::fs::create_dir_all(parent)?;
                        }
                        std::fs::write(&dest, &file.bytes)?;
                    }
                }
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
        "projects": parsed.projects.len(),
        "repos": parsed.repos.len()
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::paths::resolve_app_paths;

    fn temp_paths() -> (PathBuf, AppPaths) {
        let root = std::env::temp_dir().join(format!("git-backup-test-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let paths = resolve_app_paths(&root);
        (root, paths)
    }

    #[test]
    fn empty_export_validate_and_restore() {
        let (root, paths) = temp_paths();
        let m = manifest();
        assert_eq!(m["supported"], true);
        assert_eq!(m["formatVersion"], 1);

        let exported = export_data(&paths, &json!({ "formatVersion": 1 })).unwrap();
        let entry = json!({
            "pluginId": "git",
            "pluginVersion": "0.1.1",
            "formatVersion": 1,
            "manifest": m,
            "data": exported
        });
        let validation = validate_backup(&paths, &entry);
        assert_eq!(validation["compatible"], true);
        assert_eq!(validation["conflict"], false);

        let restored = restore_backup(&paths, &entry).unwrap();
        assert_eq!(restored["restored"], true);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn round_trip_export_conflict_and_restore_excludes_cache() {
        let (src_root, src_paths) = temp_paths();
        let (dst_root, dst_paths) = temp_paths();

        let repo_dir = git_tool_dir(&src_paths).join("projects").join("repo-1");
        std::fs::create_dir_all(repo_dir.join("archive.git").join("refs/heads")).unwrap();
        std::fs::write(
            git_tool_dir(&src_paths).join("projects.json"),
            r#"[{"repoId":"repo-1","checkBranch":"main"}]"#,
        )
        .unwrap();
        std::fs::write(repo_dir.join("archives.json"), r#"[{"id":"a1","branch":"feat"}]"#).unwrap();
        std::fs::write(repo_dir.join("stash-archives.json"), r#"[]"#).unwrap();
        std::fs::write(repo_dir.join("commit-check-cache.json"), r#"{"cached":true}"#).unwrap();
        std::fs::write(repo_dir.join("archive.git").join("HEAD"), b"ref: refs/heads/main\n")
            .unwrap();

        let exported = export_data(&src_paths, &json!({ "formatVersion": 1 })).unwrap();
        let entry = json!({
            "pluginId": "git",
            "pluginVersion": "0.1.1",
            "formatVersion": 1,
            "manifest": manifest(),
            "data": exported
        });

        let v_empty = validate_backup(&dst_paths, &entry);
        assert_eq!(v_empty["compatible"], true);
        assert_eq!(v_empty["conflict"], false);

        restore_backup(&dst_paths, &entry).unwrap();
        let restored_repo = git_tool_dir(&dst_paths).join("projects").join("repo-1");
        assert!(restored_repo.join("archive.git/HEAD").is_file());
        assert!(!restored_repo.join("commit-check-cache.json").exists());

        // 已有数据时应检测出冲突
        let v_conflict = validate_backup(&dst_paths, &entry);
        assert_eq!(v_conflict["compatible"], true);
        assert_eq!(v_conflict["conflict"], true);

        let _ = std::fs::remove_dir_all(&src_root);
        let _ = std::fs::remove_dir_all(&dst_root);
    }

    #[test]
    fn rejects_incompatible_version_and_corrupted_data_preserving_original() {
        let (root, paths) = temp_paths();
        std::fs::create_dir_all(git_tool_dir(&paths)).unwrap();
        std::fs::write(
            git_tool_dir(&paths).join("projects.json"),
            r#"[{"repoId":"keep-me"}]"#,
        )
        .unwrap();

        let bad_version = json!({
            "pluginId": "git",
            "formatVersion": 99,
            "data": { "projects": [], "repoArchives": [] }
        });
        assert_eq!(validate_backup(&paths, &bad_version)["compatible"], false);
        assert!(restore_backup(&paths, &bad_version).is_err());

        let missing_head = json!({
            "pluginId": "git",
            "formatVersion": 1,
            "data": {
                "projects": [],
                "repoArchives": [{
                    "repoId": "repo-1",
                    "archives": [{"id": "a1"}],
                    "stashArchives": [],
                    "archiveGitFiles": []
                }]
            }
        });
        assert_eq!(validate_backup(&paths, &missing_head)["compatible"], false);
        assert!(restore_backup(&paths, &missing_head).is_err());

        // 原数据完好保留
        let kept = std::fs::read_to_string(git_tool_dir(&paths).join("projects.json")).unwrap();
        assert!(kept.contains("keep-me"));
        let _ = std::fs::remove_dir_all(&root);
    }
}
