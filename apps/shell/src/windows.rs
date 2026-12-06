//! The avatar window's OS-level behaviour (size, on-top, workspaces), the settings
//! window, the tray icon, and small app-level commands.

use serde::Serialize;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, WebviewUrl, WebviewWindowBuilder};

use crate::platform;
use crate::settings::Settings;

pub const AVATAR: &str = "avatar";
pub const AVATAR_TITLE: &str = "Eyecandy";
pub const SETTINGS: &str = "settings";
pub const SETTINGS_TITLE: &str = "Eyecandy Settings";
pub const PLANNER: &str = "planner";
pub const PLANNER_TITLE: &str = "Eyecandy Planner";
const PLANNER_SIZE: (u32, u32) = (440, 640);
const BASE_SIZE: (f64, f64) = (400.0, 600.0);
const SETTINGS_SIZE: (u32, u32) = (500, 760);

/// The side table needs room beside her, so the window grows sideways.
const TABLE_EXTRA_WIDTH: f64 = 260.0;
/// Coding mode puts the holographic display beside her.
const CODING_EXTRA_WIDTH: f64 = 460.0;
/// Chat mode puts a narrower chat panel beside her.
const CHAT_EXTRA_WIDTH: f64 = 380.0;

fn avatar_size(s: &Settings) -> (u32, u32) {
    let extra = if s.coding_mode {
        CODING_EXTRA_WIDTH
    } else if s.chat_mode {
        CHAT_EXTRA_WIDTH
    } else if s.couch && s.side_table {
        TABLE_EXTRA_WIDTH
    } else {
        0.0
    };
    (((BASE_SIZE.0 + extra) * s.scale).round() as u32, (BASE_SIZE.1 * s.scale).round() as u32)
}

fn hyprland() -> bool {
    #[cfg(target_os = "linux")]
    return platform::hyprland::detected();
    #[cfg(not(target_os = "linux"))]
    false
}

/// First-time setup of the avatar window from saved settings.
pub fn setup_avatar(app: &AppHandle, s: &Settings) {
    let Some(win) = app.get_webview_window(AVATAR) else { return };
    let (w, h) = avatar_size(s);
    let _ = win.set_size(LogicalSize::new(w, h));
    let _ = win.set_always_on_top(s.always_on_top);
    let _ = win.set_visible_on_all_workspaces(s.all_workspaces);
    #[cfg(target_os = "linux")]
    if hyprland() {
        platform::hyprland::setup_avatar(AVATAR_TITLE, (w, h), s.all_workspaces);
    }
}

/// Applies the window-related parts of a settings change.
pub fn apply_settings(app: &AppHandle, s: &Settings, prev: Option<&Settings>) {
    let Some(win) = app.get_webview_window(AVATAR) else { return };
    let changed = |f: fn(&Settings) -> bool| prev.is_none_or(|p| f(p) != f(s));

    if changed(|x| x.always_on_top) {
        let _ = win.set_always_on_top(s.always_on_top);
    }
    if changed(|x| x.all_workspaces) {
        let _ = win.set_visible_on_all_workspaces(s.all_workspaces);
        #[cfg(target_os = "linux")]
        if hyprland() {
            platform::hyprland::set_pinned(AVATAR_TITLE, s.all_workspaces);
        }
    }
    if prev.is_none_or(|p| avatar_size(p) != avatar_size(s)) {
        let (w, h) = avatar_size(s);
        resize_keep_bottom(&win, w, h);
    }
}

fn resize_keep_bottom(win: &tauri::WebviewWindow, w: u32, h: u32) {
    #[cfg(target_os = "linux")]
    if hyprland() {
        let _ = win.set_size(LogicalSize::new(w, h));
        platform::hyprland::resize_keep_bottom(AVATAR_TITLE, w, h);
        return;
    }
    let (Ok(pos), Ok(old), Ok(scale)) = (win.outer_position(), win.outer_size(), win.scale_factor()) else {
        return;
    };
    let _ = win.set_size(LogicalSize::new(w, h));
    let (nw, nh) = (f64::from(w) * scale, f64::from(h) * scale);
    let x = f64::from(pos.x) + (f64::from(old.width) - nw) / 2.0;
    let y = f64::from(pos.y) + (f64::from(old.height) - nh);
    let _ = win.set_position(PhysicalPosition::new(x.round() as i32, y.round() as i32));
}

pub fn open_settings_window(app: &AppHandle) {
    if let Some(w) = app.get_webview_window(SETTINGS) {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
        #[cfg(target_os = "linux")]
        if hyprland() {
            platform::hyprland::setup_dialog(SETTINGS_TITLE, SETTINGS_SIZE);
        }
        return;
    }
    let built = WebviewWindowBuilder::new(app, SETTINGS, WebviewUrl::App("settings.html".into()))
        .title(SETTINGS_TITLE)
        .inner_size(f64::from(SETTINGS_SIZE.0), f64::from(SETTINGS_SIZE.1))
        .min_inner_size(420.0, 480.0)
        .resizable(true)
        .build();
    match built {
        Ok(_) => {
            #[cfg(target_os = "linux")]
            if hyprland() {
                platform::hyprland::setup_dialog(SETTINGS_TITLE, SETTINGS_SIZE);
            }
        }
        Err(e) => eprintln!("[eyecandy] could not open settings: {e}"),
    }
}

