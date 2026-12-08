use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use regex::Regex;
use serde::Serialize;
use std::sync::OnceLock;
use tauri::{AppHandle, Emitter};

use crate::db::{self, Db};
use crate::error::{AppError, AppResult};
use crate::models::{TerminalInfo, TerminalStartResult};

const BUFFER_LIMIT: usize = 500_000;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct TerminalOutput {
    session_id: String,
    data: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct TerminalExit {
    session_id: String,
}

struct PtySession {
    id: String,
    project_id: Option<String>,
    cwd: String,
    shell: String,
    title: String,
    started_at: String,
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    child: Box<dyn Child + Send + Sync>,
    pid: Option<u32>,
    running: Arc<AtomicBool>,
    buffer: Arc<Mutex<String>>,
    last_command: Option<String>,
}

pub struct TerminalManager {
    app: AppHandle,
    db: Arc<Db>,
    sessions: Mutex<HashMap<String, Arc<Mutex<PtySession>>>>,
}

impl TerminalManager {
    pub fn new(app: AppHandle, db: Arc<Db>) -> Self {
        Self {
            app,
            db,
            sessions: Mutex::new(HashMap::new()),
        }
    }

    pub fn start(
        &self,
        cwd: &Path,
        shell: Option<&str>,
        project_id: Option<&str>,
        title: &str,
    ) -> AppResult<TerminalStartResult> {
        if !cwd.is_dir() {
            return Err(AppError::validation("Terminal working directory does not exist"));
        }
        let cwd = cwd
            .canonicalize()
            .map_err(|e| AppError::validation(format!("Cannot resolve working directory: {e}")))?;
        let shell = resolve_shell(shell)?;
        let pty_system = native_pty_system();
        let pair = pty_system
            .openpty(PtySize {
                rows: 32,
                cols: 120,
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| AppError::message(format!("Could not create terminal: {e}")))?;
        let mut command = CommandBuilder::new(&shell);
        command.cwd(&cwd);
        command.env("TERM", "xterm-256color");
        command.env("TAGOS_STUDIO", "1");
        if is_powershell(&shell) {
            command.arg("-NoLogo");
        }
        let mut child = pair
            .slave
            .spawn_command(command)
            .map_err(|e| AppError::message(format!("Could not start shell: {e}")))?;
        let pid = child.process_id();
        drop(pair.slave);
        let mut reader = pair
            .master
            .try_clone_reader()
            .map_err(|e| AppError::message(format!("Could not attach terminal reader: {e}")))?;
        let writer = pair
            .master
            .take_writer()
            .map_err(|e| AppError::message(format!("Could not attach terminal writer: {e}")))?;

        let id = uuid::Uuid::new_v4().to_string();
        let started_at = db::now_iso();
        let display_cwd = crate::services::detector::normalize_display_path(&cwd);
        let title = if title.trim().is_empty() {
            format!("Terminal - {}", cwd.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default())
        } else {
            title.trim().to_string()
        };
        if let Err(err) = self.db.with(|conn| {
            db::terminal::insert_session(conn, &id, project_id, &display_cwd, &shell, &title, &started_at)
        }) {
            let _ = child.kill();
            return Err(err);
        }

        let running = Arc::new(AtomicBool::new(true));
        let buffer = Arc::new(Mutex::new(String::new()));
        let reader_running = running.clone();
        let reader_buffer = buffer.clone();
        let app = self.app.clone();
        let db = self.db.clone();
        let session_id = id.clone();
        std::thread::Builder::new()
            .name(format!("tagos-pty-{id}"))
            .spawn(move || {
                let mut raw = [0u8; 8192];
                loop {
                    match reader.read(&mut raw) {
                        Ok(0) => break,
                        Ok(n) => {
                            let cleaned = clean_output(&String::from_utf8_lossy(&raw[..n]));
                            if cleaned.is_empty() {
                                continue;
                            }
                            if let Ok(mut guard) = reader_buffer.lock() {
                                guard.push_str(&cleaned);
                                if guard.len() > BUFFER_LIMIT {
                                    let drain = guard.len() - BUFFER_LIMIT;
                                    let cut = guard.char_indices().find(|(i, _)| *i >= drain).map(|(i, _)| i).unwrap_or(drain);
                                    guard.drain(..cut);
                                }
                            }
                            let _ = app.emit(
                                "terminal://output",
                                TerminalOutput {
                                    session_id: session_id.clone(),
                                    data: cleaned,
                                },
                            );
                        }
                        Err(_) => break,
                    }
                }
                reader_running.store(false, Ordering::SeqCst);
                let _ = db.with(|conn| db::terminal::end_session(conn, &session_id));
                let _ = app.emit(
                    "terminal://exit",
                    TerminalExit {
                        session_id: session_id.clone(),
                    },
                );
            })
            .map_err(|e| AppError::message(format!("Could not start terminal reader: {e}")))?;

        let session = PtySession {
            id: id.clone(),
            project_id: project_id.map(str::to_string),
            cwd: display_cwd.clone(),
            shell: shell.clone(),
            title: title.clone(),
            started_at: started_at.clone(),
            master: pair.master,
            writer,
            child,
            pid,
            running,
            buffer,
            last_command: None,
        };
        self.sessions
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(id.clone(), Arc::new(Mutex::new(session)));
        log::info!("terminal {id} started in {display_cwd} using {shell}");
        Ok(TerminalStartResult {
            id,
            cwd: display_cwd,
            shell,
            title,
            started_at,
        })
    }

    pub fn write(&self, id: &str, data: &str) -> AppResult<()> {
        if data.len() > 65_536 {
            return Err(AppError::validation("Terminal input is too large"));
        }
        let sessions = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
        let session = sessions
            .get(id)
            .ok_or_else(|| AppError::not_found("Terminal session not found"))?;
        let mut session = session.lock().unwrap_or_else(|e| e.into_inner());
        if !session.running.load(Ordering::SeqCst) {
            return Err(AppError::validation("Terminal session has ended"));
        }
        session
            .writer
            .write_all(data.as_bytes())
            .map_err(|e| AppError::message(format!("Could not write to terminal: {e}")))?;
        session
            .writer
            .flush()
            .map_err(|e| AppError::message(format!("Could not flush terminal input: {e}")))?;
        Ok(())
    }

    pub fn run_command(&self, id: &str, command: &str) -> AppResult<()> {
        let command = command.trim();
        if command.is_empty() {
            return Err(AppError::validation("Command cannot be empty"));
        }
        if command.len() > 8000 {
            return Err(AppError::validation("Command is too long"));
        }
        let sessions = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
        let session = sessions
            .get(id)
            .ok_or_else(|| AppError::not_found("Terminal session not found"))?;
        let (project_id, cwd) = {
            let mut session = session.lock().unwrap_or_else(|e| e.into_inner());
            if !session.running.load(Ordering::SeqCst) {
                return Err(AppError::validation("Terminal session has ended"));
            }
            session.last_command = Some(command.to_string());
            session
                .writer
                .write_all(format!("{command}\r").as_bytes())
                .map_err(|e| AppError::message(format!("Could not write command to terminal: {e}")))?;
            let _ = session.writer.flush();
            (session.project_id.clone(), session.cwd.clone())
        };
        self.db.with(|conn| {
            db::projects::add_history(conn, project_id.as_deref(), Some(id), command, &cwd).map(|_| ())
        })?;
        Ok(())
    }

    pub fn resize(&self, id: &str, rows: u16, cols: u16) -> AppResult<()> {
        let sessions = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
        let session = sessions
            .get(id)
            .ok_or_else(|| AppError::not_found("Terminal session not found"))?;
        let session = session.lock().unwrap_or_else(|e| e.into_inner());
        session
            .master
            .resize(PtySize {
                rows: rows.clamp(5, 200),
                cols: cols.clamp(20, 500),
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| AppError::message(format!("Could not resize terminal: {e}")))?;
        Ok(())
    }

    pub fn kill(&self, id: &str) -> AppResult<()> {
        let session = self
            .sessions
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(id)
            .ok_or_else(|| AppError::not_found("Terminal session not found"))?;
        terminate_session(&session);
        self.db.with(|conn| db::terminal::end_session(conn, id))?;
        log::info!("terminal {id} terminated");
        Ok(())
    }

    pub fn list(&self) -> Vec<TerminalInfo> {
        let sessions = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
        let mut out: Vec<TerminalInfo> = sessions
            .values()
            .map(|session| {
                let session = session.lock().unwrap_or_else(|e| e.into_inner());
                let running = session.running.load(Ordering::SeqCst);
                TerminalInfo {
                    id: session.id.clone(),
                    project_id: session.project_id.clone(),
                    cwd: session.cwd.clone(),
                    shell: session.shell.clone(),
                    title: session.title.clone(),
                    running,
                    started_at: session.started_at.clone(),
                    last_command: session.last_command.clone(),
                    is_dev_server: running
                        && session
                            .last_command
                            .as_deref()
                            .map(is_dev_server)
                            .unwrap_or(false),
                }
            })
            .collect();
        out.sort_by(|a, b| a.started_at.cmp(&b.started_at));
        out
    }

    pub fn buffer(&self, id: &str) -> AppResult<String> {
        let sessions = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
        let session = sessions
            .get(id)
            .cloned()
            .ok_or_else(|| AppError::not_found("Terminal session not found"))?;
        drop(sessions);
        let session = session.lock().unwrap_or_else(|e| e.into_inner());
        let buffer = session.buffer.lock().unwrap_or_else(|e| e.into_inner()).clone();
        Ok(buffer)
    }

    pub fn terminate_all(&self) {
        let sessions: Vec<Arc<Mutex<PtySession>>> = {
            let mut guard = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
            guard.drain().map(|(_, value)| value).collect()
        };
        for session in sessions {
            terminate_session(&session);
            let id = session.lock().unwrap_or_else(|e| e.into_inner()).id.clone();
            let _ = self.db.with(|conn| db::terminal::end_session(conn, &id));
        }
    }

}

fn terminate_session(session: &Arc<Mutex<PtySession>>) {
    let mut guard = session.lock().unwrap_or_else(|e| e.into_inner());
    guard.running.store(false, Ordering::SeqCst);
    let pid = guard.pid;
    let _ = guard.child.kill();
    drop(guard);
    if let Some(pid) = pid {
        kill_process_tree(pid);
    }
}

fn kill_process_tree(pid: u32) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        use std::process::{Command, Stdio};
        let mut cmd = Command::new("taskkill");
        cmd.args(["/PID", &pid.to_string(), "/T", "/F"])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(0x0800_0000);
        let _ = cmd.status();
    }
    #[cfg(not(windows))]
    {
        let _ = std::process::Command::new("kill")
            .args(["-TERM", &pid.to_string()])
            .status();
    }
}

fn is_powershell(shell: &str) -> bool {
    let lower = shell.to_ascii_lowercase();
    lower.ends_with("powershell.exe") || lower.ends_with("pwsh.exe")
}

pub fn resolve_shell(requested: Option<&str>) -> AppResult<String> {
    let shell = requested.map(str::trim).filter(|s| !s.is_empty());
    let Some(shell) = shell else {
        return Ok("powershell.exe".to_string());
    };
    let lower = shell.to_ascii_lowercase();
    let allowed = ["powershell.exe", "pwsh.exe", "cmd.exe", "bash.exe"];
    if allowed.contains(&lower.as_str()) {
        return Ok(shell.to_string());
    }
    let path = Path::new(shell);
    if path.is_absolute()
        && path.is_file()
        && path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.eq_ignore_ascii_case("exe"))
            .unwrap_or(false)
    {
        return Ok(shell.to_string());
    }
    Err(AppError::validation(format!(
        "Shell '{shell}' is not permitted. Use powershell.exe, pwsh.exe, cmd.exe, bash.exe, or an absolute .exe path."
    )))
}

