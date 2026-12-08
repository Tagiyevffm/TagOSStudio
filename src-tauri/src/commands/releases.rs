use tauri::State;

use crate::commands::{ensure_confirmed, project_by_id};
use crate::db::{self, releases as release_db};
use crate::error::{AppError, AppResult};
use crate::models::ReleaseRecord;
use crate::services::{credential, git};
use crate::state::AppState;

#[tauri::command]
pub fn list_releases(state: State<'_, AppState>, project_id: String) -> AppResult<Vec<ReleaseRecord>> {
    state.db.with(|conn| release_db::list(conn, &project_id))
}

#[tauri::command]
pub fn create_release(
    state: State<'_, AppState>,
    project_id: String,
    version: String,
    title: String,
    notes: String,
    checklist: Vec<String>,
    status: Option<String>,
) -> AppResult<ReleaseRecord> {
    project_by_id(&state, &project_id)?;
    db::validate_text(&version, "Version", 60)?;
    db::validate_text(&title, "Title", 200)?;
    if notes.len() > 200_000 {
        return Err(AppError::validation("Release notes exceed 200 KB"));
    }
    if checklist.len() > 50 {
        return Err(AppError::validation("Too many checklist items"));
    }
    for item in &checklist {
        if item.len() > 300 {
            return Err(AppError::validation("A checklist item is too long"));
        }
    }
    let status = status.unwrap_or_else(|| "draft".to_string());
    if !["draft", "ready"].contains(&status.as_str()) {
        return Err(AppError::validation("New releases must be draft or ready"));
    }
    state.db.with(|conn| {
        release_db::insert(
            conn,
            &project_id,
            version.trim(),
            title.trim(),
            &notes,
            &checklist,
            &status,
        )
    })
}

#[tauri::command]
pub fn update_release_status(state: State<'_, AppState>, id: String, status: String) -> AppResult<()> {
    if !["draft", "ready"].contains(&status.as_str()) {
        return Err(AppError::validation(
            "Only draft or ready can be set locally. Publish on GitHub to mark a release published.",
        ));
    }
    state.db.with(|conn| release_db::update_status(conn, &id, &status))
}

#[tauri::command]
pub fn delete_release(state: State<'_, AppState>, id: String, confirmed: bool) -> AppResult<()> {
    ensure_confirmed(confirmed, "Deleting a release record")?;
    state.db.with(|conn| release_db::delete(conn, &id))
}

#[tauri::command]
pub async fn create_github_draft_release(
    state: State<'_, AppState>,
    project_id: String,
    release_id: String,
    tag: String,
    confirmed: bool,
) -> AppResult<serde_json::Value> {
    ensure_confirmed(confirmed, "Creating a GitHub draft release")?;
    let project = project_by_id(&state, &project_id)?;
    let releases = state.db.with(|conn| release_db::list(conn, &project_id))?;
    let release = releases
        .into_iter()
        .find(|r| r.id == release_id)
        .ok_or_else(|| AppError::not_found("Release record not found"))?;
    let tag = tag.trim();
    if tag.is_empty() || tag.len() > 80 {
        return Err(AppError::validation("Enter a valid Git tag"));
    }
    if !tag
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | '/' | 'v'))
    {
        return Err(AppError::validation("The tag contains invalid characters"));
    }
    let token = credential::get_secret(credential::github_key())?
        .ok_or_else(|| AppError::validation("Add a GitHub token in Settings before creating a release"))?;
    let status = git::status(std::path::Path::new(&project.path));
    let remote = status
        .remote_url
        .as_deref()
        .ok_or_else(|| AppError::validation("This repository has no origin remote"))?;
    let (owner, repo) = git::github_repo(remote)
        .ok_or_else(|| AppError::validation("The origin remote is not a GitHub repository"))?;
    let result = git::create_github_draft(
        &token,
        &owner,
        &repo,
        tag,
        &release.title,
        &release.notes,
    )
    .await?;
    log::info!("GitHub draft release created for {owner}/{repo} tag {tag}");
    Ok(result)
}
