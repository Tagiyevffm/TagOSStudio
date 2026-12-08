pub mod ai;
pub mod autopilot;
pub mod projects;
pub mod releases;
pub mod system;
pub mod terminal;

use crate::error::{AppError, AppResult};
use crate::models::Project;
use crate::state::AppState;

pub fn project_by_id(state: &AppState, id: &str) -> AppResult<Project> {
    state.db.with(|conn| crate::db::projects::get(conn, id))
}

pub fn ensure_confirmed(confirmed: bool, action: &str) -> AppResult<()> {
    if !confirmed {
        return Err(AppError::forbidden(format!("{action} requires explicit confirmation")));
    }
    Ok(())
}