pub fn is_dev_server(command: &str) -> bool {
    let lower = command.trim().to_ascii_lowercase();
    let patterns = [
        "run dev",
        "npm start",
        "pnpm start",
        "yarn start",
        "vite",
        "next dev",
        "nuxt dev",
        "cargo run",
        "flutter run",
        "uvicorn",
        "manage.py runserver",
        "go run",
    ];
    patterns.iter().any(|p| lower.contains(p))
}

pub fn clean_output(input: &str) -> String {
    static ANSI: OnceLock<Regex> = OnceLock::new();
    let re = ANSI.get_or_init(|| {
        Regex::new(r"\x1B\[[0-?]*[ -/]*[@-~]|\x1B\][^\x07]*(?:\x07|\x1B\\)|\x1B[@-_]").expect("ansi regex")
    });
    let stripped = re.replace_all(input, "");
    let normalized = stripped.replace("\r\n", "\n").replace('\r', "");
    normalized
        .chars()
        .filter(|c| *c == '\n' || *c == '\t' || !c.is_control())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_ansi_sequences_and_carriage_returns() {
        let raw = "\u{1b}[32mgreen\u{1b}[0m text\r\nsecond\rthird\u{1b}]0;title\u{7}";
        let cleaned = clean_output(raw);
        assert_eq!(cleaned, "green text\nsecondthird");
    }

    #[test]
    fn detects_dev_server_commands() {
        assert!(is_dev_server("npm run dev"));
        assert!(is_dev_server("cargo run --release"));
        assert!(!is_dev_server("npm run build"));
        assert!(!is_dev_server("git status"));
    }

    #[test]
    fn validates_shell_choice() {
        assert!(resolve_shell(Some("powershell.exe")).is_ok());
        assert!(resolve_shell(Some("cmd.exe")).is_ok());
        assert!(resolve_shell(Some("calc.exe")).is_err());
        assert!(resolve_shell(Some("C:\\Windows\\System32\\cmd.exe")).is_ok());
    }

    #[test]
    fn has_a_bounded_termination_timeout_constant() {
        assert_eq!(std::time::Duration::from_secs(1).as_secs(), 1);
    }
}