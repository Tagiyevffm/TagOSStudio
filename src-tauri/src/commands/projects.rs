use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::State;

use crate::commands::{ensure_confirmed, project_by_id};
use crate::db::{self, settings};
use crate::error::{AppError, AppResult};
use crate::models::{
    CommandHistoryEntry, DashboardSummary, GitStatus, Note, Project, ProjectCommand, SavedCommand,
    ScanCandidate,
};
use crate::services::{detector, git};
use crate::state::AppState;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanResult {
    pub candidates: Vec<ScanCandidate>,
    pub warnings: Vec<String>,
    pub roots: Vec<String>,
    pub scanned_at: String,
}

#[tauri::command]
pub fn list_projects(state: State<'_, AppState>) -> AppResult<Vec<Project>> {
    state.db.with(db::projects::list)
}

#[tauri::command]
pub fn get_project(state: State<'_, AppState>, id: String) -> AppResult<Project> {
    project_by_id(&state, &id)
}

#[tauri::command]
pub async fn add_project(state: State<'_, AppState>, path: String) -> AppResult<Project> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let requested = PathBuf::from(path.trim());
        if !requested.is_dir() {
            return Err(AppError::validation("Select an existing project directory"));
        }
        let canonical = requested
            .canonicalize()
            .map_err(|e| AppError::validation(format!("Cannot open that directory: {e}")))?;
        if canonical.parent().is_none() {
            return Err(AppError::validation("A drive root cannot be added as a project"));
        }
        let display = detector::normalize_display_path(&canonical);
        let detection = detector::detect(&canonical)?;
        let project = db.with(|conn| db::projects::upsert(conn, &display, &detection))?;
        db.with(|conn| db::projects::touch(conn, &project.id))?;
        log::info!("project added: {} ({})", project.name, project.path);
        db.with(|conn| db::projects::get(conn, &project.id))
    })
    .await
    .map_err(|e| AppError::message(format!("Project import failed: {e}")))?
}

#[tauri::command]
pub async fn refresh_project(state: State<'_, AppState>, id: String) -> AppResult<Project> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let project = db.with(|conn| db::projects::get(conn, &id))?;
        let path = PathBuf::from(&project.path);
        if !path.is_dir() {
            return Err(AppError::validation(format!(
                "Project directory is unavailable: {}",
                project.path
            )));
        }
        let detection = detector::detect(&path)?;
        let refreshed = db.with(|conn| db::projects::upsert(conn, &project.path, &detection))?;
        Ok(refreshed)
    })
    .await
    .map_err(|e| AppError::message(format!("Project refresh failed: {e}")))?
}

#[tauri::command]
pub fn remove_project(state: State<'_, AppState>, id: String, confirmed: bool) -> AppResult<String> {
    ensure_confirmed(confirmed, "Removing a project")?;
    let project = project_by_id(&state, &id)?;
    state.db.with(|conn| db::projects::remove(conn, &id))?;
    log::info!("project removed from workspace: {}", project.name);
    Ok(format!(
        "{} was removed from TagOS Studio. Files on disk were not touched.",
        project.name
    ))
}

#[tauri::command]
pub fn set_project_status(state: State<'_, AppState>, id: String, status: String) -> AppResult<()> {
    state.db.with(|conn| db::projects::set_status(conn, &id, &status))
}

#[tauri::command]
pub async fn scan_projects(state: State<'_, AppState>) -> AppResult<ScanResult> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let roots_value = db.with(|conn| settings::get(conn, settings::KEY_SCAN_DIRS))?;
        let roots: Vec<String> = roots_value
            .and_then(|v| serde_json::from_value(v).ok())
            .unwrap_or_default();
        let registered = db.with(db::projects::list)?;
        let registered_paths: Vec<String> = registered.into_iter().map(|p| p.path).collect();
        let (candidates, warnings) = detector::scan(&roots, &registered_paths)?;
        Ok(ScanResult {
            candidates,
            warnings,
            roots,
            scanned_at: db::now_iso(),
        })
    })
    .await
    .map_err(|e| AppError::message(format!("Project scan failed: {e}")))?
}

