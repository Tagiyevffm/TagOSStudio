use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::Path;
use std::sync::{Mutex, OnceLock};

use log::{Level, LevelFilter, Log, Metadata, Record};

use super::paths::AppPaths;

struct FileLogger {
    file: Mutex<File>,
    level: Mutex<LevelFilter>,
}

static LOGGER: OnceLock<FileLogger> = OnceLock::new();

impl Log for FileLogger {
    fn enabled(&self, metadata: &Metadata) -> bool {
        let level = *self.level.lock().unwrap_or_else(|e| e.into_inner());
        metadata.level() <= level
    }

    fn log(&self, record: &Record) {
        if !self.enabled(record.metadata()) {
            return;
        }
        let line = format!(
            "{} {:<5} [{}] {}\n",
            chrono::Local::now().format("%Y-%m-%d %H:%M:%S%.3f"),
            record.level(),
            record.target(),
            redact(&record.args().to_string())
        );
        if let Ok(mut file) = self.file.lock() {
            let _ = file.write_all(line.as_bytes());
            let _ = file.flush();
        }
    }

    fn flush(&self) {}
}

/// Best-effort scrubbing so credentials never reach log files.
fn redact(input: &str) -> String {
    let mut out = input.to_string();
    for marker in ["sk-", "Bearer ", "token="] {
        let mut search_from = 0;
        while let Some(idx) = out[search_from..].find(marker) {
            let start = search_from + idx + marker.len();
            let end = out[start..]
                .find(|c: char| c.is_whitespace() || c == '"' || c == '\'')
                .map(|n| start + n)
                .unwrap_or(out.len());
            if end > start {
                out.replace_range(start..end, "[redacted]");
            }
            search_from = (start + 10).min(out.len());
        }
    }
    out
}

pub fn init(paths: &AppPaths) -> std::io::Result<()> {
    fs::create_dir_all(&paths.logs_dir)?;
    let log_path = paths.logs_dir.join("tagos.log");
    rotate_if_large(&log_path);
    let file = OpenOptions::new().create(true).append(true).open(&log_path)?;
    let logger = FileLogger {
        file: Mutex::new(file),
        level: Mutex::new(LevelFilter::Info),
    };
    if LOGGER.set(logger).is_ok() {
        let _ = log::set_logger(LOGGER.get().expect("logger"));
        log::set_max_level(LevelFilter::Info);
    }
    Ok(())
}

pub fn set_level(level: &str) {
    let filter = match level.to_ascii_lowercase().as_str() {
        "trace" => LevelFilter::Trace,
        "debug" => LevelFilter::Debug,
        "warn" => LevelFilter::Warn,
        "error" => LevelFilter::Error,
        _ => LevelFilter::Info,
    };
    if let Some(logger) = LOGGER.get() {
        *logger.level.lock().unwrap_or_else(|e| e.into_inner()) = filter;
    }
    log::set_max_level(filter);
}

pub fn tail(logs_dir: &Path, lines: usize) -> Vec<String> {
    let path = logs_dir.join("tagos.log");
    let Ok(content) = fs::read_to_string(path) else {
        return Vec::new();
    };
    let all: Vec<&str> = content.lines().collect();
    let start = all.len().saturating_sub(lines.clamp(1, 5000));
    all[start..].iter().map(|s| s.to_string()).collect()
}

pub fn log_file_path(logs_dir: &Path) -> String {
    logs_dir.join("tagos.log").display().to_string()
}

fn rotate_if_large(path: &Path) {
    if let Ok(meta) = fs::metadata(path) {
        if meta.len() > 2 * 1024 * 1024 {
            let old = path.with_extension("log.1");
            let _ = fs::remove_file(&old);
            let _ = fs::rename(path, old);
        }
    }
}

#[allow(dead_code)]
pub fn is_enabled(level: Level) -> bool {
    log::max_level() >= level
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redacts_api_keys() {
        let msg = "request failed Authorization: Bearer sk-abc123secret token=swordfish done";
        let out = redact(msg);
        assert!(!out.contains("sk-abc123secret"));
        assert!(!out.contains("swordfish"));
        assert!(out.contains("[redacted]"));
    }
}
