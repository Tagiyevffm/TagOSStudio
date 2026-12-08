use std::io::Read;
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde::Serialize;

use crate::error::{AppError, AppResult};

#[cfg(windows)]
use std::os::windows::process::CommandExt;
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

const MAX_CAPTURE: u64 = 512 * 1024;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CapturedOutput {
    pub command: String,
    pub cwd: String,
    pub exit_code: Option<i32>,
    pub stdout: String,
    pub stderr: String,
    pub timed_out: bool,
    pub cancelled: bool,
    pub duration_ms: u64,
    pub success: bool,
    pub truncated: bool,
}

/// Executes an explicitly approved command in the configured shell, with a
/// hard timeout and captured output. The command string is passed as a single
/// argument to PowerShell; no project paths are interpolated into it.
#[cfg(test)]
pub fn run_captured(command: &str, cwd: &Path, timeout: Duration) -> AppResult<CapturedOutput> {
    run_captured_with_cancel(command, cwd, timeout, None)
}

pub fn run_captured_with_cancel(
    command: &str,
    cwd: &Path,
    timeout: Duration,
    cancel: Option<Arc<AtomicBool>>,
) -> AppResult<CapturedOutput> {
    if command.trim().is_empty() {
        return Err(AppError::validation("Command cannot be empty"));
    }
    if command.len() > 8000 {
        return Err(AppError::validation("Command is too long"));
    }
    if command.contains('\0') {
        return Err(AppError::validation("Command contains invalid characters"));
    }
    if !cwd.is_dir() {
        return Err(AppError::validation("Working directory does not exist"));
    }
    let started = Instant::now();
    let mut cmd = shell_command();
    cmd.current_dir(cwd)
        .arg("-Command")
        .arg(command)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let mut child = cmd.spawn().map_err(|e| {
        AppError::message(format!("Could not start PowerShell: {e}"))
    })?;
    let stdout_pipe = child.stdout.take();
    let stderr_pipe = child.stderr.take();
    let (tx, rx) = mpsc::channel::<(bool, Vec<u8>, bool)>();
    if let Some(mut pipe) = stdout_pipe {
        let tx = tx.clone();
        std::thread::spawn(move || {
            let mut data = Vec::new();
            let truncated = pipe.by_ref().take(MAX_CAPTURE + 1).read_to_end(&mut data).map(|n| n as u64 > MAX_CAPTURE).unwrap_or(false);
            let _ = tx.send((true, data, truncated));
        });
    }
    if let Some(mut pipe) = stderr_pipe {
        let tx = tx.clone();
        std::thread::spawn(move || {
            let mut data = Vec::new();
            let truncated = pipe.by_ref().take(MAX_CAPTURE + 1).read_to_end(&mut data).map(|n| n as u64 > MAX_CAPTURE).unwrap_or(false);
            let _ = tx.send((false, data, truncated));
        });
    }
    drop(tx);

    let mut timed_out = false;
    let mut cancelled = false;
    let mut status = None;
    loop {
        match child.try_wait() {
            Ok(Some(exit)) => {
                status = Some(exit);
                break;
            }
            Ok(None) => {}
            Err(err) => return Err(AppError::message(format!("Failed to wait for command: {err}"))),
        }
        if cancel
            .as_ref()
            .map(|flag| flag.load(Ordering::SeqCst))
            .unwrap_or(false)
        {
            cancelled = true;
            kill_tree(Some(child.id()));
            let _ = child.wait();
            break;
        }
        if started.elapsed() >= timeout {
            timed_out = true;
            kill_tree(Some(child.id()));
            let _ = child.wait();
            break;
        }
        std::thread::sleep(Duration::from_millis(80));
    }

    let mut stdout = Vec::new();
    let mut stderr = Vec::new();
    let mut truncated = false;
    while let Ok((is_stdout, data, was_truncated)) = rx.recv_timeout(Duration::from_millis(1500)) {
        truncated |= was_truncated;
        if is_stdout {
            stdout = data;
        } else {
            stderr = data;
        }
    }

    let exit_code = status.and_then(|s| s.code());
    let success = !timed_out && !cancelled && exit_code == Some(0);
    Ok(CapturedOutput {
        command: command.to_string(),
        cwd: cwd.display().to_string(),
        exit_code,
        stdout: String::from_utf8_lossy(&stdout).to_string(),
        stderr: String::from_utf8_lossy(&stderr).to_string(),
        timed_out,
        cancelled,
        duration_ms: started.elapsed().as_millis() as u64,
        success,
        truncated,
    })
}

fn shell_command() -> Command {
    #[cfg(windows)]
    {
        let mut command = Command::new("powershell.exe");
        command.args(["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass"]);
        command
    }
    #[cfg(not(windows))]
    {
        Command::new("sh").args(["-lc"])
    }
}

fn kill_tree(pid: Option<u32>) {
    let Some(pid) = pid else {
        return;
    };
    #[cfg(windows)]
    {
        let mut cmd = Command::new("taskkill");
        cmd.args(["/PID", &pid.to_string(), "/T", "/F"])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(CREATE_NO_WINDOW);
        let _ = cmd.status();
    }
    #[cfg(not(windows))]
    {
        let _ = Command::new("kill").args(["-TERM", &pid.to_string()]).status();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn captures_powershell_output() {
        let cwd = std::env::temp_dir();
        let result = run_captured("Write-Output 'tagos-test'", &cwd, Duration::from_secs(20)).expect("run");
        assert!(result.success, "stderr: {}", result.stderr);
        assert!(result.stdout.contains("tagos-test"));
        assert_eq!(result.exit_code, Some(0));
    }

    #[test]
    fn propagates_non_zero_exit_codes() {
        let cwd = std::env::temp_dir();
        let result = run_captured("Write-Output 'boom'; exit 7", &cwd, Duration::from_secs(20)).expect("run");
        assert!(!result.success);
        assert_eq!(result.exit_code, Some(7));
    }

    #[test]
    fn enforces_timeout() {
        let cwd = std::env::temp_dir();
        let result = run_captured("Start-Sleep -Seconds 10", &cwd, Duration::from_millis(500)).expect("run");
        assert!(result.timed_out);
        assert!(!result.success);
    }

    #[test]
    fn rejects_empty_commands() {
        assert!(run_captured("   ", &std::env::temp_dir(), Duration::from_secs(1)).is_err());
    }
}