#[tauri::command]
pub fn set_scan_directories(state: State<'_, AppState>, directories: Vec<String>) -> AppResult<()> {
    if directories.len() > 12 {
        return Err(AppError::validation("At most 12 scan directories are supported"));
    }
    let mut normalized = Vec::new();
    for dir in directories {
        let path = PathBuf::from(dir.trim());
        if !path.is_dir() {
            return Err(AppError::validation(format!("Directory not found: {}", path.display())));
        }
        if !detector::is_safe_scan_root(&path) {
            return Err(AppError::validation(format!(
                "Scanning this location is not allowed: {}",
                path.display()
            )));
        }
        normalized.push(detector::normalize_display_path(&path));
    }
    normalized.sort();
    normalized.dedup();
    state.db.with(|conn| {
        settings::set(conn, settings::KEY_SCAN_DIRS, &serde_json::json!(normalized))
    })
}

#[tauri::command]
pub fn get_dashboard(state: State<'_, AppState>) -> AppResult<DashboardSummary> {
    state.db.with(db::projects::dashboard)
}

#[tauri::command]
pub fn list_project_commands(state: State<'_, AppState>, project_id: String) -> AppResult<Vec<ProjectCommand>> {
    state.db.with(|conn| db::projects::list_commands(conn, &project_id))
}

#[tauri::command]
pub fn add_project_command(
    state: State<'_, AppState>,
    project_id: String,
    label: String,
    command: String,
    cwd: Option<String>,
) -> AppResult<ProjectCommand> {
    db::validate_text(&label, "Label", 80)?;
    db::validate_text(&command, "Command", 4000)?;
    project_by_id(&state, &project_id)?;
    state.db.with(|conn| db::projects::add_command(conn, &project_id, label.trim(), command.trim(), cwd.as_deref()))
}

#[tauri::command]
pub fn delete_project_command(state: State<'_, AppState>, id: String, confirmed: bool) -> AppResult<()> {
    ensure_confirmed(confirmed, "Deleting a project command")?;
    state.db.with(|conn| db::projects::delete_command(conn, &id))
}

#[tauri::command]
pub fn command_history(state: State<'_, AppState>, project_id: Option<String>, limit: Option<usize>) -> AppResult<Vec<CommandHistoryEntry>> {
    state.db.with(|conn| db::projects::history(conn, limit.unwrap_or(100).clamp(1, 500), project_id.as_deref()))
}

#[tauri::command]
pub fn list_saved_commands(state: State<'_, AppState>, project_id: Option<String>, limit: Option<usize>) -> AppResult<Vec<SavedCommand>> {
    state.db.with(|conn| db::projects::list_saved_commands(conn, project_id.as_deref(), limit.unwrap_or(100).clamp(1, 500)))
}

#[tauri::command]
pub fn add_saved_command(
    state: State<'_, AppState>,
    project_id: Option<String>,
    label: String,
    command: String,
    cwd: Option<String>,
) -> AppResult<SavedCommand> {
    db::validate_text(&label, "Label", 80)?;
    db::validate_text(&command, "Command", 4000)?;
    if let Some(project_id) = &project_id {
        project_by_id(&state, project_id)?;
    }
    state.db.with(|conn| {
        db::projects::add_saved_command(conn, project_id.as_deref(), label.trim(), command.trim(), cwd.as_deref())
    })
}

#[tauri::command]
pub fn delete_saved_command(state: State<'_, AppState>, id: String, confirmed: bool) -> AppResult<()> {
    ensure_confirmed(confirmed, "Deleting a saved command")?;
    state.db.with(|conn| db::projects::delete_saved_command(conn, &id))
}

#[tauri::command]
pub async fn git_status(state: State<'_, AppState>, project_id: String) -> AppResult<GitStatus> {
    let project = project_by_id(&state, &project_id)?;
    tauri::async_runtime::spawn_blocking(move || {
        let path = PathBuf::from(&project.path);
        Ok(git::status(&path))
    })
    .await
    .map_err(|e| AppError::message(format!("Git status failed: {e}")))?
}

#[tauri::command]
pub async fn git_diff(state: State<'_, AppState>, project_id: String, staged: bool) -> AppResult<String> {
    let project = project_by_id(&state, &project_id)?;
    tauri::async_runtime::spawn_blocking(move || {
        git::diff(Path::new(&project.path), staged)
    })
    .await
    .map_err(|e| AppError::message(format!("Git diff failed: {e}")))?
}

