mod commands;
mod db;
mod error;
mod models;
mod services;
mod state;

use std::sync::Arc;

use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Manager, WindowEvent};

use services::autopilot::AutopilotManager;
use services::monitor::Monitor;
use services::paths::AppPaths;
use services::terminal::TerminalManager;
use state::AppState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
fn show_main_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let paths = AppPaths::init(app.handle())?;
            services::logging::init(&paths)?;
            log::info!("TagOS Studio starting; data directory: {}", paths.data_dir.display());
            let db = Arc::new(db::Db::open(&paths.database_path())?);
            db.with(|conn| db::terminal::mark_stale_sessions(conn))?;
            let monitor = Monitor::start();
            let terminal = TerminalManager::new(app.handle().clone(), db.clone());
            let autopilot = AutopilotManager::new(app.handle().clone(), db.clone());
            autopilot.reconcile_interrupted()?;
            app.manage(AppState {
                paths,
                db,
                monitor,
                terminal,
                autopilot,
                ai: services::ai::AiRuntime::default(),
                started_at: std::time::Instant::now(),
            });

            // The tray icon keeps TagOS reachable after the window is closed.
            let open_item = MenuItem::with_id(app, "open", "Open TagOS Studio", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "Quit TagOS Studio", true, None::<&str>)?;
            let tray_menu = Menu::with_items(app, &[&open_item, &quit_item])?;
            if let Some(icon) = app.default_window_icon().cloned() {
                TrayIconBuilder::with_id("main")
                    .icon(icon)
                    .tooltip("TagOS Studio - running in the background")
                    .menu(&tray_menu)
                    .show_menu_on_left_click(false)
                    .on_menu_event(|app, event| match event.id.as_ref() {
                        "open" => show_main_window(app),
                        "quit" => app.exit(0),
                        _ => {}
                    })
                    .on_tray_icon_event(|tray, event| {
                        if let TrayIconEvent::Click {
                            button: MouseButton::Left,
                            button_state: MouseButtonState::Up,
                            ..
                        } = event
                        {
                            show_main_window(tray.app_handle());
                        }
                    })
                    .build(app)?;
            }
            log::info!("TagOS Studio initialized");
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::system::app_info,
            commands::system::storage_info,
            commands::system::get_settings,
            commands::system::set_settings,
            commands::system::get_logs,
            commands::system::create_backup,
            commands::system::restore_backup,
            commands::system::relocate_storage,
            commands::system::system_snapshot,
            commands::system::list_processes,
            commands::system::kill_process,
            commands::system::open_data_dir,
            commands::projects::list_projects,
            commands::projects::get_project,
            commands::projects::add_project,
            commands::projects::refresh_project,
            commands::projects::remove_project,
            commands::projects::set_project_status,
            commands::projects::scan_projects,
            commands::projects::set_scan_directories,
            commands::projects::get_dashboard,
            commands::projects::list_project_commands,
            commands::projects::add_project_command,
            commands::projects::delete_project_command,
            commands::projects::command_history,
            commands::projects::list_saved_commands,
            commands::projects::add_saved_command,
            commands::projects::delete_saved_command,
            commands::projects::git_status,
            commands::projects::git_diff,
            commands::projects::git_suggest_commit,
            commands::projects::git_commit,
            commands::projects::git_push,
            commands::projects::git_release_notes,
            commands::projects::list_notes,
            commands::projects::create_note,
            commands::projects::update_note,
            commands::projects::delete_note,
            commands::projects::note_counts,
            commands::terminal::start_terminal,
            commands::terminal::terminal_write,
            commands::terminal::terminal_run_command,
            commands::terminal::terminal_resize,
            commands::terminal::terminal_kill,
            commands::terminal::list_terminals,
            commands::terminal::terminal_buffer,
            commands::ai::list_providers,
            commands::ai::create_provider,
            commands::ai::update_provider,
            commands::ai::delete_provider,
            commands::ai::test_provider,
            commands::ai::refresh_models,
            commands::ai::list_models,
            commands::ai::list_conversations,
            commands::ai::conversation_messages,
            commands::ai::rename_conversation,
            commands::ai::delete_conversation,
            commands::ai::ai_chat,
            commands::ai::ai_cancel,
            commands::ai::set_github_token,
            commands::ai::clear_github_token,
            commands::ai::github_token_status,
            commands::autopilot::create_autopilot_plan,
            commands::autopilot::approve_autopilot_task,
            commands::autopilot::cancel_autopilot_task,
            commands::autopilot::list_autopilot_tasks,
            commands::autopilot::get_autopilot_task,
            commands::autopilot::autopilot_logs,
            commands::autopilot::delete_autopilot_task,
            commands::releases::list_releases,
            commands::releases::create_release,
            commands::releases::update_release_status,
            commands::releases::delete_release,
            commands::releases::create_github_draft_release,
        ])
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() != "main" {
                    return;
                }
                let close_to_tray = window
                    .app_handle()
                    .try_state::<AppState>()
                    .and_then(|state| {
                        state
                            .db
                            .with(|conn| db::settings::get(conn, db::settings::KEY_CLOSE_TO_TRAY))
                            .ok()
                            .flatten()
                    })
                    .and_then(|value| value.as_bool())
                    .unwrap_or(true);
                let tray_available = window.app_handle().tray_by_id("main").is_some();
                if close_to_tray && tray_available {
                    api.prevent_close();
                    let _ = window.hide();
                    log::info!("Main window hidden; TagOS Studio keeps running in the tray");
                }
            }
        });
    let app = builder
        .build(tauri::generate_context!())
        .expect("failed to build TagOS Studio");
    app.run(|handle, event| {
        if matches!(event, tauri::RunEvent::Exit) {
            if let Some(state) = handle.try_state::<AppState>() {
                state.ai.cancel_all();
                state.terminal.terminate_all();
            }
        }
    });
}