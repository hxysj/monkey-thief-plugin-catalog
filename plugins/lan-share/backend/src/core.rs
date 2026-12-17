pub mod error {
 #[derive(Debug,thiserror::Error)]
 pub enum ManagerError {
  #[error("{0}")] System(String),
  #[error("{0}")] Io(#[from]std::io::Error),
  #[error("{0}")] Json(#[from]serde_json::Error)
 }
}
pub mod paths {
 use std::path::Path;
 #[derive(Clone)] pub struct AppPaths {pub lan_share_dir:String,pub lan_share_files:LanShareFiles}
 #[derive(Clone)] pub struct LanShareFiles {pub config:String,pub files:String,pub devices:String,pub sessions:String,pub groups:String,pub messages:String,pub downloads:String,pub saved_files:String}
 pub fn resolve_app_paths(root:&Path)->AppPaths{
  let dir=root.join("lan-share");
  let file=|name:&str|dir.join(name).to_string_lossy().into_owned();
  AppPaths{lan_share_files:LanShareFiles{config:file("config.json"),files:file("files.json"),devices:file("devices.json"),sessions:file("sessions.json"),groups:file("groups.json"),messages:file("messages.json"),downloads:file("downloads.json"),saved_files:file("saved-files.json")},lan_share_dir:dir.to_string_lossy().into_owned()}
 }
}
