//! User character profiles: `<app data>/characters/<id>.json`. Built-in characters
//! live in the repo's `characters/` folder and are bundled by the renderer; a user
//! file with the same id overrides the built-in one ("Reset" deletes the file).
//! The schema is owned by the renderer (apps/renderer/src/shared/characters.ts);
//! the shell only checks the id and size and stores the JSON as given.

use std::path::PathBuf;

use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager};

const MAX_BYTES: usize = 256 * 1024;

fn dir(app: &AppHandle) -> Result<PathBuf, String> {
    let d = app.path().app_data_dir().map_err(|e| e.to_string())?.join("characters");
    std::fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    Ok(d)
}

/// Lowercase letters, digits and dashes, 1 to 40 characters.
pub fn valid_id(id: &str) -> bool {
    (1..=40).contains(&id.len()) && id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

fn checked(id: &str) -> Result<&str, String> {
    if valid_id(id) {
        Ok(id)
    } else {
        Err(format!("invalid character id: {id:?}"))
    }
}

#[tauri::command]
pub fn list_user_characters(app: AppHandle) -> Result<Vec<Value>, String> {
    let mut out = Vec::new();
    for entry in std::fs::read_dir(dir(&app)?).map_err(|e| e.to_string())?.flatten() {
        let path = entry.path();
        let Some(stem) = path.file_stem().and_then(|s| s.to_str()) else { continue };
        if path.extension().and_then(|e| e.to_str()) != Some("json") || !valid_id(stem) {
            continue;
        }
        let Ok(text) = std::fs::read_to_string(&path) else { continue };
        match serde_json::from_str::<Value>(&text) {
            Ok(v) if v["id"].as_str() == Some(stem) => out.push(v),
            _ => eprintln!("[eyecandy] skipping unreadable character file {}", path.display()),
        }
    }
    Ok(out)
}

#[tauri::command]
pub fn save_character(app: AppHandle, character: Value) -> Result<(), String> {
    let id = checked(character["id"].as_str().ok_or("character has no id")?)?;
    let json = serde_json::to_string_pretty(&character).map_err(|e| e.to_string())?;
    if json.len() > MAX_BYTES {
        return Err("character profile is larger than 256 KB".into());
    }
    std::fs::write(dir(&app)?.join(format!("{id}.json")), json).map_err(|e| e.to_string())?;
    let _ = app.emit("characters-changed", ());
    Ok(())
}

/// Deletes a user character, or the user's override of a built-in one.
#[tauri::command]
pub fn delete_character(app: AppHandle, id: String) -> Result<(), String> {
    let id = checked(&id)?;
    let path = dir(&app)?.join(format!("{id}.json"));
    if path.exists() {
        std::fs::remove_file(path).map_err(|e| e.to_string())?;
    }
    let _ = app.emit("characters-changed", ());
    Ok(())
}