fn toggle_avatar(app: &AppHandle) {
    let Some(win) = app.get_webview_window(AVATAR) else { return };
    if win.is_visible().unwrap_or(true) {
        // Let the renderer play its pop-out first.
        let _ = win.emit("avatar-hide", ());
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(260));
            let _ = win.hide();
        });
    } else {
        let _ = win.show();
        let _ = win.emit("avatar-show", ());
        // A re-mapped X11 window is tiled again by Hyprland; redo the setup.
        let s = app.state::<crate::settings::SettingsState>().0.lock().unwrap().clone();
        setup_avatar(app, &s);
    }
}

/// Tray icon with Settings, Show/hide and Quit. Failure is not fatal: the
/// right-click menu on the avatar offers the same actions.
pub fn setup_tray(app: &AppHandle) {
    let build = || -> tauri::Result<()> {
        let settings = MenuItem::with_id(app, "settings", "Settings…", true, None::<&str>)?;
        let toggle = MenuItem::with_id(app, "toggle", "Show / hide avatar", true, None::<&str>)?;
        let sep = PredefinedMenuItem::separator(app)?;
        let quit = MenuItem::with_id(app, "quit", "Quit Eyecandy", true, None::<&str>)?;
        let menu = Menu::with_items(app, &[&settings, &toggle, &sep, &quit])?;
        let mut tray = TrayIconBuilder::with_id("main")
            .tooltip("Eyecandy")
            .menu(&menu)
            .on_menu_event(|app, event| match event.id().as_ref() {
                "settings" => open_settings_window(app),
                "toggle" => toggle_avatar(app),
                "quit" => app.exit(0),
                _ => {}
            });
        if let Some(icon) = app.default_window_icon() {
            tray = tray.icon(icon.clone());
        }
        tray.build(app)?;
        Ok(())
    };
    if let Err(e) = build() {
        eprintln!("[eyecandy] tray icon unavailable: {e}");
    }
}

/// Opens the Planner (to-dos, reminders, timers), optionally on a tab.
#[tauri::command]
pub async fn open_planner(app: AppHandle, tab: Option<String>) {
    let tab = tab.filter(|t| matches!(t.as_str(), "todo" | "reminders" | "timer")).unwrap_or_else(|| "todo".into());
    if let Some(w) = app.get_webview_window(PLANNER) {
        let _ = w.emit("planner-tab", &tab);
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
        #[cfg(target_os = "linux")]
        if hyprland() {
            platform::hyprland::setup_dialog(PLANNER_TITLE, PLANNER_SIZE);
        }
        return;
    }
    let url = WebviewUrl::App(format!("planner.html?tab={tab}").into());
    let built = WebviewWindowBuilder::new(&app, PLANNER, url)
        .title(PLANNER_TITLE)
        .inner_size(f64::from(PLANNER_SIZE.0), f64::from(PLANNER_SIZE.1))
        .min_inner_size(360.0, 420.0)
        .build();
    match built {
        Ok(_) => {
            #[cfg(target_os = "linux")]
            if hyprland() {
                platform::hyprland::setup_dialog(PLANNER_TITLE, PLANNER_SIZE);
            }
        }
        Err(e) => eprintln!("[eyecandy] could not open the planner: {e}"),
    }
}

#[tauri::command]
pub async fn open_settings(app: AppHandle) {
    open_settings_window(&app);
}

/// Hides the avatar (pop-out first); the tray's "Show / hide avatar" brings her back.
#[tauri::command]
pub fn hide_avatar(app: AppHandle) {
    if app.get_webview_window(AVATAR).is_some_and(|w| w.is_visible().unwrap_or(false)) {
        toggle_avatar(&app);
    }
}

#[tauri::command]
pub fn quit_app(app: AppHandle) {
    app.exit(0);
}

#[tauri::command]
pub fn restart_app(app: AppHandle) {
    app.restart();
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GpuInfo {
    label: String,
    nvidia_present: bool,
}

/// What the webview renders on (WebKit masks the real WebGL renderer string).
#[tauri::command]
pub fn gpu_info() -> GpuInfo {
    GpuInfo { label: platform::gpu_label(), nvidia_present: platform::nvidia_present() }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Geometry {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    mon_x: f64,
    mon_y: f64,
    mon_w: f64,
    mon_h: f64,
}

/// The avatar window's rect and its monitor's rect (layout / logical px), for strolling.
#[tauri::command]
pub fn avatar_geometry(app: AppHandle) -> Option<Geometry> {
    #[cfg(target_os = "linux")]
    if hyprland() {
        let g = platform::hyprland::geometry(AVATAR_TITLE)?;
        return Some(Geometry { x: g[0], y: g[1], w: g[2], h: g[3], mon_x: g[4], mon_y: g[5], mon_w: g[6], mon_h: g[7] });
    }
    let win = app.get_webview_window(AVATAR)?;
    let scale = win.scale_factor().ok()?;
    let pos = win.outer_position().ok()?.to_logical::<f64>(scale);
    let size = win.outer_size().ok()?.to_logical::<f64>(scale);
    let mon = win.current_monitor().ok()??;
    let mpos = mon.position().to_logical::<f64>(scale);
    let msize = mon.size().to_logical::<f64>(scale);
    Some(Geometry { x: pos.x, y: pos.y, w: size.width, h: size.height, mon_x: mpos.x, mon_y: mpos.y, mon_w: msize.width, mon_h: msize.height })
}

/// Moves the avatar window's top-left to (x, y) in layout / logical px.
#[tauri::command]
pub fn avatar_move_to(app: AppHandle, x: f64, y: f64) {
    #[cfg(target_os = "linux")]
    if hyprland() {
        platform::hyprland::move_window(AVATAR_TITLE, x, y);
        return;
    }
    if let Some(win) = app.get_webview_window(AVATAR) {
        let _ = win.set_position(tauri::LogicalPosition::new(x, y));
    }
}
