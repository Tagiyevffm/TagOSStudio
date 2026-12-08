use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter};

use crate::db::{self, Db};
use crate::error::{AppError, AppResult};
use crate::models::{DevelopmentTask, PlanStep, Project};
use crate::services::shell;

const MAX_REPORT_OUTPUT: usize = 4000;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AutopilotEvent {
    pub task_id: String,
    pub status: String,
    pub level: String,
    pub message: String,
    pub at: String,
}

pub struct AutopilotManager {
    app: AppHandle,
    db: Arc<Db>,
    running: Arc<Mutex<HashMap<String, Arc<AtomicBool>>>>,
}

impl AutopilotManager {
    pub fn new(app: AppHandle, db: Arc<Db>) -> Self {
        Self {
            app,
            db,
            running: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub fn create_plan(
        &self,
        project_id: &str,
        task_type: &str,
        custom_command: Option<&str>,
        timeout_secs: u64,
    ) -> AppResult<DevelopmentTask> {
        let project = self.db.with(|conn| db::projects::get(conn, project_id))?;
        let plan = build_plan(&project, task_type, custom_command, timeout_secs)?;
        let title = match task_type {
            "full_check" => "Project health check".to_string(),
            "build" => "Build project".to_string(),
            "tests" => "Run project tests".to_string(),
            "release_prep" => "Prepare release".to_string(),
            "custom" => format!(
                "Custom: {}",
                custom_command.unwrap_or("command").chars().take(60).collect::<String>()
            ),
            other => return Err(AppError::validation(format!("Unknown task type: {other}"))),
        };
        self.db.with(|conn| {
            for step in &plan {
                if let Some(command) = &step.command {
                    if command.len() > 8000 {
                        return Err(AppError::validation("A plan command is too long"));
                    }
                }
            }
            db::tasks::insert_planned(conn, project_id, &title, task_type, &plan)
        })
    }

    pub fn approve_and_run(&self, task_id: &str) -> AppResult<()> {
        let task = self.db.with(|conn| db::tasks::get(conn, task_id))?;
        if task.status != "planned" {
            return Err(AppError::validation(
                "Only a planned task can be approved for execution",
            ));
        }
        if task.plan.is_empty() {
            return Err(AppError::validation("The task has no executable plan"));
        }
        let project = self.db.with(|conn| db::projects::get(conn, &task.project_id))?;
        if !std::path::Path::new(&project.path).is_dir() {
            return Err(AppError::validation(format!(
                "Project directory is unavailable: {}",
                project.path
            )));
        }
        let token = Arc::new(AtomicBool::new(false));
        {
            let mut running = self.running.lock().unwrap_or_else(|e| e.into_inner());
            if running.contains_key(task_id) {
                return Err(AppError::validation("This task is already running"));
            }
            running.insert(task_id.to_string(), token.clone());
        }
        self.db.with(|conn| {
            db::tasks::set_status(conn, task_id, "running")?;
            db::tasks::add_log(conn, task_id, "info", "Plan approved by user. Execution started.")
        })?;
        self.emit(task_id, "running", "info", "Plan approved. Running steps.");

        let app = self.app.clone();
        let db = self.db.clone();
        let task_id = task.id.clone();
        let project_path = project.path.clone();
        let project_name = project.name.clone();
        let plan = task.plan.clone();
        let manager_running = self.running.clone();
        std::thread::Builder::new()
            .name(format!("tagos-autopilot-{task_id}"))
            .spawn(move || {
                run_task(
                    &app,
                    &db,
                    &task_id,
                    &project_name,
                    &project_path,
                    &plan,
                    token,
                    manager_running,
                );
            })
            .map_err(|e| AppError::message(format!("Could not start task: {e}")))?;
        Ok(())
    }

    pub fn cancel(&self, task_id: &str) -> AppResult<()> {
        let token = self
            .running
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(task_id)
            .cloned();
        match token {
            Some(token) => {
                token.store(true, Ordering::SeqCst);
                self.db.with(|conn| {
                    db::tasks::add_log(conn, task_id, "warn", "Cancellation requested by user.")
                })?;
                self.emit(task_id, "running", "warn", "Cancellation requested.");
                Ok(())
            }
            None => Err(AppError::validation("Task is not currently running")),
        }
    }

    pub fn is_running(&self, task_id: &str) -> bool {
        self.running
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .contains_key(task_id)
    }

    fn emit(&self, task_id: &str, status: &str, level: &str, message: &str) {
        let _ = self.app.emit(
            "autopilot://event",
            AutopilotEvent {
                task_id: task_id.to_string(),
                status: status.to_string(),
                level: level.to_string(),
                message: message.to_string(),
                at: db::now_iso(),
            },
        );
    }

    pub fn reconcile_interrupted(&self) -> AppResult<()> {
        let tasks = self.db.with(|conn| db::tasks::list(conn, None, 100))?;
        for task in tasks {
            if task.status == "running" && !self.is_running(&task.id) {
                self.db.with(|conn| {
                    db::tasks::set_status(conn, &task.id, "failed")?;
                    db::tasks::add_log(
                        conn,
                        &task.id,
                        "error",
                        "Task was interrupted because TagOS Studio closed before it finished.",
                    )
                })?;
            }
        }
        Ok(())
    }
}

fn run_task(
    app: &AppHandle,
    db: &Arc<Db>,
    task_id: &str,
    project_name: &str,
    project_path: &str,
    plan: &[PlanStep],
    token: Arc<AtomicBool>,
    running: Arc<Mutex<HashMap<String, Arc<AtomicBool>>>>,
) {
    let cwd = std::path::PathBuf::from(project_path);
    let started = std::time::Instant::now();
    let mut results: Vec<StepResult> = Vec::new();
    let mut failed = false;
    let mut cancelled = false;
    for (index, step) in plan.iter().enumerate() {
        if token.load(Ordering::SeqCst) {
            cancelled = true;
            break;
        }
        let label = format!("Step {}/{}: {}", index + 1, plan.len(), step.title);
        log_step(db, app, task_id, "info", &label);
        let output: String;
        let mut exit_code = None;
        let mut duration_ms = 0u64;
        let mut success = true;
        let mut timed_out = false;
        let mut step_cancelled = false;
        if let Some(command) = &step.command {
            let timeout = Duration::from_secs(step.timeout_secs.clamp(5, 1800));
            match shell::run_captured_with_cancel(command, &cwd, timeout, Some(token.clone())) {
                Ok(result) => {
                    output = trim_output(&result);
                    exit_code = result.exit_code;
                    duration_ms = result.duration_ms;
                    timed_out = result.timed_out;
                    step_cancelled = result.cancelled;
                    success = result.success;
                }
                Err(err) => {
                    output = err.to_string();
                    success = false;
                }
            }
        } else {
            output = step.rationale.clone();
        }
        if step_cancelled {
            cancelled = true;
        }
        results.push(StepResult {
            title: step.title.clone(),
            command: step.command.clone(),
            success,
            exit_code,
            duration_ms,
            output: output.clone(),
            timed_out,
            cancelled: step_cancelled,
        });
        let log_level = if !success { "error" } else { "info" };
        let message = if step.command.is_some() {
            format!(
                "{label} -> {} in {} ms{}",
                if success { "passed" } else { "failed" },
                duration_ms,
                if timed_out { " (timed out)" } else { "" }
            )
        } else {
            format!("{label} -> noted")
        };
        let _ = db.with(|conn| db::tasks::add_log(conn, task_id, log_level, &message));
        let _ = app.emit(
            "autopilot://event",
            AutopilotEvent {
                task_id: task_id.to_string(),
                status: "running".to_string(),
                level: log_level.to_string(),
                message,
                at: db::now_iso(),
            },
        );
        if !success && !step.optional {
            failed = true;
            break;
        }
        if cancelled {
            break;
        }
    }
    let status = if cancelled {
        "cancelled"
    } else if failed {
        "failed"
    } else {
        "completed"
    };
    let report = build_report(
        project_name,
        project_path,
        plan,
        &results,
        status,
        started.elapsed().as_secs(),
    );
    let level = if status == "completed" { "info" } else { "error" };
    let summary = format!(
        "Task {status}: {} of {} steps ran. Report saved.",
        results.len(),
        plan.len()
    );
    let _ = db.with(|conn| {
        db::tasks::set_report(conn, task_id, &report)?;
        db::tasks::set_status(conn, task_id, status)?;
        db::tasks::add_log(conn, task_id, level, &summary)
    });
    let _ = app.emit(
        "autopilot://event",
        AutopilotEvent {
            task_id: task_id.to_string(),
            status: status.to_string(),
            level: level.to_string(),
            message: summary,
            at: db::now_iso(),
        },
    );
    running
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .remove(task_id);
}

struct StepResult {
    title: String,
    command: Option<String>,
    success: bool,
    exit_code: Option<i32>,
    duration_ms: u64,
    output: String,
    timed_out: bool,
    cancelled: bool,
}

fn build_report(
    project_name: &str,
    project_path: &str,
    plan: &[PlanStep],
    results: &[StepResult],
    status: &str,
    duration_secs: u64,
) -> String {
    let mut report = format!("# Autopilot report: {project_name}\n\n");
    report.push_str(&format!("- Status: **{status}**\n"));
    report.push_str(&format!("- Project path: `{project_path}`\n"));
    report.push_str(&format!("- Steps in plan: {}\n", plan.len()));
    report.push_str(&format!("- Steps executed: {}\n", results.len()));
    report.push_str(&format!("- Elapsed: {duration_secs}s\n\n"));
    report.push_str("## Step results\n\n");
    for (index, result) in results.iter().enumerate() {
        let marker = if result.cancelled {
            "cancelled"
        } else if result.timed_out {
            "timed out"
        } else if result.success {
            "passed"
        } else {
            "failed"
        };
        report.push_str(&format!("### {}. {} - {marker}\n", index + 1, result.title));
        if let Some(command) = &result.command {
            report.push_str(&format!("`{command}`\n\n"));
        }
        report.push_str(&format!(
            "- Exit code: {}\n- Duration: {} ms\n\n",
            result
                .exit_code
                .map(|c| c.to_string())
                .unwrap_or_else(|| "n/a".to_string()),
            result.duration_ms
        ));
        if !result.output.trim().is_empty() {
            report.push_str("```\n");
            report.push_str(result.output.trim());
            report.push_str("\n```\n\n");
        }
    }
    let remaining = plan.len().saturating_sub(results.len());
    if remaining > 0 {
        report.push_str(&format!("\n{remaining} step(s) were not executed.\n"));
    }
    report.push_str("\n_This report was generated from actual process exit codes and captured output._\n");
    report
}

fn trim_output(result: &shell::CapturedOutput) -> String {
    let mut text = String::new();
    if !result.stdout.trim().is_empty() {
        text.push_str(result.stdout.trim());
    }
    if !result.stderr.trim().is_empty() {
        if !text.is_empty() {
            text.push_str("\n\n[stderr]\n");
        }
        text.push_str(result.stderr.trim());
    }
    if text.chars().count() > MAX_REPORT_OUTPUT {
        text = text.chars().take(MAX_REPORT_OUTPUT).collect();
        text.push_str("\n... truncated ...");
    }
    text
}

fn log_step(db: &Db, app: &AppHandle, task_id: &str, level: &str, message: &str) {
    let _ = db.with(|conn| db::tasks::add_log(conn, task_id, level, message));
    let _ = app.emit(
        "autopilot://event",
        AutopilotEvent {
            task_id: task_id.to_string(),
            status: "running".to_string(),
            level: level.to_string(),
            message: message.to_string(),
            at: db::now_iso(),
        },
    );
}

pub fn build_plan(
    project: &Project,
    task_type: &str,
    custom_command: Option<&str>,
    timeout_secs: u64,
) -> AppResult<Vec<PlanStep>> {
    if !std::path::Path::new(&project.path).is_dir() {
        return Err(AppError::validation(format!(
            "Project directory does not exist: {}",
            project.path
        )));
    }
    let timeout = timeout_secs.clamp(30, 1800);
    let mut plan = Vec::new();
    let mut push = |title: &str, kind: &str, command: Option<String>, rationale: &str, risk: &str, optional: bool| {
        plan.push(PlanStep {
            id: uuid::Uuid::new_v4().to_string(),
            title: title.to_string(),
            kind: kind.to_string(),
            command,
            cwd: project.path.clone(),
            rationale: rationale.to_string(),
            risk: risk.to_string(),
            timeout_secs: timeout,
            optional,
            correction: false,
        });
    };
    if project.is_git_repo {
        push(
            "Inspect Git working tree",
            "check",
            Some("git status --short --branch".to_string()),
            "Shows uncommitted changes before building or testing.",
            "low",
            false,
        );
    }
    match task_type {
        "full_check" => {
            if let Some(build) = &project.metadata.build_command {
                push("Build project", "command", Some(build.clone()), "Uses the build command detected from project files.", "medium", false);
            }
            if let Some(test) = &project.metadata.test_command {
                push("Run tests", "command", Some(test.clone()), "Uses the test command detected from project files.", "medium", false);
            }
        }
        "build" => {
            let build = project
                .metadata
                .build_command
                .clone()
                .ok_or_else(|| AppError::validation("No build command was detected for this project"))?;
            push("Build project", "command", Some(build), "Runs the detected build command.", "medium", false);
        }
        "tests" => {
            let test = project
                .metadata
                .test_command
                .clone()
                .ok_or_else(|| AppError::validation("No test command was detected for this project"))?;
            push("Run tests", "command", Some(test), "Runs the detected test command.", "medium", false);
        }
        "release_prep" => {
            if let Some(test) = &project.metadata.test_command {
                push("Run tests", "command", Some(test.clone()), "Verifies the release candidate.", "medium", false);
            }
            if let Some(build) = &project.metadata.build_command {
                push("Build project", "command", Some(build.clone()), "Produces release artifacts.", "medium", false);
            }
            push(
                "Review version and release notes",
                "note",
                None,
                &format!(
                    "Detected version: {}. Review CHANGELOG.md and package metadata before publishing.",
                    project.metadata.version.clone().unwrap_or_else(|| "unknown".to_string())
                ),
                "low",
                true,
            );
        }
        "custom" => {
            let command = custom_command
                .map(str::trim)
                .filter(|c| !c.is_empty())
                .ok_or_else(|| AppError::validation("A custom command is required"))?;
            push(
                "Run approved custom command",
                "command",
                Some(command.to_string()),
                "This exact command was supplied by the user and is shown for approval before execution.",
                "high",
                false,
            );
        }
        other => return Err(AppError::validation(format!("Unknown task type: {other}"))),
    }
    push(
        "Summarize results",
        "note",
        None,
        "Autopilot records exit codes and captured output in the task report.",
        "low",
        true,
    );
    if plan.iter().all(|step| step.command.is_none()) {
        return Err(AppError::validation(
            "This project has no detected build or test command for the selected task",
        ));
    }
    Ok(plan)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::ProjectMetadata;

    fn project(path: &str) -> Project {
        Project {
            id: "p1".into(),
            name: "Demo".into(),
            path: path.into(),
            project_type: "node".into(),
            package_manager: Some("npm".into()),
            is_git_repo: true,
            last_opened_at: None,
            created_at: String::new(),
            status: "active".into(),
            note_count: 0,
            metadata: ProjectMetadata {
                build_command: Some("npm run build".into()),
                test_command: Some("npm test".into()),
                version: Some("1.0.0".into()),
                ..Default::default()
            },
        }
    }

    #[test]
    fn builds_release_plan_without_executing() {
        let path = std::env::temp_dir();
        let plan = build_plan(&project(&path.display().to_string()), "release_prep", None, 900).expect("plan");
        assert!(plan.iter().any(|s| s.title == "Run tests"));
        assert!(plan.iter().any(|s| s.title == "Build project"));
        assert!(plan.iter().any(|s| s.kind == "note"));
        assert!(plan
            .iter()
            .filter_map(|s| s.command.as_deref())
            .all(|c| c == "git status --short --branch" || c == "npm test" || c == "npm run build"));
    }

    #[test]
    fn requires_custom_command() {
        let path = std::env::temp_dir();
        assert!(build_plan(&project(&path.display().to_string()), "custom", None, 60).is_err());
        let plan = build_plan(
            &project(&path.display().to_string()),
            "custom",
            Some("git log -1"),
            60,
        )
        .expect("plan");
        let custom = plan
            .iter()
            .find(|step| step.command.as_deref() == Some("git log -1"))
            .expect("custom step");
        assert_eq!(custom.timeout_secs, 60);
    }

    #[test]
    fn reports_missing_commands_honestly() {
        let mut p = project(&std::env::temp_dir().display().to_string());
        p.metadata.build_command = None;
        p.metadata.test_command = None;
        p.is_git_repo = false;
        assert!(build_plan(&p, "full_check", None, 60).is_err());
    }
}