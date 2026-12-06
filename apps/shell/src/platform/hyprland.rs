//! Hyprland tiles XWayland windows and ignores the "always on top" hint, so our
//! windows are floated, sized, pinned and un-decorated through hyprctl. Windows
//! are found by pid + exact title, since the avatar and settings windows share a pid.
//! Replaced by layer-shell in the native Wayland work.

use std::io::{Read, Write};
use std::os::unix::net::UnixStream;
use std::path::PathBuf;
use std::process::Command;
use std::time::{Duration, Instant};

use serde_json::Value;

const MARGIN: i64 = 24;

pub fn detected() -> bool {
    std::env::var_os("HYPRLAND_INSTANCE_SIGNATURE").is_some()
}

/// Float, size, place bottom-right, pin (optional) and strip decorations.
pub fn setup_avatar(title: &'static str, (w, h): (u32, u32), pinned: bool) {
    std::thread::spawn(move || {
        let Some(addr) = wait_for(title, Duration::from_secs(5)) else {
            eprintln!("[eyecandy] hyprland: window {title:?} never appeared");
            return;
        };
        let win = format!("address:{addr}");
        let mut cmds = vec![
            format!("dispatch setfloating {win}"),
            format!("dispatch resizewindowpixel exact {w} {h},{win}"),
        ];
        for prop in ["border_size 0", "rounding 0", "no_shadow 1", "no_blur 1"] {
            cmds.push(format!("dispatch setprop {win} {prop}"));
        }
        batch(&cmds);
        set_pinned(title, pinned);
        // GTK re-centres a freshly mapped X11 window shortly after we move it, so
        // keep putting it back until the position holds.
        let Some((x, y)) = bottom_right(w, h) else { return };
        for _ in 0..8 {
            batch(&[format!("dispatch movewindowpixel exact {x} {y},{win}")]);
            std::thread::sleep(Duration::from_millis(250));
            let at = client(title).map(|c| (c["at"][0].as_i64(), c["at"][1].as_i64()));
            if at == Some((Some(x), Some(y))) {
                break;
            }
        }
    });
}

/// Float and centre an ordinary window (the settings panel).
pub fn setup_dialog(title: &'static str, (w, h): (u32, u32)) {
    std::thread::spawn(move || {
        let Some(addr) = wait_for(title, Duration::from_secs(5)) else {
            return;
        };
        let win = format!("address:{addr}");
        let mut cmds = vec![
            format!("dispatch setfloating {win}"),
            format!("dispatch resizewindowpixel exact {w} {h},{win}"),
        ];
        // Open where the user is looking, even if the app started elsewhere.
        if let Some(ws) = json(&["activeworkspace", "-j"]).and_then(|v| v["id"].as_i64()) {
            cmds.push(format!("dispatch movetoworkspacesilent {ws},{win}"));
        }
        cmds.push(format!("dispatch centerwindow {win}"));
        cmds.push(format!("dispatch focuswindow {win}"));
        batch(&cmds);
    });
}

/// `pin` is a toggle in Hyprland, so read the current state first.
pub fn set_pinned(title: &str, pinned: bool) {
    let Some(c) = client(title) else { return };
    let floating = c["floating"].as_bool() == Some(true);
    if floating && c["pinned"].as_bool() != Some(pinned) {
        batch(&[format!("dispatch pin address:{}", c["address"].as_str().unwrap_or_default())]);
    }
}

/// Resize keeping the bottom-centre point fixed, so the avatar stays standing.
pub fn resize_keep_bottom(title: &str, w: u32, h: u32) {
    let Some(c) = client(title) else { return };
    let (Some(x), Some(y), Some(ow), Some(oh)) =
        (c["at"][0].as_i64(), c["at"][1].as_i64(), c["size"][0].as_i64(), c["size"][1].as_i64())
    else {
        return;
    };
    let (w, h) = (i64::from(w), i64::from(h));
    let nx = x + (ow - w) / 2;
    let ny = y + (oh - h);
    let win = format!("address:{}", c["address"].as_str().unwrap_or_default());
    batch(&[
        format!("dispatch resizewindowpixel exact {w} {h},{win}"),
        format!("dispatch movewindowpixel exact {nx} {ny},{win}"),
    ]);
}

