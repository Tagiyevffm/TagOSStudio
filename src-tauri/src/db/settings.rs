use std::collections::BTreeMap;

use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};

use super::now_iso;
use crate::error::{AppError, AppResult};

pub const KEY_THEME: &str = "theme";
pub const KEY_STARTUP_VIEW: &str = "startup_view";
pub const KEY_SCAN_DIRS: &str = "scan_directories";
pub const KEY_DEFAULT_SHELL: &str = "default_shell";
pub const KEY_DEFAULT_EDITOR: &str = "default_editor";
pub const KEY_RESOURCE_INTERVAL: &str = "resource_refresh_ms";
pub const KEY_TERMINAL_SCROLLBACK: &str = "terminal_scrollback";
pub const KEY_DEFAULT_PROVIDER: &str = "default_ai_provider_id";
pub const KEY_DEFAULT_MODEL: &str = "default_ai_model";
pub const KEY_GIT_AUTHOR_NAME: &str = "git_author_name";
pub const KEY_GIT_AUTHOR_EMAIL: &str = "git_author_email";
pub const KEY_AUTOPILOT_TIMEOUT: &str = "autopilot_timeout_secs";
pub const KEY_LOG_LEVEL: &str = "log_level";
pub const KEY_APP_LOGS_ENABLED: &str = "app_logs_enabled";
pub const KEY_SIDEBAR_COLLAPSED: &str = "sidebar_collapsed";
pub const KEY_CLOSE_TO_TRAY: &str = "close_to_tray";
pub const KEY_LAST_BACKUP_AT: &str = "last_backup_at";

pub fn default_scan_directories() -> Vec<String> {
    let mut dirs: Vec<String> = Vec::new();
    if let Some(profile) = dirs::home_dir() {
        for candidate in ["Documents", "Desktop", "Downloads", "source\\repos"] {
            let path = profile.join(candidate);
            if path.is_dir() {
                dirs.push(path.display().to_string());
            }
        }
    }
    let c_project = std::path::PathBuf::from("C:\\project");
    if c_project.is_dir() {
        dirs.push(c_project.display().to_string());
    }
    dirs.sort();
    dirs.dedup();
    dirs
}

pub fn defaults() -> BTreeMap<&'static str, Value> {
    let mut map = BTreeMap::new();
    map.insert(KEY_THEME, json!("dark"));
    map.insert(KEY_STARTUP_VIEW, json!("dashboard"));
    map.insert(KEY_SCAN_DIRS, json!(default_scan_directories()));
    map.insert(KEY_DEFAULT_SHELL, json!("powershell.exe"));
    map.insert(KEY_DEFAULT_EDITOR, json!(""));
    map.insert(KEY_RESOURCE_INTERVAL, json!(2000));
    map.insert(KEY_TERMINAL_SCROLLBACK, json!(5000));
    map.insert(KEY_DEFAULT_PROVIDER, json!(""));
    map.insert(KEY_DEFAULT_MODEL, json!(""));
    map.insert(KEY_GIT_AUTHOR_NAME, json!(""));
    map.insert(KEY_GIT_AUTHOR_EMAIL, json!(""));
    map.insert(KEY_AUTOPILOT_TIMEOUT, json!(600));
    map.insert(KEY_LOG_LEVEL, json!("info"));
    map.insert(KEY_APP_LOGS_ENABLED, json!(true));
    map.insert(KEY_SIDEBAR_COLLAPSED, json!(false));
    map.insert(KEY_CLOSE_TO_TRAY, json!(true));
    map.insert(KEY_LAST_BACKUP_AT, Value::Null);
    map
}

pub fn seed_defaults(conn: &Connection) -> AppResult<()> {
    let now = now_iso();
    let tx = conn.unchecked_transaction()?;
    for (key, value) in defaults() {
        tx.execute(
            "INSERT INTO application_settings (key, value, updated_at) VALUES (?1, ?2, ?3)
             ON CONFLICT(key) DO NOTHING",
            params![key, value.to_string(), now],
        )?;
    }
    tx.commit()?;
    Ok(())
}

pub fn get_all(conn: &Connection) -> AppResult<BTreeMap<String, Value>> {
    let mut result: BTreeMap<String, Value> = defaults()
        .into_iter()
        .map(|(k, v)| (k.to_string(), v))
        .collect();
    let mut stmt = conn.prepare("SELECT key, value FROM application_settings ORDER BY key")?;
    let rows = stmt.query_map([], |row| {
        let key: String = row.get(0)?;
        let raw: String = row.get(1)?;
        Ok((key, raw))
    })?;
    for row in rows {
        let (key, raw) = row?;
        if let Ok(value) = serde_json::from_str::<Value>(&raw) {
            result.insert(key, value);
        }
    }
    Ok(result)
}

pub fn get(conn: &Connection, key: &str) -> AppResult<Option<Value>> {
    let raw: Option<String> = conn
        .query_row(
            "SELECT value FROM application_settings WHERE key = ?1",
            [key],
            |row| row.get(0),
        )
        .optional()?;
    Ok(match raw {
        Some(value) => serde_json::from_str(&value).ok(),
        None => defaults().get(key).cloned(),
    })
}

pub fn set(conn: &Connection, key: &str, value: &Value) -> AppResult<()> {
    if key.trim().is_empty() || key.len() > 80 {
        return Err(AppError::validation("Invalid setting key"));
    }
    if value.to_string().len() > 100_000 {
        return Err(AppError::validation("Setting value is too large"));
    }
    conn.execute(
        "INSERT INTO application_settings (key, value, updated_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        params![key, value.to_string(), now_iso()],
    )?;
    Ok(())
}

pub fn set_many(conn: &Connection, values: &serde_json::Map<String, Value>) -> AppResult<()> {
    let tx = conn.unchecked_transaction()?;
    for (key, value) in values {
        tx.execute(
            "INSERT INTO application_settings (key, value, updated_at) VALUES (?1, ?2, ?3)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
            params![key, value.to_string(), now_iso()],
        )?;
    }
    tx.commit()?;
    Ok(())
}

pub fn get_u64(conn: &Connection, key: &str, fallback: u64) -> u64 {
    get(conn, key)
        .ok()
        .flatten()
        .and_then(|v| v.as_u64())
        .unwrap_or(fallback)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::Db;

    #[test]
    fn settings_round_trip_and_merge_defaults() {
        let db = Db::open_in_memory().expect("db");
        db.with(|conn| {
            set(conn, KEY_THEME, &json!("light"))?;
            set(conn, KEY_SCAN_DIRS, &json!(["C:\\project"]))?;
            let all = get_all(conn)?;
            assert_eq!(all.get(KEY_THEME), Some(&json!("light")));
            assert_eq!(all.get(KEY_RESOURCE_INTERVAL), Some(&json!(2000)));
            assert!(all.contains_key(KEY_DEFAULT_SHELL));
            Ok(())
        })
        .expect("settings");
    }
}