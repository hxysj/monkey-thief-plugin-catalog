use crate::core::error::ManagerError;
use serde::Serialize;
use serde_json::json;
use std::io::{stdout, Write};

#[derive(Clone)]
pub struct EventSink;

impl EventSink {
    pub fn emit<T: Serialize>(&self, event: &str, payload: T) -> Result<(), ManagerError> {
        let value = json!({ "event": event, "payload": payload });
        output(&value)?;
        Ok(())
    }
}

pub fn output(value: &serde_json::Value) -> std::io::Result<()> {
    let mut out = stdout().lock();
    serde_json::to_writer(&mut out, value)?;
    out.write_all(b"\n")?;
    out.flush()
}
