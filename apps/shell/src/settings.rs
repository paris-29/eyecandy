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

/// A saved setup: who she is (character), her brain (provider + model) and extra
/// instructions. Switching profiles copies these into the live fields below. API keys are
/// not here: they live in secrets.json (see secrets.rs).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Profile {
    pub id: String,
    pub name: String,
    pub character: String,
    /// "claude" (Claude Code login), "anthropic" (API key) or "custom" (an
    /// Anthropic-compatible endpoint: Ollama, LM Studio, a gateway).
    pub provider: String,
    pub base_url: String,
    pub model: String,
    pub system_prompt: String,
}

impl Default for Profile {
    fn default() -> Self {
        Self {
            id: "default".into(),
            name: "Default".into(),
            character: DEFAULT_CHARACTER.into(),
            provider: "claude".into(),
            base_url: String::new(),
            model: String::new(),
            system_prompt: String::new(),
        }
    }
}

/// A connector: an MCP server she can use (besides her built-in ones). Its secret
/// environment variables / headers live in secrets.json under `mcp:<id>`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct McpServer {
    pub id: String,
    pub name: String,
    pub enabled: bool,
    /// "stdio" (a command), "http" or "sse" (a URL).
    pub kind: String,
    pub command: String,
    pub args: Vec<String>,
    pub url: String,
    /// "ask" (each call asks), "allow" or "never".
    pub policy: String,
}

impl Default for McpServer {
    fn default() -> Self {
        Self {
            id: String::new(),
            name: String::new(),
            enabled: true,
            kind: "stdio".into(),
            command: String::new(),
            args: Vec::new(),
            url: String::new(),
            policy: "ask".into(),
        }
    }
}

/// Her built-in tool sets, each can be switched off.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Tools {
    pub desktop: bool,
    pub planner: bool,
    pub avatar: bool,
    pub memory: bool,
    pub web: bool,
}

impl Default for Tools {
    fn default() -> Self {
        Self { desktop: true, planner: true, avatar: true, memory: true, web: true }
    }
}

/// What she may do without asking: "ask", "allow" or "never" per kind of action.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Access {
    /// Shell commands (Bash).
    pub commands: String,
    /// Writing and editing files.
    pub edits: String,
    /// Web search and fetching pages.
    pub web: String,
    /// Looking at the screen (screenshots, window list).
    pub screen: String,
    /// Clicking, typing, opening apps (also needs `desktop_control`).
    pub desktop: String,
}

impl Default for Access {
    fn default() -> Self {
        Self { commands: "ask".into(), edits: "ask".into(), web: "allow".into(), screen: "ask".into(), desktop: "ask".into() }
    }
}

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
    /// Voice: talk to her and hear her answer (offline speech models).
    pub voice_enabled: bool,
    /// Mic open all the time for "Hey <name>".
    pub wake_word: bool,
    /// After she answers out loud, keep listening so you can just reply.
    pub voice_conversation: bool,
    /// Also read answers to typed messages aloud.
    pub speak_replies: bool,
    /// Mic switch off: the mic stays closed (no wake word, no listening after answers);
    /// only an explicit Talk opens it for one request.
    pub mic_muted: bool,
    /// She strikes poses that fit her mood (peace sign, arms crossed...).
    pub mood_poses: bool,
    /// Look of the chat panel, chat window, Settings and Planner: holo, terminal, sakura, paper, midnight.
    pub theme: String,
    /// Chat mode opens the chat in its own window, and she sits on top of it.
    pub chat_window: bool,
    /// The chat panel is hidden (coding/chat mode stays on; the window narrows).
    pub chat_collapsed: bool,
    /// She puts headphones on and grooves while you play music (MPRIS players).
    pub music: bool,
    /// She nudges you to take breaks, drink water and sleep.
    pub care: bool,
    /// Now and then she starts a conversation herself (uses the assistant).
    pub talks_first: bool,
    /// Now and then she walks off a screen side for a while and comes back.
    pub wanders: bool,
    /// She jumps onto a nearby window's top edge by herself and sits there.
    pub hops: bool,
    /// She walks around the screen now and then when idle.
    pub stroll: bool,
    /// Working folder for the assistant (files, commands). Empty = home.
    pub agent_cwd: String,
    /// Model id for the assistant; empty = Claude Code's default.
    pub agent_model: String,
    /// The live brain (copied from the active profile): "claude" | "anthropic" | "custom".
    pub provider: String,
    /// Endpoint for "custom" (e.g. http://localhost:11434 for Ollama).
    pub provider_url: String,
    /// Extra instructions for her, from the active profile.
    pub system_prompt: String,
    /// Saved setups and the one in use.
    pub profiles: Vec<Profile>,
    pub active_profile: String,
    /// Start Eyecandy when you log in.
    pub autostart: bool,
    /// Connectors (MCP servers) she can use.
    pub mcp_servers: Vec<McpServer>,
    pub tools: Tools,
    pub access: Access,
    /// Extra names that wake her ("Hey <name>"), besides her own.
    pub wake_names: Vec<String>,
    /// The first-run setup was completed (or skipped).
    pub setup_done: bool,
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
            voice_enabled: false,
            wake_word: false,
            voice_conversation: true,
            speak_replies: false,
            mic_muted: false,
            mood_poses: true,
            theme: "holo".into(),
            chat_window: true,
            chat_collapsed: false,
            music: true,
            care: true,
            talks_first: true,
            wanders: true,
            hops: true,
            stroll: true,
            agent_cwd: String::new(),
            agent_model: String::new(),
            provider: "claude".into(),
            provider_url: String::new(),
            system_prompt: String::new(),
            profiles: Vec::new(),
            active_profile: "default".into(),
            autostart: false,
            mcp_servers: Vec::new(),
            tools: Tools::default(),
            access: Access::default(),
            wake_names: Vec::new(),
            setup_done: false,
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
        let policy = |p: &str| if matches!(p, "allow" | "never") { p.to_string() } else { "ask".to_string() };
        for a in [&mut self.access.commands, &mut self.access.edits, &mut self.access.web, &mut self.access.screen, &mut self.access.desktop] {
            *a = policy(a);
        }
        for m in &mut self.mcp_servers {
            m.policy = policy(&m.policy);
            if !matches!(m.kind.as_str(), "http" | "sse") {
                m.kind = "stdio".into();
            }
        }
        self.mcp_servers.retain(|m| crate::characters::valid_id(&m.id));
        self.wake_names.retain(|n| !n.trim().is_empty());
        self.wake_names.truncate(6);
        let provider = |p: &str| if matches!(p, "anthropic" | "custom") { p.to_string() } else { "claude".to_string() };
        self.provider = provider(&self.provider);
        for p in &mut self.profiles {
            p.provider = provider(&p.provider);
            if !crate::characters::valid_id(&p.character) {
                p.character = DEFAULT_CHARACTER.into();
            }
        }
        self.profiles.retain(|p| crate::characters::valid_id(&p.id));
        // There is always at least the profile in use.
        if self.profiles.is_empty() {
            self.profiles.push(Profile {
                character: self.character.clone(),
                model: self.agent_model.clone(),
                ..Profile::default()
            });
        }
        if !self.profiles.iter().any(|p| p.id == self.active_profile) {
            self.active_profile = self.profiles[0].id.clone();
        }
        if !crate::characters::valid_id(&self.character) {
            self.character = DEFAULT_CHARACTER.into();
        }
        self.scale = self.scale.clamp(0.5, 2.0);
        self.swing = self.swing.clamp(0.0, 2.0);
        self.fps = if self.fps >= 45 { 60 } else { 30 };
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
