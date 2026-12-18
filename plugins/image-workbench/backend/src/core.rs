pub mod error {
    #[derive(Debug, thiserror::Error)]
    pub enum ManagerError {
        #[error("{0}")]
        System(String),
        #[error("{0}")]
        Io(#[from] std::io::Error),
        #[error("{0}")]
        Json(#[from] serde_json::Error),
        #[error("{0}")]
        Sqlite(#[from] rusqlite::Error),
        #[error("{0}")]
        UnknownChannel(String),
    }
}

pub mod paths {
    use std::path::Path;

    #[derive(Clone)]
    pub struct StorageFiles {
        pub database: String,
    }

    #[derive(Clone)]
    pub struct AppPaths {
        pub workspace_root: String,
        pub storage_dir: String,
        pub storage_files: StorageFiles,
    }

    pub fn resolve_app_paths(root: &Path) -> AppPaths {
        let dir = root.join("image-workbench");
        let storage_dir = dir.join("storage");
        AppPaths {
            workspace_root: dir.to_string_lossy().into_owned(),
            storage_dir: storage_dir.to_string_lossy().into_owned(),
            storage_files: StorageFiles {
                database: storage_dir.join("image-workbench.db").to_string_lossy().into_owned(),
            },
        }
    }
}

pub mod database {
    use super::{error::ManagerError, paths::AppPaths};
    use rusqlite::Connection;
    use std::fs;
    use std::path::Path;

    pub fn open(paths: &AppPaths) -> Result<Connection, ManagerError> {
        let db_path = Path::new(&paths.storage_files.database);
        if let Some(parent) = db_path.parent() {
            fs::create_dir_all(parent)?;
        }
        let connection = Connection::open(db_path)?;
        connection.busy_timeout(std::time::Duration::from_secs(5))?;
        Ok(connection)
    }
}