fn hyprctl(args: &[&str]) -> Result<String, String> {
    let out = Command::new("hyprctl").args(args).output().map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).into_owned());
    }
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

fn batch(cmds: &[String]) {
    if let Err(e) = hyprctl(&["--batch", &cmds.join(" ; ")]) {
        eprintln!("[eyecandy] hyprland: {e}");
    }
}

fn json(args: &[&str]) -> Option<Value> {
    serde_json::from_str(&hyprctl(args).ok()?).ok()
}

fn client(title: &str) -> Option<Value> {
    let pid = u64::from(std::process::id());
    json(&["clients", "-j"])?
        .as_array()?
        .iter()
        .find(|c| c["pid"].as_u64() == Some(pid) && c["title"].as_str() == Some(title))
        .cloned()
}

fn wait_for(title: &str, timeout: Duration) -> Option<String> {
    let start = Instant::now();
    while start.elapsed() < timeout {
        if let Some(addr) = client(title).and_then(|c| c["address"].as_str().map(str::to_owned)) {
            return Some(addr);
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    None
}

/// Bottom-right corner of the focused monitor, in layout pixels.
fn bottom_right(w: u32, h: u32) -> Option<(i64, i64)> {
    let monitors = json(&["monitors", "-j"])?;
    let m = monitors.as_array()?.iter().find(|m| m["focused"].as_bool() == Some(true))?;
    let scale = m["scale"].as_f64().unwrap_or(1.0);
    let mw = (m["width"].as_f64()? / scale) as i64;
    let mh = (m["height"].as_f64()? / scale) as i64;
    let x = m["x"].as_i64()? + mw - i64::from(w) - MARGIN;
    let y = m["y"].as_i64()? + mh - i64::from(h) - MARGIN;
    Some((x, y))
}

/// Hyprland's request socket. Talking to it directly costs ~0.02 ms per request,
/// cheap enough to poll the cursor at 30 Hz (spawning hyprctl would not be).
fn socket_path() -> Option<PathBuf> {
    let sig = std::env::var_os("HYPRLAND_INSTANCE_SIGNATURE")?;
    let runtime = std::env::var_os("XDG_RUNTIME_DIR").map(PathBuf::from);
    [runtime.map(|r| r.join("hypr")), Some(PathBuf::from("/tmp/hypr"))]
        .into_iter()
        .flatten()
        .map(|base| base.join(&sig).join(".socket.sock"))
        .find(|p| p.exists())
}

fn socket_request(cmd: &str) -> Option<String> {
    let mut stream = UnixStream::connect(socket_path()?).ok()?;
    stream.set_read_timeout(Some(Duration::from_millis(200))).ok()?;
    stream.write_all(cmd.as_bytes()).ok()?;
    let mut out = String::new();
    stream.read_to_string(&mut out).ok()?;
    Some(out)
}

/// Global cursor position in layout pixels. Unlike X11 queries through XWayland,
/// this keeps working while the cursor is over native Wayland windows.
pub fn cursor_pos() -> Option<(f64, f64)> {
    let reply = socket_request("cursorpos")?;
    let (x, y) = reply.trim().split_once(',')?;
    Some((x.trim().parse().ok()?, y.trim().parse().ok()?))
}

/// Top-left of one of our windows, in layout pixels.
pub fn window_origin(title: &str) -> Option<(f64, f64)> {
    let pid = u64::from(std::process::id());
    let clients: Value = serde_json::from_str(&socket_request("j/clients")?).ok()?;
    let c = clients
        .as_array()?
        .iter()
        .find(|c| c["pid"].as_u64() == Some(pid) && c["title"].as_str() == Some(title))?;
    Some((c["at"][0].as_f64()?, c["at"][1].as_f64()?))
}

/// Runs a dispatcher through the socket (no hyprctl process).
fn dispatch(args: &str) -> bool {
    socket_request(&format!("dispatch {args}")).is_some_and(|r| r.trim() == "ok")
}

fn clients() -> Vec<Value> {
    socket_request("j/clients")
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .and_then(|v| v.as_array().cloned())
        .unwrap_or_default()
}

/// Something she can sit on: the top edge of a window, or the bottom of the screen.
#[derive(Clone, Debug)]
pub struct Surface {
    /// `None` = the screen's bottom edge.
    pub address: Option<String>,
    /// Layout-pixel y of the edge.
    pub top: f64,
}

/// Finds the surface whose top edge is nearest to `(x, y)` (layout px) within
/// `[y - up, y + down]`, among visible windows on the active workspace that are
/// not ours, plus the focused monitor's bottom edge.
pub fn find_surface(x: f64, y: f64, up: f64, down: f64) -> Option<Surface> {
    let pid = u64::from(std::process::id());
    let ws: Value = serde_json::from_str(&socket_request("j/activeworkspace")?).ok()?;
    let ws_id = ws["id"].as_i64()?;
    let in_range = |top: f64| top >= y - up && top <= y + down;
    let mut best: Option<Surface> = None;
    let mut consider = |s: Surface| {
        let better = best.as_ref().is_none_or(|b| (s.top - y).abs() < (b.top - y).abs());
        if better {
            best = Some(s);
        }
    };
    for c in clients() {
        let ours = c["pid"].as_u64() == Some(pid);
        let visible = c["mapped"].as_bool() == Some(true) && c["hidden"].as_bool() != Some(true);
        let fullscreen = c["fullscreen"].as_i64().unwrap_or(0) != 0 || c["fullscreen"].as_bool() == Some(true);
        if ours || !visible || fullscreen || c["workspace"]["id"].as_i64() != Some(ws_id) {
            continue;
        }
        let (Some(cx), Some(cy), Some(cw)) = (c["at"][0].as_f64(), c["at"][1].as_f64(), c["size"][0].as_f64()) else {
            continue;
        };
        if x >= cx + 8.0 && x <= cx + cw - 8.0 && in_range(cy) {
            consider(Surface { address: c["address"].as_str().map(str::to_owned), top: cy });
        }
    }
    let monitors: Value = serde_json::from_str(&socket_request("j/monitors")?).ok()?;
    if let Some(m) = monitors.as_array()?.iter().find(|m| m["focused"].as_bool() == Some(true)) {
        let scale = m["scale"].as_f64().unwrap_or(1.0);
        let bottom = m["y"].as_f64()? + m["height"].as_f64()? / scale;
        if in_range(bottom) {
            consider(Surface { address: None, top: bottom });
        }
    }
    best
}

/// Moves one of our windows so its top-left is at `(x, y)` layout px.
pub fn move_window(title: &str, x: f64, y: f64) -> bool {
    let Some(c) = client(title) else { return false };
    let addr = c["address"].as_str().unwrap_or_default();
    dispatch(&format!("movewindowpixel exact {} {},address:{addr}", x.round(), y.round()))
}

/// Where a window is now: `(x, y, workspace id)`, or `None` if it is gone.
pub fn window_state(address: &str) -> Option<(f64, f64, i64)> {
    clients().into_iter().find(|c| c["address"].as_str() == Some(address)).and_then(|c| {
        Some((c["at"][0].as_f64()?, c["at"][1].as_f64()?, c["workspace"]["id"].as_i64()?))
    })
}

pub fn active_workspace() -> Option<i64> {
    serde_json::from_str::<Value>(&socket_request("j/activeworkspace")?).ok()?["id"].as_i64()
}

/// Our window's rect and the focused monitor's rect, in layout pixels:
/// `(x, y, w, h, mon_x, mon_y, mon_w, mon_h)`.
pub fn geometry(title: &str) -> Option<[f64; 8]> {
    let pid = u64::from(std::process::id());
    let c = clients()
        .into_iter()
        .find(|c| c["pid"].as_u64() == Some(pid) && c["title"].as_str() == Some(title))?;
    let monitors: Value = serde_json::from_str(&socket_request("j/monitors")?).ok()?;
    let m = monitors.as_array()?.iter().find(|m| m["focused"].as_bool() == Some(true))?;
    let scale = m["scale"].as_f64().unwrap_or(1.0);
    Some([
        c["at"][0].as_f64()?,
        c["at"][1].as_f64()?,
        c["size"][0].as_f64()?,
        c["size"][1].as_f64()?,
        m["x"].as_f64()?,
        m["y"].as_f64()?,
        m["width"].as_f64()? / scale,
        m["height"].as_f64()? / scale,
    ])
}
