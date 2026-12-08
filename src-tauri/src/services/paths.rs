use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::error::{AppError, AppResult};

const BOOTSTRAP_FILE: &str = "storage.json";

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct BootstrapFile {
    #[serde(default)]
    pub data_dir: Option<String>,
    #[serde(default)]
    pub pending_restore: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageInfo {
    pub data_dir: String,
    pub database_path: String,
    pub logs_dir: String,
    pub default_data_dir: String,
    pub is_custom_location: bool,
    pub database_bytes: u64,
    pub free_bytes: u64,
}

#[derive(Debug, Clone)]
pub struct AppPaths {
    pub data_dir: PathBuf,
    pub default_data_dir: PathBuf,
    pub logs_dir: PathBuf,
    pub bootstrap_path: PathBuf,
}

impl AppPaths {
    pub fn init(app: &AppHandle) -> AppResult<Self> {
        let config_dir = app
            .path()
            .app_config_dir()
            .map_err(|e| AppError::message(format!("cannot resolve config directory: {e}")))?;
        let default_data_dir = app
            .path()
            .app_data_dir()
            .map_err(|e| AppError::message(format!("cannot resolve data directory: {e}")))?;

        fs::create_dir_all(&config_dir)?;
        fs::create_dir_all(&default_data_dir)?;

        let bootstrap_path = config_dir.join(BOOTSTRAP_FILE);
        let bootstrap = read_bootstrap(&bootstrap_path).unwrap_or_default();

        let data_dir = bootstrap
            .data_dir
            .as_ref()
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
            .unwrap_or_else(|| default_data_dir.clone());

        fs::create_dir_all(&data_dir)?;
        let logs_dir = data_dir.join("logs");
        fs::create_dir_all(&logs_dir)?;

        let paths = Self {
            data_dir: data_dir.clone(),
            default_data_dir,
            logs_dir,
            bootstrap_path,
        };

        paths.apply_pending_restore()?;
        Ok(paths)
    }

    pub fn database_path(&self) -> PathBuf {
        self.data_dir.join("tagos.db")
    }

    pub fn read_bootstrap(&self) -> BootstrapFile {
        read_bootstrap(&self.bootstrap_path).unwrap_or_default()
    }

    pub fn write_bootstrap(&self, value: &BootstrapFile) -> AppResult<()> {
        let json = serde_json::to_string_pretty(value)?;
        fs::write(&self.bootstrap_path, json)?;
        Ok(())
    }

    /// Copies a previously validated backup over the live database at startup.
    /// The replace happens before any connection is opened, so it cannot corrupt WAL state.
    fn apply_pending_restore(&self) -> AppResult<()> {
        let mut bootstrap = read_bootstrap(&self.bootstrap_path).unwrap_or_default();
        let Some(source) = bootstrap.pending_restore.take() else {
            return Ok(());
        };

        let source_path = PathBuf::from(&source);
        if let Err(err) = validate_sqlite_file(&source_path) {
            self.write_bootstrap(&bootstrap)?;
            return Err(err);
        }

        let db_path = self.database_path();
        if db_path.exists() {
            let backup = db_path.with_extension(format!("before-restore-{}.db", chrono::Utc::now().format("%Y%m%d%H%M%S")));
            fs::copy(&db_path, &backup)?;
        }
        fs::copy(&source_path, &db_path)?;
        let _ = fs::remove_file(self.data_dir.join("tagos.db-wal"));
        let _ = fs::remove_file(self.data_dir.join("tagos.db-shm"));
        self.write_bootstrap(&bootstrap)?;
        Ok(())
    }

    pub fn storage_info(&self) -> StorageInfo {
        let db = self.database_path();
        let database_bytes = fs::metadata(&db).map(|m| m.len()).unwrap_or(0);
        let free_bytes = free_space(&self.data_dir);
        StorageInfo {
            data_dir: self.data_dir.display().to_string(),
            database_path: db.display().to_string(),
            logs_dir: self.logs_dir.display().to_string(),
            default_data_dir: self.default_data_dir.display().to_string(),
            is_custom_location: self.data_dir != self.default_data_dir,
            database_bytes,
            free_bytes,
        }
    }
}

pub fn read_bootstrap(path: &Path) -> Option<BootstrapFile> {
    let raw = fs::read_to_string(path).ok()?;
    serde_json::from_str(&raw).ok()
}

pub fn validate_sqlite_file(path: &Path) -> AppResult<()> {
    if !path.is_file() {
        return Err(AppError::validation("Backup file does not exist"));
    }
    let header = fs::read(path)?;
    if header.len() < 16 || &header[..16] != b"SQLite format 3\0" {
        return Err(AppError::validation("Selected file is not a TagOS Studio SQLite database"));
    }
    let conn = rusqlite::Connection::open_with_flags(
        path,
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )?;
    let check: String = conn.query_row("PRAGMA integrity_check", [], |row| row.get(0))?;
    if check != "ok" {
        return Err(AppError::validation(format!("Backup failed integrity check: {check}")));
    }
    let tables: i64 = conn.query_row(
        "SELECT count(*) FROM sqlite_master WHERE type='table' AND name='projects'",
        [],
        |row| row.get(0),
    )?;
    if tables == 0 {
        return Err(AppError::validation("Backup is missing the TagOS Studio schema"));
    }
    Ok(())
}

fn free_space(path: &Path) -> u64 {
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        let wide: Vec<u16> = path.as_os_str().encode_wide().chain(std::iter::once(0)).collect();
        #[link(name = "kernel32")]
        extern "system" {
            fn GetDiskFreeSpaceExW(
                lpDirectoryName: *const u16,
                lpFreeBytesAvailableToCaller: *mut u64,
                lpTotalNumberOfBytes: *mut u64,
                lpTotalNumberOfFreeBytes: *mut u64,
            ) -> i32;
        }
        let mut free = 0u64;
        let mut total = 0u64;
        let mut total_free = 0u64;
        let ok = unsafe {
            GetDiskFreeSpaceExW(wide.as_ptr(), &mut free, &mut total, &mut total_free)
        };
        if ok != 0 {
            return free;
        }
    }
    0
}
