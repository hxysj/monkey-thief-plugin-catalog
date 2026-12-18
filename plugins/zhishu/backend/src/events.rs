use serde::Serialize;
use serde_json::{json, Value};
use std::io::{stdout, Write};

#[derive(Clone, Default)]
pub struct EventSink;

impl EventSink {
    pub fn emit<T: Serialize>(&self, event: &str, payload: T) -> std::io::Result<()> {
        let value = json!({ "event": event, "payload": payload });
        output(&value)
    }
}

pub fn output(value: &Value) -> std::io::Result<()> {
    let mut out = stdout().lock();
    serde_json::to_writer(&mut out, value)?;
    out.write_all(b"\n")?;
    out.flush()
}
