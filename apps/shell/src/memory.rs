//! Her memory of the user (memory.json in the config folder), shared with the agent
//! sidecar's MemoryStore: the Memory page reads and edits it here.

use serde_json::{json, Value};
use std::fs;

fn path() -> std::path::PathBuf {
    crate::settings::config_dir().unwrap_or_else(|| ".".into()).join("memory.json")
}

#[tauri::command]
pub fn get_memory() -> Value {
    fs::read_to_string(path())
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .and_then(|v| v.get("facts").cloned())
        .filter(Value::is_array)
        .unwrap_or_else(|| json!([]))
}

/// Replaces all facts (each {id, text, at}); empty texts are dropped.
#[tauri::command]
pub fn save_memory(facts: Vec<Value>) -> Result<(), String> {
    let facts: Vec<Value> = facts
        .into_iter()
        .filter(|f| f["text"].as_str().is_some_and(|t| !t.trim().is_empty()))
        .map(|f| json!({ "id": f["id"].as_str().unwrap_or("m0"), "text": f["text"].as_str().unwrap_or("").trim(), "at": f["at"].as_f64().unwrap_or(0.0) }))
        .take(500)
        .collect();
    let p = path();
    if let Some(d) = p.parent() {
        fs::create_dir_all(d).map_err(|e| e.to_string())?;
    }
    let tmp = p.with_extension("json.tmp");
    fs::write(&tmp, serde_json::to_string_pretty(&json!({ "facts": facts })).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    fs::rename(tmp, p).map_err(|e| e.to_string())
}
