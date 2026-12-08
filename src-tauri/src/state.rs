use std::sync::Arc;
use std::time::Instant;

use crate::db::Db;
use crate::services::ai::AiRuntime;
use crate::services::autopilot::AutopilotManager;
use crate::services::monitor::Monitor;
use crate::services::paths::AppPaths;
use crate::services::terminal::TerminalManager;

pub struct AppState {
    pub paths: AppPaths,
    pub db: Arc<Db>,
    pub monitor: Arc<Monitor>,
    pub terminal: TerminalManager,
    pub autopilot: AutopilotManager,
    pub ai: AiRuntime,
    #[allow(dead_code)]
    pub started_at: Instant,
}
