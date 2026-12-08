use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::State;

use crate::commands::ensure_confirmed;
use crate::db::settings;
use crate::error::{AppError, AppResult};
use crate::models::{ProcessInfo, SystemSnapshot};
use crate::services::logging;
use crate::services::paths::BootstrapFile;
use crate::state::AppState;

const KNOWN_SETTINGS: [&str; 16] = [
    settings::KEY_THEME,
    settings::KEY_STARTUP_VIEW,
    settings::KEY_SCAN_DIRS,
    settings::KEY_DEFAULT_SHELL,
    settings::KEY_DEFAULT_EDITOR,
    settings::KEY_RESOURCE_INTERVAL,
    settings::KEY_TERMINAL_SCROLLBACK,
    settings::KEY_DEFAULT_PROVIDER,
    settings::KEY_DEFAULT_MODEL,
    settings::KEY_GIT_AUTHOR_NAME,
    settings::KEY_GIT_AUTHOR_EMAIL,
    settings::KEY_AUTOPILOT_TIMEOUT,
    settings::KEY_LOG_LEVEL,
    settings::KEY_APP_LOGS_ENABLED,
    settings::KEY_SIDEBAR_COLLAPSED,
    settings::KEY_LAST_BACKUP_AT,
];

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub name: String,
    pub version: String,
    pub tauri_version: String,
    pub os: String,
    pub data_dir: String,
    pub database_path: String,
    pub log_file: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LogsResult {
    pub path: String,
    pub lines: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupResult {
    pub path: String,
    pub bytes: u64,
}

#[tauri::command]
pub fn app_info(state: State<'_, AppState>) -> AppResult<AppInfo> {
    Ok(AppInfo {
        name: "TagOS Studio".to_string(),
        version: env!("CARGO_PKG_VERSION").to_string(),
        tauri_version: tauri::VERSION.to_string(),
        os: format!(
            "{} {}",
            sysinfo::System::name().unwrap_or_else(|| "Windows".to_string()),
            sysinfo::System::os_version().unwrap_or_default()
        ),
        data_dir: state.paths.data_dir.display().to_string(),
        database_path: state.paths.database_path().display().to_string(),
        log_file: logging::log_file_path(&state.paths.logs_dir),
    })
}

#[tauri::command]
pub fn storage_info(state: State<'_, AppState>) -> AppResult<serde_json::Value> {
    serde_json::to_value(state.paths.storage_info())
        .map_err(|e| AppError::message(format!("Could not read storage info: {e}")))
}

#[tauri::command]
pub fn get_settings(state: State<'_, AppState>) -> AppResult<serde_json::Value> {
    let map = state.db.with(settings::get_all)?;
    serde_json::to_value(map).map_err(|e| AppError::message(format!("Could not read settings: {e}")))
}

#[tauri::command]
pub fn set_settings(state: State<'_, AppState>, values: serde_json::Map<String, serde_json::Value>) -> AppResult<()> {
    for key in values.keys() {
        if !KNOWN_SETTINGS.contains(&key.as_str()) {
            return Err(AppError::validation(format!("Unknown setting: {key}")));
        }
    }
    if values.len() > KNOWN_SETTINGS.len() {
        return Err(AppError::validation("Too many settings"));
    }
    if let Some(log_level) = values.get(settings::KEY_LOG_LEVEL).and_then(|v| v.as_str()) {
        logging::set_level(log_level);
    }
    state.db.with(|conn| settings::set_many(conn, &values))?;
    log::info!("settings updated: {:?}", values.keys().collect::<Vec<_>>());
    Ok(())
}

#[tauri::command]
pub fn get_logs(state: State<'_, AppState>, lines: Option<usize>) -> AppResult<LogsResult> {
    let limit = lines.unwrap_or(300).clamp(20, 3000);
    Ok(LogsResult {
        path: logging::log_file_path(&state.paths.logs_dir),
        lines: logging::tail(&state.paths.logs_dir, limit),
    })
}

#[tauri::command]
pub async fn create_backup(state: State<'_, AppState>, destination: Option<String>) -> AppResult<BackupResult> {
    let paths = state.paths.clone();
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let target = match destination {
            Some(value) => {
                let path = PathBuf::from(value.trim());
                if !path.is_absolute() {
                    return Err(AppError::validation("Backup destination must be an absolute path"));
                }
                if path.exists() {
                    return Err(AppError::validation("A file already exists at the backup destination"));
                }
                let parent = path
                    .parent()
                    .ok_or_else(|| AppError::validation("Invalid backup destination"))?;
                if !parent.is_dir() {
                    return Err(AppError::validation("Backup destination folder does not exist"));
                }
                path
            }
            None => {
                let dir = paths.data_dir.join("backups");
                std::fs::create_dir_all(&dir)?;
                dir.join(format!(
                    "tagos-backup-{}.db",
                    chrono::Local::now().format("%Y%m%d-%H%M%S")
                ))
            }
        };
        if target == paths.database_path() {
            return Err(AppError::validation("Cannot back up the database over itself"));
        }
        db.backup_to(&target)?;
        let bytes = std::fs::metadata(&target).map(|m| m.len()).unwrap_or(0);
        db.with(|conn| {
            settings::set(conn, settings::KEY_LAST_BACKUP_AT, &serde_json::json!(crate::db::now_iso()))
        })?;
        log::info!("database backup created at {}", target.display());
        Ok(BackupResult {
            path: target.display().to_string(),
            bytes,
        })
    })
    .await
    .map_err(|e| AppError::message(format!("Backup task failed: {e}")))?
}

