//! API keys for profiles, kept out of settings.json (which every window reads): a
//! separate secrets.json in the config folder, readable only by the user. The renderer
//! can set or clear a key and ask whether one is set, never read it; the shell adds the
//! active profile's key to the assistant's `config` message on its way to the sidecar.

use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;

fn path() -> PathBuf {
    crate::settings::config_dir().unwrap_or_else(|| PathBuf::from(".")).join("secrets.json")
}

fn load() -> BTreeMap<String, String> {
    fs::read_to_string(path()).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
}

fn save(map: &BTreeMap<String, String>) -> Result<(), String> {
    let p = path();
    if let Some(dir) = p.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let tmp = p.with_extension("json.tmp");
    fs::write(&tmp, serde_json::to_string_pretty(map).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&tmp, fs::Permissions::from_mode(0o600));
    }
    fs::rename(&tmp, &p).map_err(|e| e.to_string())
}

/// The key for a profile, if one is set.
pub fn api_key(profile: &str) -> Option<String> {
    load().remove(profile).filter(|k| !k.is_empty())
}

#[tauri::command]
pub fn set_api_key(profile: String, key: Option<String>) -> Result<(), String> {
    if !crate::characters::valid_id(&profile) {
        return Err("bad profile id".into());
    }
    let mut map = load();
    match key.map(|k| k.trim().to_string()).filter(|k| !k.is_empty()) {
        Some(k) => map.insert(profile, k),
        None => map.remove(&profile),
    };
    save(&map)
}

#[tauri::command]
pub fn has_api_key(profile: String) -> bool {
    api_key(&profile).is_some()
}

/// Secret keys: a profile id, "headers:<profile>" (gateway headers) or "mcp:<server id>"
/// (a JSON object {"env": {...}, "headers": {...}}).
fn valid_key(key: &str) -> bool {
    let (kind, id) = key.split_once(':').unwrap_or(("", key));
    matches!(kind, "" | "headers" | "mcp") && crate::characters::valid_id(id)
}

pub fn get(key: &str) -> Option<String> {
    load().remove(key).filter(|k| !k.is_empty())
}

#[tauri::command]
pub fn set_secret(key: String, value: Option<String>) -> Result<(), String> {
    if !valid_key(&key) {
        return Err("bad secret key".into());
    }
    let mut map = load();
    match value.filter(|v| !v.trim().is_empty()) {
        Some(v) => map.insert(key, v),
        None => map.remove(&key),
    };
    save(&map)
}

/// For "mcp:<id>": the names (not values) of its env vars and headers, to show what is set.
#[tauri::command]
pub fn secret_names(key: String) -> Vec<String> {
    let Some(v) = get(&key).and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok()) else {
        return if get(&key).is_some() { vec!["(set)".into()] } else { Vec::new() };
    };
    let mut names = Vec::new();
    for part in ["env", "headers"] {
        if let Some(o) = v[part].as_object() {
            names.extend(o.keys().map(|k| format!("{part}: {k}")));
        }
    }
    names
}
