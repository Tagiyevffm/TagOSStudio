use tauri::State;

use crate::commands::ensure_confirmed;
use crate::db::{self, settings};
use crate::error::{AppError, AppResult};
use crate::models::{DevelopmentTask, TaskLogEntry};
use crate::state::AppState;

#[tauri::command]
pub fn create_autopilot_plan(
    state: State<'_, AppState>,
    project_id: String,
    task_type: String,
    custom_command: Option<String>,
    timeout_secs: Option<u64>,
) -> AppResult<DevelopmentTask> {
    let configured = state.db.with(|conn| {
        Ok(settings::get_u64(conn, settings::KEY_AUTOPILOT_TIMEOUT, 600))
    })?;
    let timeout = timeout_secs.unwrap_or(configured).clamp(30, 1800);
    state.autopilot.create_plan(
        &project_id,
        &task_type,
        custom_command.as_deref(),
        timeout,
    )
}

#[tauri::command]
pub fn approve_autopilot_task(state: State<'_, AppState>, task_id: String, confirmed: bool) -> AppResult<()> {
    ensure_confirmed(confirmed, "Running an Autopilot plan")?;
    state.autopilot.approve_and_run(&task_id)
}

#[tauri::command]
pub fn cancel_autopilot_task(state: State<'_, AppState>, task_id: String) -> AppResult<()> {
    state.autopilot.cancel(&task_id)
}

#[tauri::command]
pub fn list_autopilot_tasks(state: State<'_, AppState>, project_id: Option<String>, limit: Option<usize>) -> AppResult<Vec<DevelopmentTask>> {
    state.db.with(|conn| {
        db::tasks::list(conn, project_id.as_deref(), limit.unwrap_or(50).clamp(1, 200))
    })
}

#[tauri::command]
pub fn get_autopilot_task(state: State<'_, AppState>, id: String) -> AppResult<DevelopmentTask> {
    state.db.with(|conn| db::tasks::get(conn, &id))
}

#[tauri::command]
pub fn autopilot_logs(state: State<'_, AppState>, task_id: String, limit: Option<usize>) -> AppResult<Vec<TaskLogEntry>> {
    state.db.with(|conn| db::tasks::logs(conn, &task_id, limit.unwrap_or(500).clamp(1, 2000)))
}

#[tauri::command]
pub fn delete_autopilot_task(state: State<'_, AppState>, id: String, confirmed: bool) -> AppResult<()> {
    ensure_confirmed(confirmed, "Deleting an Autopilot task")?;
    if state.autopilot.is_running(&id) {
        return Err(AppError::validation("Cancel the running task before deleting it"));
    }
    state.db.with(|conn| db::tasks::delete(conn, &id))
}
