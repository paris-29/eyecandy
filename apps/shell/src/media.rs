//! Is the user playing music? Polls the desktop's media players (MPRIS, through
//! `playerctl`) and emits `media` when that changes, so she can put headphones on.

use serde::Serialize;
use std::{process::Command, thread, time::Duration};
use tauri::{AppHandle, Emitter};

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Media {
    pub playing: bool,
    pub player: String,
    pub artist: String,
    pub title: String,
}

/// The first player that is playing, if any.
fn poll() -> Option<Media> {
    let out = Command::new("playerctl")
        .args(["-a", "metadata", "--format", "{{status}}\t{{playerName}}\t{{artist}}\t{{title}}"])
        .output()
        .ok()?;
    let text = String::from_utf8_lossy(&out.stdout);
    let playing = text.lines().find_map(|line| {
        let mut f = line.split('\t');
        (f.next()? == "Playing").then(|| Media {
            playing: true,
            player: f.next().unwrap_or_default().into(),
            artist: f.next().unwrap_or_default().into(),
            title: f.next().unwrap_or_default().into(),
        })
    });
    Some(playing.unwrap_or_default())
}

/// What is playing right now (the avatar window asks once it has loaded, since
/// `media` events sent before that are missed).
#[tauri::command]
pub fn get_media() -> Media {
    poll().unwrap_or_default()
}

pub fn spawn_watch(app: AppHandle) {
    if Command::new("playerctl").arg("--version").output().is_err() {
        eprintln!("[eyecandy] playerctl not found: no music detection");
        return;
    }
    thread::spawn(move || {
        let mut last = Media::default();
        loop {
            if let Some(now) = poll() {
                if now != last {
                    let _ = app.emit("media", &now);
                    last = now;
                }
            }
            thread::sleep(Duration::from_millis(1500));
        }
    });
}
