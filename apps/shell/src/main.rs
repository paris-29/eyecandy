// Hide the console window on Windows release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod agent;
mod characters;
mod cursor;
mod media;
mod memory;
mod models;
mod perch;
mod planner;
mod secrets;
mod platform;
mod settings;
mod windows;

use std::sync::Mutex;

use settings::SettingsState;
use tauri::Emitter;
use tauri::Manager;

fn main() {
    let saved = settings::load();
    platform::prepare_env(&saved.gpu);

    tauri::Builder::default()
        // One Eyecandy at a time: starting it again (e.g. from the app launcher) opens Settings.
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            // `eyecandy --talk` (bind it to a hotkey or a headset button): she listens.
            // `eyecandy --hush`: she stops talking. Anything else opens Settings.
            if args.iter().any(|a| a == "--talk") {
                let _ = app.emit("avatar-talk", ());
            } else if args.iter().any(|a| a == "--hush") {
                let _ = app.emit("avatar-hush", ());
            } else {
                windows::open_settings_window(app)
            }
        }))
        .plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, None))
        .manage(SettingsState(Mutex::new(saved.clone())))
        .manage(perch::PerchState::default())
        .manage(agent::AgentState::default())
        .invoke_handler(tauri::generate_handler![
            settings::get_settings,
            settings::update_settings,
            models::list_models,
            models::import_model,
            models::read_model,
            models::delete_model,
            characters::list_user_characters,
            characters::save_character,
            characters::delete_character,
            perch::perch,
            perch::unperch,
            agent::agent_send,
            agent::agent_stop,
            windows::open_settings,
            windows::quit_app,
            windows::hide_avatar,
            windows::open_planner,
            planner::get_planner,
            planner::save_planner,
            planner::notify,
            windows::restart_app,
            windows::gpu_info,
            windows::avatar_geometry,
            windows::avatar_move_to,
            media::get_media,
            perch::perch_targets,
            windows::open_chat,
            windows::close_chat,
            windows::raise_chat,
            windows::chat_maximize,
            secrets::set_api_key,
            secrets::has_api_key,
            secrets::set_secret,
            secrets::secret_names,
            memory::get_memory,
            memory::save_memory,
            windows::open_setup,
        ])
        .setup(move |app| {
            windows::setup_avatar(app.handle(), &saved);
            windows::setup_tray(app.handle());
            cursor::spawn_feed(app.handle().clone());
            media::spawn_watch(app.handle().clone());
            // First run: the setup window (character, brain, options).
            if !saved.setup_done {
                let app = app.handle().clone();
                tauri::async_runtime::spawn(async move { windows::open_setup(app, None).await });
            }
            // `eyecandy --settings` opens the settings window at launch.
            if std::env::args().any(|a| a == "--settings") {
                windows::open_settings_window(app.handle());
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building Eyecandy")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                if let Some(state) = app.try_state::<agent::AgentState>() {
                    agent::stop(&state);
                }
            }
        });
}
