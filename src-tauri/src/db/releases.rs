use rusqlite::{params, Connection, Row};

use super::{new_id, now_iso};
use crate::error::{AppError, AppResult};
use crate::models::ReleaseRecord;

fn map_release(row: &Row<'_>) -> rusqlite::Result<ReleaseRecord> {
    let checklist: String = row.get(5)?;
    Ok(ReleaseRecord {
        id: row.get(0)?,
        project_id: row.get(1)?,
        version: row.get(2)?,
        title: row.get(3)?,
        notes: row.get(4)?,
        checklist: serde_json::from_str(&checklist).unwrap_or_default(),
        status: row.get(6)?,
        created_at: row.get(7)?,
    })
}

pub fn list(conn: &Connection, project_id: &str) -> AppResult<Vec<ReleaseRecord>> {
    let mut stmt = conn.prepare(
        "SELECT id, project_id, version, title, notes, checklist_json, status, created_at
         FROM release_history WHERE project_id = ?1 ORDER BY created_at DESC",
    )?;
    let rows = stmt.query_map([project_id], map_release)?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row?);
    }
    Ok(out)
}

pub fn insert(
    conn: &Connection,
    project_id: &str,
    version: &str,
    title: &str,
    notes: &str,
    checklist: &[String],
    status: &str,
) -> AppResult<ReleaseRecord> {
    let id = new_id();
    let created = now_iso();
    let checklist_json = serde_json::to_string(checklist)?;
    conn.execute(
        "INSERT INTO release_history (id, project_id, version, title, notes, checklist_json, status, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![id, project_id, version, title, notes, checklist_json, status, created],
    )?;
    Ok(ReleaseRecord {
        id,
        project_id: project_id.to_string(),
        version: version.to_string(),
        title: title.to_string(),
        notes: notes.to_string(),
        checklist: checklist.to_vec(),
        status: status.to_string(),
        created_at: created,
    })
}

pub fn update_status(conn: &Connection, id: &str, status: &str) -> AppResult<()> {
    if !["draft", "ready", "published"].contains(&status) {
        return Err(AppError::validation("Invalid release status"));
    }
    conn.execute("UPDATE release_history SET status = ?2 WHERE id = ?1", params![id, status])?;
    Ok(())
}

pub fn delete(conn: &Connection, id: &str) -> AppResult<()> {
    conn.execute("DELETE FROM release_history WHERE id = ?1", [id])?;
    Ok(())
}
