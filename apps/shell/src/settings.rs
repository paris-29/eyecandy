//! User settings: one JSON file in the OS config folder, shared by every window.
//! The shell owns it; windows read it with `get_settings`, change it with
//! `update_settings`, and hear about changes through the `settings-changed` event.

use std::path::PathBuf;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, State};

use crate::windows;

/// Must match `identifier` in tauri.conf.json.
pub const APP_ID: &str = "dev.eyecandy.app";
/// Eyecandy's own default character (characters/nyx).
pub const DEFAULT_CHARACTER: &str = "nyx";

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Settings {
    /// Id of the active character (built-in or user profile).
    pub character: String,
    /// Avatar window scale, 0.5 to 2.0 of the 400x600 base.
    pub scale: f64,
    pub reactions: bool,
    pub eye_tracking: bool,
    pub head_follow: bool,
    /// How hard the avatar swings while dragged, 0 to 2.
    pub swing: f64,
    pub lock_position: bool,
    /// Dropping her on a window's top edge makes her sit on it.
    pub perch_on_windows: bool,
    /// She has a couch: she sits on it by herself after a while (per character).
    pub couch: bool,
    /// Her hand reaches for the cursor when it comes close.
    pub reach_cursor: bool,
    /// Coding mode: hover chair, holo keyboard and display (widens the window).
    pub coding_mode: bool,
    /// Chat mode: a compact chat panel beside her, no desk (widens the window).
    pub chat_mode: bool,
    /// She walks around the screen now and then when idle.
    pub stroll: bool,
    /// Worn while the assistant works: "headband" or "none".
    pub focus_gear: String,
    /// Working folder for the assistant (files, commands). Empty = home.
    pub agent_cwd: String,
    /// Model id for the assistant; empty = Claude Code's default.
    pub agent_model: String,
    /// The assistant may click and type on the desktop (each action still asks).
    pub desktop_control: bool,
    /// Claude Code session to continue after a restart.
    pub agent_session: Option<String>,
    /// A side table next to the couch (widens the window).
    pub side_table: bool,
    pub always_on_top: bool,
    pub all_workspaces: bool,
    /// Render rate cap: 30 or 60.
    pub fps: u32,
    /// "integrated" or "nvidia". Read at startup only.
    pub gpu: String,
    pub show_fps: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            character: DEFAULT_CHARACTER.into(),
            scale: 1.0,
            reactions: true,
            eye_tracking: true,
            head_follow: true,
            swing: 1.0,
            lock_position: false,
            perch_on_windows: true,
            couch: true,
            reach_cursor: true,
            coding_mode: false,
            chat_mode: false,
            stroll: true,
            focus_gear: "headband".into(),
            agent_cwd: String::new(),
            agent_model: String::new(),
            desktop_control: false,
            agent_session: None,
            side_table: false,
            always_on_top: true,
            all_workspaces: true,
            fps: 30,
            gpu: "integrated".into(),
            show_fps: false,
        }
    }
}

impl Settings {
    fn sanitize(mut self) -> Self {
        if !crate::characters::valid_id(&self.character) {
            self.character = DEFAULT_CHARACTER.into();
        }
        self.scale = self.scale.clamp(0.5, 2.0);
        self.swing = self.swing.clamp(0.0, 2.0);
        self.fps = if self.fps >= 45 { 60 } else { 30 };
        // "visor" was removed; anything unknown becomes the headband.
        if self.focus_gear != "none" {
            self.focus_gear = "headband".into();
        }
        if self.gpu != "nvidia" {
            self.gpu = "integrated".into();
        }
        self
    }
}

pub struct SettingsState(pub Mutex<Settings>);

/// `<config dir>/dev.eyecandy.app`, the same folder Tauri's `app_config_dir` uses.
/// Computed by hand because the GPU choice is read before Tauri starts.
pub fn config_dir() -> Option<PathBuf> {
    #[cfg(windows)]
    let base = std::env::var_os("APPDATA").map(PathBuf::from);
    #[cfg(not(windows))]
    let base = std::env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".config")));
    base.map(|b| b.join(APP_ID))
}

fn file() -> Option<PathBuf> {
    config_dir().map(|d| d.join("settings.json"))
}

pub fn load() -> Settings {
    file()
        .and_then(|f| std::fs::read_to_string(f).ok())
        .and_then(|s| serde_json::from_str::<Settings>(&s).ok())
        .unwrap_or_default()
        .sanitize()
}

fn save(s: &Settings) -> Result<(), String> {
    let path = file().ok_or("no config folder")?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let json = serde_json::to_string_pretty(s).map_err(|e| e.to_string())?;
    std::fs::write(path, json).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_settings(state: State<SettingsState>) -> Settings {
    state.0.lock().unwrap().clone()
}

/// Merges `patch` (any subset of the fields, camelCase) into the settings, saves
/// them, applies window changes and broadcasts the result.
#[tauri::command]
pub fn update_settings(
    app: AppHandle,
    state: State<SettingsState>,
    patch: serde_json::Value,
) -> Result<Settings, String> {
    let (prev, next) = {
        let mut guard = state.0.lock().unwrap();
        let prev = guard.clone();
        let mut merged = serde_json::to_value(&prev).map_err(|e| e.to_string())?;
        if let (Some(m), Some(p)) = (merged.as_object_mut(), patch.as_object()) {
            for (k, v) in p {
                m.insert(k.clone(), v.clone());
            }
        }
        let next: Settings = serde_json::from_value::<Settings>(merged)
            .map_err(|e| e.to_string())?
            .sanitize();
        *guard = next.clone();
        (prev, next)
    };
    save(&next)?;
    windows::apply_settings(&app, &next, Some(&prev));
    let _ = app.emit("settings-changed", &next);
    Ok(next)
}
