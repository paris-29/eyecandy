// Hide the console window on Windows release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod agent;
mod characters;
mod cursor;
mod models;
mod perch;
mod planner;
mod platform;
mod settings;
mod windows;

use std::sync::Mutex;

use settings::SettingsState;
use tauri::Manager;

fn main() {
    let saved = settings::load();
    platform::prepare_env(&saved.gpu);

    tauri::Builder::default()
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
        ])
        .setup(move |app| {
            windows::setup_avatar(app.handle(), &saved);
            windows::setup_tray(app.handle());
            cursor::spawn_feed(app.handle().clone());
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