#[tauri::command]
pub async fn restore_backup(state: State<'_, AppState>, source: String, confirmed: bool) -> AppResult<String> {
    ensure_confirmed(confirmed, "Restoring a database")?;
    let paths = state.paths.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let path = PathBuf::from(source.trim());
        crate::services::paths::validate_sqlite_file(&path)?;
        let mut bootstrap = paths.read_bootstrap();
        bootstrap.pending_restore = Some(path.display().to_string());
        paths.write_bootstrap(&bootstrap)?;
        log::warn!("database restore staged from {}", path.display());
        Ok("Backup validated. Restart TagOS Studio to complete the restore.".to_string())
    })
    .await
    .map_err(|e| AppError::message(format!("Restore preparation failed: {e}")))?
}

#[tauri::command]
pub async fn relocate_storage(state: State<'_, AppState>, new_directory: String, confirmed: bool) -> AppResult<String> {
    ensure_confirmed(confirmed, "Relocating application data")?;
    let paths = state.paths.clone();
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let target = PathBuf::from(new_directory.trim());
        if !target.is_absolute() {
            return Err(AppError::validation("The new data directory must be an absolute path"));
        }
        if target == paths.data_dir {
            return Err(AppError::validation("TagOS Studio already uses that directory"));
        }
        std::fs::create_dir_all(&target)?;
        let new_db = target.join("tagos.db");
        if new_db.exists() {
            return Err(AppError::validation(
                "The selected directory already contains a tagos.db file. Choose an empty folder.",
            ));
        }
        db.backup_to(&new_db)?;
        let mut bootstrap: BootstrapFile = paths.read_bootstrap();
        bootstrap.data_dir = Some(target.display().to_string());
        bootstrap.pending_restore = None;
        if let Err(err) = paths.write_bootstrap(&bootstrap) {
            let _ = std::fs::remove_file(&new_db);
            return Err(err);
        }
        log::warn!("storage relocation staged to {}", target.display());
        Ok("Data copied. Restart TagOS Studio to use the new location. The previous data directory was left untouched.".to_string())
    })
    .await
    .map_err(|e| AppError::message(format!("Storage relocation failed: {e}")))?
}

#[tauri::command]
pub fn system_snapshot(state: State<'_, AppState>) -> SystemSnapshot {
    state.monitor.snapshot()
}

#[tauri::command]
pub fn list_processes(state: State<'_, AppState>) -> Vec<ProcessInfo> {
    state.monitor.processes()
}

#[tauri::command]
pub fn kill_process(state: State<'_, AppState>, pid: u32, confirmed: bool) -> AppResult<String> {
    state.monitor.kill_process(pid, confirmed)
}

#[tauri::command]
pub fn open_data_dir(state: State<'_, AppState>) -> AppResult<()> {
    open_folder(&state.paths.data_dir)
}

fn open_folder(path: &Path) -> AppResult<()> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        std::process::Command::new("explorer.exe")
            .arg(path)
            .creation_flags(0x0800_0000)
            .spawn()
            .map_err(|e| AppError::message(format!("Could not open Explorer: {e}")))?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = path;
        Err(AppError::message("Opening folders is only supported on Windows"))
    }
}
