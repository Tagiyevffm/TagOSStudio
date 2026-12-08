use std::path::PathBuf;

use tauri::State;

use crate::commands::project_by_id;
use crate::db::settings;
use crate::error::{AppError, AppResult};
use crate::models::{TerminalInfo, TerminalStartResult};
use crate::state::AppState;

#[tauri::command]
pub fn start_terminal(
    state: State<'_, AppState>,
    project_id: Option<String>,
    cwd: Option<String>,
    shell: Option<String>,
    title: Option<String>,
) -> AppResult<TerminalStartResult> {
    let (directory, resolved_title) = if let Some(project_id) = &project_id {
        let project = project_by_id(&state, project_id)?;
        let title = title.unwrap_or_else(|| project.name.clone());
        (PathBuf::from(project.path), title)
    } else {
        let directory = match cwd {
            Some(value) if !value.trim().is_empty() => PathBuf::from(value.trim()),
            _ => dirs::home_dir()
                .ok_or_else(|| AppError::validation("Could not resolve a home directory"))?,
        };
        let title = title.unwrap_or_else(|| "Terminal".to_string());
        (directory, title)
    };
    if !directory.is_dir() {
        return Err(AppError::validation(format!(
            "Terminal directory does not exist: {}",
            directory.display()
        )));
    }
    let default_shell = state
        .db
        .with(|conn| settings::get(conn, settings::KEY_DEFAULT_SHELL))?
        .and_then(|value| value.as_str().map(str::to_string));
    state
        .terminal
        .start(&directory, shell.or(default_shell).as_deref(), project_id.as_deref(), &resolved_title)
}

#[tauri::command]
pub fn terminal_write(state: State<'_, AppState>, id: String, data: String) -> AppResult<()> {
    state.terminal.write(&id, &data)
}

#[tauri::command]
pub fn terminal_run_command(state: State<'_, AppState>, id: String, command: String) -> AppResult<()> {
    state.terminal.run_command(&id, &command)
}

#[tauri::command]
pub fn terminal_resize(state: State<'_, AppState>, id: String, rows: u16, cols: u16) -> AppResult<()> {
    state.terminal.resize(&id, rows, cols)
}

#[tauri::command]
pub fn terminal_kill(state: State<'_, AppState>, id: String) -> AppResult<()> {
    state.terminal.kill(&id)
}

#[tauri::command]
pub fn list_terminals(state: State<'_, AppState>) -> Vec<TerminalInfo> {
    state.terminal.list()
}

#[tauri::command]
pub fn terminal_buffer(state: State<'_, AppState>, id: String, limit: Option<usize>) -> AppResult<String> {
    let buffer = state.terminal.buffer(&id)?;
    let limit = limit.unwrap_or(200_000).clamp(1000, 500_000);
    if buffer.len() <= limit {
        return Ok(buffer);
    }
    let mut cut = buffer.len() - limit;
    while !buffer.is_char_boundary(cut) {
        cut += 1;
    }
    Ok(buffer[cut..].to_string())
}
