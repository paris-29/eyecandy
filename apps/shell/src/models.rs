//! User VRM models: imported into `<app data>/models`, listed for the settings
//! window and streamed to the renderer as raw bytes (no asset protocol needed).

use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Manager};

const MAX_BYTES: usize = 256 * 1024 * 1024;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelEntry {
    file: String,
    size_bytes: u64,
}

fn models_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("models");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// Accepts a bare `name.vrm` only: no folders, no traversal.
fn checked_name(name: &str) -> Result<&str, String> {
    let ok = !name.is_empty()
        && Path::new(name).file_name().and_then(|f| f.to_str()) == Some(name)
        && name.to_ascii_lowercase().ends_with(".vrm");
    if ok {
        Ok(name)
    } else {
        Err(format!("not a valid model file name: {name}"))
    }
}

#[tauri::command]
pub fn list_models(app: AppHandle) -> Result<Vec<ModelEntry>, String> {
    let mut out: Vec<ModelEntry> = std::fs::read_dir(models_dir(&app)?)
        .map_err(|e| e.to_string())?
        .filter_map(Result::ok)
        .filter_map(|e| {
            let file = e.file_name().to_str()?.to_owned();
            checked_name(&file).ok()?;
            Some(ModelEntry { size_bytes: e.metadata().ok()?.len(), file })
        })
        .collect();
    out.sort_by(|a, b| a.file.to_lowercase().cmp(&b.file.to_lowercase()));
    Ok(out)
}

/// Raw request body = the file bytes; header `x-file-name` = its name.
#[tauri::command]
pub fn import_model(app: AppHandle, request: Request<'_>) -> Result<String, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected raw file bytes".into());
    };
    let name = request
        .headers()
        .get("x-file-name")
        .and_then(|v| v.to_str().ok())
        .ok_or("missing x-file-name header")?;
    let name = checked_name(name)?;
    if bytes.len() > MAX_BYTES {
        return Err("file is larger than 256 MB".into());
    }
    if bytes.len() < 20 || &bytes[..4] != b"glTF" {
        return Err("not a VRM file (VRM files are binary glTF)".into());
    }
    std::fs::write(models_dir(&app)?.join(name), bytes).map_err(|e| e.to_string())?;
    Ok(name.to_owned())
}

#[tauri::command]
pub fn read_model(app: AppHandle, file: String) -> Result<Response, String> {
    let name = checked_name(&file)?;
    let bytes = std::fs::read(models_dir(&app)?.join(name)).map_err(|e| e.to_string())?;
    Ok(Response::new(bytes))
}

#[tauri::command]
pub fn delete_model(app: AppHandle, file: String) -> Result<(), String> {
    let name = checked_name(&file)?;
    std::fs::remove_file(models_dir(&app)?.join(name)).map_err(|e| e.to_string())
}
