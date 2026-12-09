//! Runs the agent sidecar (packages/agent: Claude Code via the Agent SDK) and
//! relays its JSON-lines protocol: UI -> `agent_send` -> sidecar stdin; sidecar
//! stdout -> `agent` events. No network port is opened. The sidecar is started on
//! first use and killed when the app exits.

use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::Mutex;

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, State};

#[derive(Default)]
pub struct AgentState(Mutex<Option<Running>>);

pub struct Running {
    child: Child,
    stdin: ChildStdin,
}

/// Where the sidecar's sources live when running from the repo (dev, and local installs
/// built from it): started with tsx.
fn agent_dir() -> PathBuf {
    PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/../../packages/agent"))
}

/// The user's Node (22+) for the bundled sidecar: `EYECANDY_NODE`, then PATH.
fn node_path() -> Option<PathBuf> {
    if let Some(p) = std::env::var_os("EYECANDY_NODE").map(PathBuf::from).filter(|p| p.exists()) {
        return Some(p);
    }
    let exe = if cfg!(windows) { "node.exe" } else { "node" };
    std::env::split_paths(&std::env::var_os("PATH")?).map(|d| d.join(exe)).find(|p| p.exists())
}

/// How to start the sidecar: from the repo with tsx when it is there (and
/// `EYECANDY_BUNDLED_AGENT` is not set), else the copy bundled into the installer
/// (`resources/agent/index.mjs`, packages/agent/scripts/bundle.mjs) with the user's Node.
fn agent_command(app: &AppHandle) -> Result<Command, String> {
    let dir = agent_dir();
    let tsx = dir.join(if cfg!(windows) { "node_modules/.bin/tsx.cmd" } else { "node_modules/.bin/tsx" });
    if tsx.exists() && std::env::var_os("EYECANDY_BUNDLED_AGENT").is_none() {
        let mut c = Command::new(tsx);
        c.arg("src/index.ts").current_dir(&dir);
        return Ok(c);
    }
    let res = app.path().resource_dir().map_err(|e| e.to_string())?.join("agent");
    let entry = res.join("index.mjs");
    if !entry.exists() {
        return Err(format!("her assistant is missing from this install ({})", entry.display()));
    }
    let node = node_path().ok_or("her assistant needs Node.js 22 or newer: install it from https://nodejs.org and reopen the chat")?;
    let mut c = Command::new(node);
    c.arg(entry).current_dir(&res).env("EYECANDY_BUNDLED", "1");
    Ok(c)
}

fn spawn(app: &AppHandle) -> Result<Running, String> {
    let mut child = agent_command(app)?
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("could not start her assistant: {e}"))?;
    let stdin = child.stdin.take().ok_or("agent has no stdin")?;
    let stdout = child.stdout.take().ok_or("agent has no stdout")?;
    let stderr = child.stderr.take().ok_or("agent has no stderr")?;

    let out_app = app.clone();
    std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            match serde_json::from_str::<Value>(&line) {
                Ok(v) => {
                    let _ = out_app.emit("agent", v);
                }
                Err(_) => eprintln!("[agent stdout] {line}"),
            }
        }
        // The process ended (crash or exit): tell the UI and forget it.
        let _ = out_app.emit("agent", json!({ "type": "status", "state": "stopped" }));
        if let Some(state) = out_app.try_state::<AgentState>() {
            state.0.lock().unwrap().take();
        }
    });
    std::thread::spawn(move || {
        for line in BufReader::new(stderr).lines().map_while(Result::ok) {
            eprintln!("{line}");
        }
    });
    Ok(Running { child, stdin })
}

/// Sends one protocol message to the sidecar, starting it if needed.
#[tauri::command]
pub fn agent_send(app: AppHandle, state: State<AgentState>, msg: Value) -> Result<(), String> {
    let mut guard = state.0.lock().unwrap();
    if guard.is_none() {
        *guard = Some(spawn(&app)?);
    }
    let running = guard.as_mut().unwrap();
    // The active profile's API key joins the assistant's config here, so it never passes
    // through a window.
    let mut msg = msg;
    if msg["type"] == "config" || msg["type"] == "job" {
        let profile = app.state::<crate::settings::SettingsState>().0.lock().unwrap().active_profile.clone();
        if let Some(cfg) = msg.get_mut("config").and_then(|c| c.as_object_mut()) {
            if let Some(key) = crate::secrets::api_key(&profile) {
                cfg.insert("apiKey".into(), Value::String(key));
            }
            if let Some(h) = crate::secrets::get(&format!("headers:{profile}")) {
                cfg.insert("headers".into(), Value::String(h));
            }
            // Each connector's secret env vars / headers.
            if let Some(servers) = cfg.get_mut("mcpServers").and_then(|v| v.as_array_mut()) {
                for srv in servers {
                    let Some(id) = srv["id"].as_str().map(str::to_owned) else { continue };
                    if let Some(sec) = crate::secrets::get(&format!("mcp:{id}")).and_then(|s| serde_json::from_str::<Value>(&s).ok()) {
                        srv["env"] = sec["env"].clone();
                        srv["headers"] = sec["headers"].clone();
                    }
                }
            }
        }
    }
    let line = serde_json::to_string(&msg).map_err(|e| e.to_string())?;
    if let Err(e) = writeln!(running.stdin, "{line}").and_then(|_| running.stdin.flush()) {
        guard.take();
        return Err(format!("agent is not running: {e}"));
    }
    Ok(())
}

#[tauri::command]
pub fn agent_stop(state: State<AgentState>) {
    stop(&state);
}

pub fn stop(state: &AgentState) {
    if let Some(mut r) = state.0.lock().unwrap().take() {
        let _ = r.child.kill();
        let _ = r.child.wait();
    }
}
