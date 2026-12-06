//! Productivity data: to-dos and reminders / alarms / timers, in
//! `<config dir>/dev.eyecandy.app/planner.json`. The shell stores the JSON as given
//! (the schema lives in apps/renderer/src/shared/planner.ts) and broadcasts
//! `planner-changed` so the avatar (which fires reminders) and the Planner window
//! stay in sync.

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter};

const MAX_BYTES: usize = 1024 * 1024;

fn file() -> Option<std::path::PathBuf> {
    crate::settings::config_dir().map(|d| d.join("planner.json"))
}

#[tauri::command]
pub fn get_planner() -> Value {
    file()
        .and_then(|f| std::fs::read_to_string(f).ok())
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_else(|| json!({ "todos": [], "reminders": [] }))
}

#[tauri::command]
pub fn save_planner(app: AppHandle, planner: Value) -> Result<(), String> {
    let path = file().ok_or("no config folder")?;
    let text = serde_json::to_string_pretty(&planner).map_err(|e| e.to_string())?;
    if text.len() > MAX_BYTES {
        return Err("planner data is larger than 1 MB".into());
    }
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    std::fs::write(path, text).map_err(|e| e.to_string())?;
    let _ = app.emit("planner-changed", &planner);
    Ok(())
}

/// A desktop notification (Linux: notify-send). Best effort.
#[tauri::command]
pub fn notify(title: String, body: String) {
    #[cfg(target_os = "linux")]
    {
        let _ = std::process::Command::new("notify-send")
            .args(["-a", "Eyecandy", "-u", "normal", &title, &body])
            .spawn();
    }
    #[cfg(not(target_os = "linux"))]
    let _ = (title, body);
}
