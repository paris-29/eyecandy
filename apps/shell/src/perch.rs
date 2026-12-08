//! Sitting on other windows. The renderer says where her seat is (in its window's
//! CSS px); the shell finds a window top edge (or the screen bottom) there, moves
//! the avatar window so the seat rests on it, and keeps following that window.
//! `perch-lost` is emitted when the window closes or leaves the active workspace.
//! Hyprland only for now; elsewhere `perch` answers false and she sits in place.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use tauri::{AppHandle, Emitter};

#[derive(Default)]
pub struct PerchState(Mutex<Option<Arc<AtomicBool>>>);

impl PerchState {
    fn stop(&self) {
        if let Some(flag) = self.0.lock().unwrap().take() {
            flag.store(true, Ordering::Relaxed);
        }
    }
}

/// `mode`: "near" = only an edge right under her (after a drop);
/// "below" = the nearest edge anywhere below (the "Sit down" menu item).
#[tauri::command]
pub fn perch(app: AppHandle, state: tauri::State<PerchState>, seat_x: f64, seat_y: f64, mode: String) -> bool {
    state.stop();
    #[cfg(target_os = "linux")]
    if crate::platform::hyprland::detected() {
        return perch_hyprland(app, &state, seat_x, seat_y, &mode);
    }
    let _ = (app, seat_x, seat_y, mode);
    false
}

/// Window top edges on the active workspace she could jump onto (Hyprland only).
#[derive(serde::Serialize)]
pub struct Ledge {
    address: String,
    x: f64,
    top: f64,
    w: f64,
    /// Her own chat window (she goes straight to it in chat mode).
    chat: bool,
}

#[tauri::command]
pub fn perch_targets() -> Vec<Ledge> {
    #[cfg(target_os = "linux")]
    if crate::platform::hyprland::detected() {
        return crate::platform::hyprland::window_tops()
            .into_iter()
            .map(|(address, x, top, w, title)| Ledge { address, x, top, w, chat: title == crate::windows::CHAT_TITLE })
            .collect();
    }
    Vec::new()
}

#[tauri::command]
pub fn unperch(state: tauri::State<PerchState>) {
    state.stop();
}

#[cfg(target_os = "linux")]
fn perch_hyprland(app: AppHandle, state: &PerchState, seat_x: f64, seat_y: f64, mode: &str) -> bool {
    use crate::platform::hyprland as hypr;
    use crate::windows::AVATAR_TITLE;

    let Some((ox, oy)) = hypr::window_origin(AVATAR_TITLE) else { return false };
    let (sx, sy) = (ox + seat_x, oy + seat_y);
    let (up, down) = if mode == "below" { (24.0, 10_000.0) } else { (70.0, 140.0) };
    let Some(surface) = hypr::find_surface(sx, sy, up, down) else { return false };
    if !hypr::move_window(AVATAR_TITLE, ox, surface.top - seat_y) {
        return false;
    }
    // The screen bottom never moves; a window might, so follow it.
    let Some(address) = surface.address else { return true };
    let stop = Arc::new(AtomicBool::new(false));
    *state.0.lock().unwrap() = Some(stop.clone());
    std::thread::spawn(move || {
        let Some((mut lx, mut ly, ws)) = hypr::window_state(&address) else { return };
        while !stop.load(Ordering::Relaxed) {
            std::thread::sleep(std::time::Duration::from_millis(120));
            if stop.load(Ordering::Relaxed) {
                break;
            }
            let here = hypr::window_state(&address);
            let gone = match here {
                None => true,
                Some((_, _, w)) => w != ws || hypr::active_workspace() != Some(ws),
            };
            if gone {
                let _ = app.emit("perch-lost", ());
                break;
            }
            let (x, y, _) = here.unwrap();
            if (x - lx).abs() > 0.5 || (y - ly).abs() > 0.5 {
                if let Some((ax, ay)) = hypr::window_origin(AVATAR_TITLE) {
                    hypr::move_window(AVATAR_TITLE, ax + (x - lx), ay + (y - ly));
                }
                lx = x;
                ly = y;
            }
        }
    });
    true
}
