//! Polls the global cursor and streams it to the renderer as `cursor` events,
//! in CSS pixels relative to the avatar window's top-left (may be outside it).
//!
//! Through XWayland, X11 only sees the cursor while it is over an X11 window, so
//! on Hyprland the position comes from Hyprland's IPC socket instead.

use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

use crate::windows::{AVATAR, AVATAR_TITLE};

const POLL: Duration = Duration::from_millis(33); // ~30 Hz
/// Window origin is re-read every this many polls (it only changes when moved).
const ORIGIN_EVERY: u32 = 3;

#[derive(Clone, Copy, Serialize)]
struct CursorPos {
    x: f64,
    y: f64,
}

pub fn spawn_feed(app: AppHandle) {
    std::thread::spawn(move || {
        let source = Source::detect();
        eprintln!("[eyecandy] cursor source: {}", source.name());
        let mut last: Option<CursorPos> = None;
        let mut origin: Option<(f64, f64)> = None;
        let mut tick: u32 = 0;
        loop {
            std::thread::sleep(POLL);
            let Some(win) = app.get_webview_window(AVATAR) else {
                continue;
            };
            if tick % ORIGIN_EVERY == 0 || origin.is_none() {
                origin = source.window_origin(&win).or(origin);
            }
            tick = tick.wrapping_add(1);
            let (Some(cursor), Some(o)) = (source.cursor(&win), origin) else {
                continue;
            };
            let pos = CursorPos { x: cursor.0 - o.0, y: cursor.1 - o.1 };
            let moved = last.is_none_or(|l| (l.x - pos.x).abs() >= 0.5 || (l.y - pos.y).abs() >= 0.5);
            if moved {
                last = Some(pos);
                let _ = win.emit_to(AVATAR, "cursor", pos);
            }
        }
    });
}

/// Where cursor and window positions come from. Both answers are in the same
/// space: logical px for Hyprland, physical px converted to CSS px for X11/others.
enum Source {
    #[cfg(target_os = "linux")]
    Hyprland,
    Window,
}

impl Source {
    fn detect() -> Self {
        #[cfg(target_os = "linux")]
        if crate::platform::hyprland::detected() && crate::platform::hyprland::cursor_pos().is_some() {
            return Source::Hyprland;
        }
        Source::Window
    }

    fn name(&self) -> &'static str {
        match self {
            #[cfg(target_os = "linux")]
            Source::Hyprland => "hyprland ipc",
            Source::Window => "window system",
        }
    }

    fn cursor(&self, win: &WebviewWindow) -> Option<(f64, f64)> {
        match self {
            #[cfg(target_os = "linux")]
            Source::Hyprland => crate::platform::hyprland::cursor_pos(),
            Source::Window => {
                let c = win.cursor_position().ok()?;
                let scale = win.scale_factor().ok()?;
                Some((c.x / scale, c.y / scale))
            }
        }
    }

    fn window_origin(&self, win: &WebviewWindow) -> Option<(f64, f64)> {
        match self {
            #[cfg(target_os = "linux")]
            Source::Hyprland => crate::platform::hyprland::window_origin(AVATAR_TITLE),
            Source::Window => {
                let p = win.inner_position().ok()?;
                let scale = win.scale_factor().ok()?;
                Some((f64::from(p.x) / scale, f64::from(p.y) / scale))
            }
        }
    }
}
