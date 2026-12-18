mod backup;
mod core;
mod git_tool;

use crate::core::{error::ManagerError, paths::resolve_app_paths};
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, BufReader};

async fn dispatch(mut req: Value) -> Result<Value, ManagerError> {
    let mut payload = req["payload"].take();
    let repositories = payload["repositories"].take();
    let repos = &repositories;
    let method = req["method"].as_str().unwrap_or_default();
    if method == "ping" {
        return Ok(json!({"pong":true}));
    }
    if method == "backup.manifest" {
        return Ok(backup::manifest());
    }
    let root = std::env::var_os("MT_PLUGIN_DATA_DIR")
        .ok_or_else(|| ManagerError::System("缺少插件数据路径".into()))?;
    let paths = resolve_app_paths(std::path::Path::new(&root));
    match method {
        "backup.export" => backup::export_data(&paths, &payload),
        "backup.validate" => Ok(backup::validate_backup(&paths, &payload)),
        "backup.restore" => backup::restore_backup(&paths, &payload),
        "status" => git_tool::get_status(&paths, repos, payload).await,
        "worktree-diff" => git_tool::get_worktree_diff(&paths, repos, payload).await,
        "branch-diff" => git_tool::get_branch_diff(&paths, repos, payload).await,
        "commit-authors" => git_tool::list_commit_authors(&paths, repos, payload).await,
        "revision-preview" => git_tool::preview_revision(&paths, repos, payload).await,
        "branches" => git_tool::scan_branches(&paths, repos, payload).await,
        "commits" => git_tool::list_commits(&paths, repos, payload).await,
        "file-history" => git_tool::list_file_history(&paths, repos, payload).await,
        "worktree-files" => git_tool::list_worktree_files(&paths, repos, payload).await,
        "commit-detail" => git_tool::get_commit_detail(&paths, repos, payload).await,
        "update-check-branch" => git_tool::update_check_branch(&paths, repos, payload).await,
        "clear-check-cache" => git_tool::clear_commit_check_cache(&paths, repos, payload).await,
        "check-commit" => git_tool::check_commit_on_branch_api(&paths, repos, payload).await,
        "archive-branch" => git_tool::archive_branch(&paths, repos, payload).await,
        "archives" => git_tool::list_archives(&paths, repos, payload).await,
        "archive-commits" => git_tool::list_archive_commits(&paths, repos, payload).await,
        "archive-commit-detail" => {
            git_tool::get_archive_commit_detail(&paths, repos, payload).await
        }
        "restore-archive" => git_tool::restore_archive(&paths, repos, payload).await,
        "delete-archive" => git_tool::delete_archive(&paths, repos, payload).await,
        "stashes" => git_tool::list_stashes(&paths, repos, payload).await,
        "stash-archives" => git_tool::list_stash_archives(&paths, repos, payload).await,
        "stash-detail" => git_tool::get_stash_detail(&paths, repos, payload).await,
        "stash-archive-detail" => git_tool::get_stash_archive_detail(&paths, repos, payload).await,
        "archive-stash" => git_tool::archive_stash(&paths, repos, payload).await,
        "restore-stash-archive" => git_tool::restore_stash_archive(&paths, repos, payload).await,
        "delete-stash-archive" => git_tool::delete_stash_archive(&paths, repos, payload).await,
        "operation" => git_tool::execute_operation(&paths, repos, payload).await,

        _ => Err(ManagerError::System(format!("未知 Git 操作 {method}"))),
    }
}

#[tokio::main]
async fn main() {
    // 顺序处理，避免两个写操作同时修改同一工作树或归档。
    let mut lines = BufReader::new(tokio::io::stdin()).lines();
    while let Ok(Some(line)) = lines.next_line().await {
        let Ok(req) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        let Some(id) = req["id"].as_u64() else {
            continue;
        };
        let reply = match dispatch(req).await {
            Ok(result) => json!({"id":id,"ok":true,"result":result}),
            Err(error) => json!({"id":id,"ok":false,"error":error.to_string()}),
        };
        println!("{reply}");
    }
}
