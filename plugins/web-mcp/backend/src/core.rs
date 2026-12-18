pub mod error {
    #[derive(Debug, thiserror::Error)]
    pub enum ManagerError {
        #[error("{0}")]
        System(String),
        #[error("{0}")]
        Path(String),
        #[error("未知通道：{0}")]
        UnknownChannel(String),
        #[error("{0}")]
        Io(#[from] std::io::Error),
        #[error("{0}")]
        Json(#[from] serde_json::Error),
        #[error("{0}")]
        Sqlite(#[from] rusqlite::Error),
    }
}

pub mod paths {
    use std::path::Path;

    #[derive(Clone, Debug)]
    pub struct AppPaths {
        pub workspace_root: String,
        pub storage_dir: String,
    }

    pub fn resolve_app_paths(root: &Path) -> AppPaths {
        let workspace_root = root.join("workspace");
        AppPaths {
            storage_dir: workspace_root.join("storage").to_string_lossy().into_owned(),
            workspace_root: workspace_root.to_string_lossy().into_owned(),
        }
    }
}