#[tauri::command]
pub async fn git_suggest_commit(state: State<'_, AppState>, project_id: String) -> AppResult<String> {
    let project = project_by_id(&state, &project_id)?;
    tauri::async_runtime::spawn_blocking(move || {
        let status = git::status(Path::new(&project.path));
        if !status.is_repo {
            return Err(AppError::validation("This project is not a Git repository"));
        }
        Ok(git::suggest_commit_message(&project.name, &status))
    })
    .await
    .map_err(|e| AppError::message(format!("Could not suggest a commit message: {e}")))?
}

#[tauri::command]
pub async fn git_commit(
    state: State<'_, AppState>,
    project_id: String,
    files: Vec<String>,
    message: String,
    confirmed: bool,
) -> AppResult<String> {
    ensure_confirmed(confirmed, "Creating a Git commit")?;
    let project = project_by_id(&state, &project_id)?;
    let settings_map = state.db.with(settings::get_all)?;
    let name = settings_map
        .get(settings::KEY_GIT_AUTHOR_NAME)
        .and_then(|v| v.as_str())
        .unwrap_or_default()
        .to_string();
    let email = settings_map
        .get(settings::KEY_GIT_AUTHOR_EMAIL)
        .and_then(|v| v.as_str())
        .unwrap_or_default()
        .to_string();
    tauri::async_runtime::spawn_blocking(move || {
        let author = if name.trim().is_empty() && email.trim().is_empty() {
            None
        } else {
            Some((name.as_str(), email.as_str()))
        };
        git::commit(Path::new(&project.path), &files, &message, author)
    })
    .await
    .map_err(|e| AppError::message(format!("Git commit failed: {e}")))?
}

#[tauri::command]
pub async fn git_push(
    state: State<'_, AppState>,
    project_id: String,
    remote: Option<String>,
    confirmed: bool,
) -> AppResult<String> {
    ensure_confirmed(confirmed, "Pushing to a remote")?;
    let project = project_by_id(&state, &project_id)?;
    tauri::async_runtime::spawn_blocking(move || {
        let path = Path::new(&project.path);
        let branch = git::current_branch(path)
            .ok_or_else(|| AppError::validation("Could not determine the current branch"))?;
        let remote = remote.unwrap_or_else(|| "origin".to_string());
        git::push(path, &remote, &branch)
    })
    .await
    .map_err(|e| AppError::message(format!("Git push failed: {e}")))?
}

#[tauri::command]
pub async fn git_release_notes(state: State<'_, AppState>, project_id: String, version: String) -> AppResult<String> {
    let project = project_by_id(&state, &project_id)?;
    let version = version.trim().to_string();
    if version.is_empty() || version.len() > 60 {
        return Err(AppError::validation("Enter a valid release version"));
    }
    tauri::async_runtime::spawn_blocking(move || git::release_notes(Path::new(&project.path), &version))
        .await
        .map_err(|e| AppError::message(format!("Release notes failed: {e}")))?
}

#[tauri::command]
pub fn list_notes(
    state: State<'_, AppState>,
    project_id: Option<String>,
    kind: Option<String>,
    query: Option<String>,
) -> AppResult<Vec<Note>> {
    state.db.with(|conn| db::knowledge::list(conn, project_id.as_deref(), kind.as_deref(), query.as_deref()))
}

#[tauri::command]
pub fn create_note(
    state: State<'_, AppState>,
    project_id: String,
    kind: String,
    title: String,
    content: String,
) -> AppResult<Note> {
    if content.len() > 400_000 {
        return Err(AppError::validation("Note content exceeds 400 KB"));
    }
    state.db.with(|conn| db::knowledge::create(conn, &project_id, &kind, &title, &content))
}

#[tauri::command]
pub fn update_note(
    state: State<'_, AppState>,
    id: String,
    kind: String,
    title: String,
    content: String,
) -> AppResult<Note> {
    if content.len() > 400_000 {
        return Err(AppError::validation("Note content exceeds 400 KB"));
    }
    state.db.with(|conn| db::knowledge::update(conn, &id, &kind, &title, &content))
}

#[tauri::command]
pub fn delete_note(state: State<'_, AppState>, id: String, confirmed: bool) -> AppResult<()> {
    ensure_confirmed(confirmed, "Deleting a note")?;
    state.db.with(|conn| db::knowledge::delete(conn, &id))
}

#[tauri::command]
pub fn note_counts(state: State<'_, AppState>) -> AppResult<Vec<(String, i64)>> {
    state.db.with(db::knowledge::counts)
}
