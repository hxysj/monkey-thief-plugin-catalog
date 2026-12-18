mod backup;
mod core;
mod events;
mod lan_share;
use core::{error::ManagerError,paths::{AppPaths,resolve_app_paths}};
use serde_json::{json,Value};
use lan_share::LanShareServerRegistry;
use tokio::io::{AsyncBufReadExt,BufReader};
use base64::Engine;

async fn dispatch(app:events::EventSink,registry:&LanShareServerRegistry,paths:&AppPaths,req:Value)->Result<Value,ManagerError>{
 let method=req["method"].as_str().unwrap_or_default();
 let payload=Some(req["payload"].clone());
 match method {
 "ping"=>Ok(json!({"pong":true})),
 "backup.manifest"=>Ok(backup::manifest()),
 "backup.export"=>backup::export_data(registry,paths,&payload.unwrap_or_default()).await,
 "backup.validate"=>Ok(backup::validate_backup(registry,paths,&payload.unwrap_or_default()).await),
 "backup.restore"=>backup::restore_backup(registry,paths,&payload.unwrap_or_default()).await,
 "send-message"=>lan_share::send_message(app,registry,paths,payload.unwrap_or_default()).await,
 "retry-message"=>lan_share::retry_message(app,registry,paths,payload.unwrap_or_default()).await,
 "file-info"=>lan_share::file_info(payload.unwrap_or_default()).await,
 "add-files"=>{
  let result=lan_share::add_files(registry,paths,payload.unwrap_or_default()).await?;
  lan_share::broadcast_files_changed(registry).await?;
  Ok(result)
 },
 "upload-file-chunk"=>{
  let bytes=base64::engine::general_purpose::STANDARD.decode(req["payload"]["bytes"].as_str().unwrap_or_default()).map_err(|_|ManagerError::System("附件分块编码无效".into()))?;
  let metadata=req["payload"]["metadata"].as_str().unwrap_or_default();
  lan_share::upload_local_chunk(registry,paths,metadata,bytes).await
 },
            "state" => lan_share::get_state(registry, paths).await,
            "set-access-ip" => {
                lan_share::set_access_ip(
                    app.clone(),
                    registry,
                    paths,
                    payload.unwrap_or_else(|| json!({})),
                )
                .await
            }
            "clipboard-files" => lan_share::clipboard_files().await,
            "connect-peer" => {
                lan_share::connect_peer(
                    app.clone(),
                    registry,
                    paths,
                    payload.unwrap_or_else(|| json!({})),
                )
                .await
            }
            "respond-pairing" => {
                lan_share::respond_pairing(
                    app.clone(),
                    registry,
                    paths,
                    payload.unwrap_or_else(|| json!({})),
                )
                .await
            }
            "discard-uploads" => {
                lan_share::discard_uploads(
                    registry,
                    paths,
                    payload.unwrap_or_else(|| json!({})),
                )
                .await
            }
            "start" => {
                lan_share::start_service(
                    app.clone(),
                    registry,
                    paths,
                    payload.unwrap_or_else(|| json!({})),
                )
                .await
            }
            "stop" => {
                lan_share::stop_service(app.clone(), registry, paths).await
            }
            "remove-file" => {
                let result = lan_share::remove_file(
                    registry,
                    paths,
                    payload.unwrap_or_else(|| json!({})),
                )
                .await?;
                lan_share::broadcast_files_changed(registry).await?;
                lan_share::emit_state_changed(&app,registry,paths).await?;
                Ok(result)
            }
            "remove-files" => {
                let result = lan_share::remove_files(
                    registry,
                    paths,
                    payload.unwrap_or_else(|| json!({})),
                )
                .await?;
                lan_share::broadcast_files_changed(registry).await?;
                lan_share::emit_state_changed(&app,registry,paths).await?;
                Ok(result)
            }
            "refresh-files" => {
                let result =
                    lan_share::refresh_files(registry, paths).await?;
                lan_share::broadcast_files_changed(registry).await?;
                Ok(result)
            }
            "list-messages" => {
                lan_share::list_messages(
                    registry,
                    paths,
                    payload.unwrap_or_else(|| json!({})),
                )
                .await
            }
            "scan-devices" => {
                lan_share::scan_devices(app.clone(), registry, paths).await
            }
            "set-hidden" => {
                lan_share::set_hidden(
                    app.clone(),
                    registry,
                    paths,
                    payload.unwrap_or_else(|| json!({})),
                )
                .await
            }
            "create-session" => {
                lan_share::create_session(
                    registry,
                    paths,
                    payload.unwrap_or_else(|| json!({})),
                )
                .await
            }
            "activate-session" => {
                let result = lan_share::activate_session(
                    registry,
                    paths,
                    payload.unwrap_or_else(|| json!({})),
                )
                .await?;
                // 会话清零后同步所有窗口的未读徽标。
                lan_share::emit_state_changed(&app, registry, paths).await?;
                Ok(result)
            }
            "delete-message" => {
                let result = lan_share::delete_message(
                    registry,
                    paths,
                    payload.unwrap_or_else(|| json!({})),
                )
                .await?;
                lan_share::emit_state_changed(&app, registry, paths).await?;
                Ok(result)
            }
            "delete-messages" => {
                let result = lan_share::delete_messages(
                    registry,
                    paths,
                    payload.unwrap_or_else(|| json!({})),
                )
                .await?;
                lan_share::emit_state_changed(&app, registry, paths).await?;
                Ok(result)
            }
            "clear-session" => {
                let result = lan_share::clear_session(
                    registry,
                    paths,
                    payload.unwrap_or_else(|| json!({})),
                )
                .await?;
                lan_share::emit_state_changed(&app, registry, paths).await?;
                Ok(result)
            }
            "delete-session" => {
                let result = lan_share::delete_session(
                    registry,
                    paths,
                    payload.unwrap_or_else(|| json!({})),
                )
                .await?;
                lan_share::broadcast_files_changed(registry).await?;
                lan_share::emit_state_changed(&app, registry, paths).await?;
                Ok(result)
            }
            "delete-device-history" => {
                let result = lan_share::delete_device_history(
                    registry,
                    paths,
                    payload.unwrap_or_else(|| json!({})),
                )
                .await?;
                lan_share::emit_state_changed(&app, registry, paths).await?;
                Ok(result)
            }
            "delete-device" => {
                let result = lan_share::delete_device(
                    registry,
                    paths,
                    payload.unwrap_or_else(|| json!({})),
                )
                .await?;
                app.emit(lan_share::EVENT_STATE_CHANGED, &result["data"])
                    .map_err(|error| ManagerError::System(error.to_string()))?;
                app.emit(lan_share::EVENT_DEVICES_CHANGED, &result["data"]["devices"])
                    .map_err(|error| ManagerError::System(error.to_string()))?;
                Ok(result)
            }
            "delete-all-devices-and-messages" => {
                let result = lan_share::delete_all_devices_and_messages(
                    registry,
                    paths,
                )
                .await?;
                app.emit(lan_share::EVENT_STATE_CHANGED, &result["data"])
                    .map_err(|error| ManagerError::System(error.to_string()))?;
                app.emit(lan_share::EVENT_DEVICES_CHANGED, &result["data"]["devices"])
                    .map_err(|error| ManagerError::System(error.to_string()))?;
                Ok(result)
            }
            "create-group" => {
                let result = lan_share::create_group(
                    registry,
                    paths,
                    payload.unwrap_or_else(|| json!({})),
                )
                .await?;
                lan_share::emit_state_changed(&app, registry, paths).await?;
                Ok(result)
            }
            "update-group" => {
                let result = lan_share::update_group(
                    registry,
                    paths,
                    payload.unwrap_or_else(|| json!({})),
                )
                .await?;
                lan_share::emit_state_changed(&app, registry, paths).await?;
                Ok(result)
            }
            "remove-group-member" => {
                let result = lan_share::remove_group_member(
                    registry,
                    paths,
                    payload.unwrap_or_else(|| json!({})),
                )
                .await?;
                lan_share::emit_state_changed(&app, registry, paths).await?;
                Ok(result)
            }
            "clear-group-messages" => {
                let result = lan_share::clear_group_messages(
                    registry,
                    paths,
                    payload.unwrap_or_else(|| json!({})),
                )
                .await?;
                lan_share::emit_state_changed(&app, registry, paths).await?;
                Ok(result)
            }
            "delete-group" => {
                let result = lan_share::delete_group(
                    registry,
                    paths,
                    payload.unwrap_or_else(|| json!({})),
                )
                .await?;
                lan_share::broadcast_files_changed(registry).await?;
                lan_share::emit_state_changed(&app, registry, paths).await?;
                Ok(result)
            }
            "export-files-zip" => {
                lan_share::export_files_zip(
                    registry,
                    paths,
                    payload.unwrap_or_else(|| json!({})),
                )
                .await
            }
            "save-file" => {
                lan_share::save_file(
                    registry,
                    paths,
                    payload.unwrap_or_else(|| json!({})),
                )
                .await
            }
_=>Err(ManagerError::System(format!("未知设备快传方法 {method}")))
 }
}
#[tokio::main]
async fn main()->Result<(),ManagerError>{
 let root=std::env::var_os("MT_PLUGIN_DATA_DIR").ok_or_else(||ManagerError::System("缺少插件数据目录".into()))?;
 let paths=resolve_app_paths(std::path::Path::new(&root));
 let registry=LanShareServerRegistry::new();
 let app=events::EventSink;
 lan_share::start_service(app.clone(),&registry,&paths,Value::Null).await?;
 let mut lines=BufReader::new(tokio::io::stdin()).lines();
 let mut tasks=tokio::task::JoinSet::new();
 while let Some(line)=lines.next_line().await?{
  let Ok(req)=serde_json::from_str::<Value>(&line) else{continue};
  let Some(id)=req["id"].as_u64() else{continue};
  let reg=registry.clone();let app=app.clone();let paths=paths.clone();
  tasks.spawn(async move{
   let result=dispatch(app,&reg,&paths,req).await;
   let reply=match result{Ok(result)=>json!({"id":id,"ok":true,"result":result}),Err(e)=>json!({"id":id,"ok":false,"error":e.to_string()})};
   let _=events::output(&reply);
  });
  while let Some(_)=tasks.try_join_next(){}
 }
 tasks.abort_all();
 lan_share::stop_service(app,&registry,&paths).await?;
 Ok(())
}
