pub mod error {
    #[derive(Debug, thiserror::Error)]
    pub enum ManagerError {
        #[error("{0}")]
        System(String),
        #[error("{0}")]
        Io(#[from] std::io::Error),
        #[error("{0}")]
        Json(#[from] serde_json::Error),
    }
}

pub mod paths {
    use std::path::Path;
    pub struct AppPaths {
        pub workspace_root: String,
    }
    pub fn path_text(path: impl AsRef<Path>) -> String {
        path.as_ref().to_string_lossy().into_owned()
    }
    pub fn resolve_app_paths(root: &Path) -> AppPaths {
        AppPaths {
            workspace_root: path_text(root.join("workspace")),
        }
    }
}
