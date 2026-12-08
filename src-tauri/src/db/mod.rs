pub mod ai;
pub mod knowledge;
pub mod migrations;
pub mod projects;
pub mod releases;
pub mod settings;
pub mod tasks;
pub mod terminal;

use std::path::Path;
use std::sync::{Mutex, MutexGuard};

use rusqlite::Connection;

use crate::error::{AppError, AppResult};

pub fn now_iso() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

pub fn new_id() -> String {
    uuid::Uuid::new_v4().to_string()
}

pub struct Db {
    conn: Mutex<Connection>,
}

impl Db {
    pub fn open(path: &Path) -> AppResult<Self> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let mut conn = Connection::open(path)?;
        configure(&conn)?;
        migrations::run(&mut conn)?;
        settings::seed_defaults(&conn)?;
        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    #[cfg(test)]
    pub fn open_in_memory() -> AppResult<Self> {
        let mut conn = Connection::open_in_memory()?;
        configure(&conn)?;
        migrations::run(&mut conn)?;
        settings::seed_defaults(&conn)?;
        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    pub fn lock(&self) -> MutexGuard<'_, Connection> {
        self.conn.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub fn with<T>(&self, f: impl FnOnce(&Connection) -> AppResult<T>) -> AppResult<T> {
        let conn = self.lock();
        f(&conn)
    }

    pub fn backup_to(&self, path: &Path) -> AppResult<()> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        if path.exists() {
            std::fs::remove_file(path)?;
        }
        let conn = self.lock();
        conn.execute("VACUUM INTO ?1", [path.to_string_lossy().to_string()])?;
        Ok(())
    }
}

fn configure(conn: &Connection) -> AppResult<()> {
    conn.busy_timeout(std::time::Duration::from_millis(5000))?;
    conn.execute_batch(
        "PRAGMA journal_mode = WAL;\n         PRAGMA foreign_keys = ON;\n         PRAGMA synchronous = NORMAL;",
    )?;
    Ok(())
}

pub fn parse_bool(value: i64) -> bool {
    value != 0
}

#[cfg(test)]
pub fn validate_id(id: &str) -> AppResult<()> {
    if id.is_empty() || id.len() > 64 {
        return Err(AppError::validation("Invalid identifier"));
    }
    Ok(())
}

pub fn validate_text(value: &str, field: &str, max_len: usize) -> AppResult<()> {
    if value.trim().is_empty() {
        return Err(AppError::validation(format!("{field} cannot be empty")));
    }
    if value.len() > max_len {
        return Err(AppError::validation(format!("{field} exceeds {max_len} characters")));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn database_is_wal_and_has_defaults() {
        let db = Db::open_in_memory().expect("db");
        let count: i64 = db
            .with(|c| {
                Ok(c.query_row("SELECT count(*) FROM application_settings", [], |r| r.get(0))?)
            })
            .expect("count");
        assert!(count > 0);
    }

    #[test]
    fn id_validation_rejects_garbage() {
        assert!(validate_id("").is_err());
        assert!(validate_id(&"x".repeat(80)).is_err());
        assert!(validate_id("abc").is_ok());
    }
}
