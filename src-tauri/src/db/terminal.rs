use rusqlite::{params, Connection};

use super::now_iso;
use crate::error::AppResult;

pub fn insert_session(
    conn: &Connection,
    id: &str,
    project_id: Option<&str>,
    cwd: &str,
    shell: &str,
    title: &str,
    started_at: &str,
) -> AppResult<()> {
    conn.execute(
        "INSERT INTO terminal_sessions (id, project_id, cwd, shell, title, status, started_at) VALUES (?1, ?2, ?3, ?4, ?5, 'running', ?6)",
        params![id, project_id, cwd, shell, title, started_at],
    )?;
    Ok(())
}

pub fn end_session(conn: &Connection, id: &str) -> AppResult<()> {
    conn.execute(
        "UPDATE terminal_sessions SET status = 'ended', ended_at = ?2 WHERE id = ?1 AND status = 'running'",
        params![id, now_iso()],
    )?;
    Ok(())
}

pub fn mark_stale_sessions(conn: &Connection) -> AppResult<()> {
    conn.execute(
        "UPDATE terminal_sessions SET status = 'ended', ended_at = COALESCE(ended_at, ?1) WHERE status = 'running'",
        [now_iso()],
    )?;
    Ok(())
}


