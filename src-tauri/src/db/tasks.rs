use rusqlite::{params, Connection, OptionalExtension, Row};

use super::{new_id, now_iso};
use crate::error::{AppError, AppResult};
use crate::models::{DevelopmentTask, PlanStep, TaskLogEntry};

fn map_task(row: &Row<'_>) -> rusqlite::Result<DevelopmentTask> {
    let plan_raw: String = row.get(7)?;
    Ok(DevelopmentTask {
        id: row.get(0)?,
        project_id: row.get(1)?,
        project_name: row.get(2)?,
        title: row.get(3)?,
        task_type: row.get(4)?,
        status: row.get(5)?,
        report: row.get(6)?,
        plan: serde_json::from_str(&plan_raw).unwrap_or_default(),
        created_at: row.get(8)?,
        started_at: row.get(9)?,
        finished_at: row.get(10)?,
    })
}

const TASK_SELECT: &str = "SELECT t.id, t.project_id, COALESCE(p.name, 'Unknown'), t.title, t.task_type, t.status,
    t.report, t.plan_json, t.created_at, t.started_at, t.finished_at
    FROM development_tasks t LEFT JOIN projects p ON p.id = t.project_id";

pub fn insert_planned(conn: &Connection, project_id: &str, title: &str, task_type: &str, plan: &[PlanStep]) -> AppResult<DevelopmentTask> {
    let id = new_id();
    let created = now_iso();
    let plan_json = serde_json::to_string(plan)?;
    conn.execute(
        "INSERT INTO development_tasks (id, project_id, title, task_type, status, plan_json, created_at) VALUES (?1, ?2, ?3, ?4, 'planned', ?5, ?6)",
        params![id, project_id, title, task_type, plan_json, created],
    )?;
    get(conn, &id)
}

pub fn get(conn: &Connection, id: &str) -> AppResult<DevelopmentTask> {
    conn.query_row(&format!("{TASK_SELECT} WHERE t.id = ?1"), [id], map_task)
        .optional()?
        .ok_or_else(|| AppError::not_found("Task not found"))
}

pub fn list(conn: &Connection, project_id: Option<&str>, limit: usize) -> AppResult<Vec<DevelopmentTask>> {
    let mut stmt = conn.prepare(&format!(
        "{TASK_SELECT} WHERE (?1 IS NULL OR t.project_id = ?1) ORDER BY t.created_at DESC LIMIT ?2"
    ))?;
    let rows = stmt.query_map(params![project_id, limit as i64], map_task)?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row?);
    }
    Ok(out)
}

pub fn set_status(conn: &Connection, id: &str, status: &str) -> AppResult<()> {
    if !["planned", "running", "completed", "failed", "cancelled"].contains(&status) {
        return Err(AppError::validation("Invalid task status"));
    }
    let now = now_iso();
    match status {
        "running" => conn.execute(
            "UPDATE development_tasks SET status = ?2, started_at = COALESCE(started_at, ?3) WHERE id = ?1",
            params![id, status, now],
        )?,
        "completed" | "failed" | "cancelled" => conn.execute(
            "UPDATE development_tasks SET status = ?2, finished_at = ?3 WHERE id = ?1",
            params![id, status, now],
        )?,
        _ => conn.execute(
            "UPDATE development_tasks SET status = ?2 WHERE id = ?1",
            params![id, status],
        )?,
    };
    Ok(())
}

pub fn set_report(conn: &Connection, id: &str, report: &str) -> AppResult<()> {
    conn.execute(
        "UPDATE development_tasks SET report = ?2 WHERE id = ?1",
        params![id, report],
    )?;
    Ok(())
}

pub fn add_log(conn: &Connection, task_id: &str, level: &str, message: &str) -> AppResult<()> {
    conn.execute(
        "INSERT INTO task_logs (task_id, level, message, created_at) VALUES (?1, ?2, ?3, ?4)",
        params![task_id, level, message, now_iso()],
    )?;
    Ok(())
}

pub fn logs(conn: &Connection, task_id: &str, limit: usize) -> AppResult<Vec<TaskLogEntry>> {
    let mut stmt = conn.prepare(
        "SELECT id, level, message, created_at FROM task_logs WHERE task_id = ?1 ORDER BY id DESC LIMIT ?2",
    )?;
    let rows = stmt.query_map(params![task_id, limit as i64], |row| {
        Ok(TaskLogEntry {
            id: row.get(0)?,
            level: row.get(1)?,
            message: row.get(2)?,
            created_at: row.get(3)?,
        })
    })?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row?);
    }
    out.reverse();
    Ok(out)
}

pub fn delete(conn: &Connection, id: &str) -> AppResult<()> {
    conn.execute("DELETE FROM development_tasks WHERE id = ?1", [id])?;
    Ok(())
}
