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

/// Where the sidecar's sources live. Dev builds run it from the repo with tsx;
/// bundling it for release builds is still to do.
fn agent_dir() -> PathBuf {
    PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/../../packages/agent"))
}

fn spawn(app: &AppHandle) -> Result<Running, String> {
    let dir = agent_dir();
    let tsx = dir.join("node_modules/.bin/tsx");
    let mut child = Command::new(&tsx)
        .arg("src/index.ts")
        .current_dir(&dir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("could not start the agent ({}): {e}", tsx.display()))?;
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
