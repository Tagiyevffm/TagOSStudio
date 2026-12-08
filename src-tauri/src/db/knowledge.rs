use rusqlite::{params, Connection, OptionalExtension, Row};

use super::{new_id, now_iso, validate_text};
use crate::error::{AppError, AppResult};
use crate::models::Note;

pub const NOTE_KINDS: [&str; 7] = ["note", "session", "decision", "bug", "solution", "todo", "doc"];

fn map_note(row: &Row<'_>) -> rusqlite::Result<Note> {
    Ok(Note {
        id: row.get(0)?,
        project_id: row.get(1)?,
        project_name: row.get(2)?,
        kind: row.get(3)?,
        title: row.get(4)?,
        content: row.get(5)?,
        created_at: row.get(6)?,
        updated_at: row.get(7)?,
    })
}

const NOTE_SELECT: &str = "SELECT n.id, n.project_id, COALESCE(p.name, 'Unknown'), n.kind, n.title, n.content, n.created_at, n.updated_at
    FROM project_notes n LEFT JOIN projects p ON p.id = n.project_id";

pub fn list(conn: &Connection, project_id: Option<&str>, kind: Option<&str>, query: Option<&str>) -> AppResult<Vec<Note>> {
    let search = query
        .filter(|q| !q.trim().is_empty())
        .map(|q| {
            format!(
                "%{}%",
                q.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_")
            )
        });
    let match_text = |column: &str| {
        format!("({column} LIKE ?3 ESCAPE '\\' OR ?3 LIKE '%\\%%' ESCAPE '\\')")
    };
    let mut stmt = conn.prepare(&format!(
        "{NOTE_SELECT} WHERE (?1 IS NULL OR n.project_id = ?1) AND (?2 IS NULL OR n.kind = ?2)
         AND (?3 IS NULL OR {} OR {})
         ORDER BY n.updated_at DESC LIMIT 1000",
        match_text("n.title"),
        match_text("n.content"),
    ))?;
    let rows = stmt.query_map(params![project_id, kind, search], map_note)?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row?);
    }
    Ok(out)
}

pub fn get(conn: &Connection, id: &str) -> AppResult<Note> {
    conn.query_row(
        &format!("{NOTE_SELECT} WHERE n.id = ?1"),
        [id],
        map_note,
    )
    .optional()?
    .ok_or_else(|| AppError::not_found("Note not found"))
}

pub fn create(conn: &Connection, project_id: &str, kind: &str, title: &str, content: &str) -> AppResult<Note> {
    validate_text(title, "Title", 300)?;
    if !NOTE_KINDS.contains(&kind) {
        return Err(AppError::validation("Unknown note type"));
    }
    let exists: i64 = conn.query_row(
        "SELECT count(*) FROM projects WHERE id = ?1",
        [project_id],
        |r| r.get(0),
    )?;
    if exists == 0 {
        return Err(AppError::not_found("Project not found"));
    }
    let id = new_id();
    let now = now_iso();
    conn.execute(
        "INSERT INTO project_notes (id, project_id, kind, title, content, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![id, project_id, kind, title.trim(), content, now, now],
    )?;
    get(conn, &id)
}

pub fn update(conn: &Connection, id: &str, kind: &str, title: &str, content: &str) -> AppResult<Note> {
    validate_text(title, "Title", 300)?;
    if !NOTE_KINDS.contains(&kind) {
        return Err(AppError::validation("Unknown note type"));
    }
    let changed = conn.execute(
        "UPDATE project_notes SET kind = ?2, title = ?3, content = ?4, updated_at = ?5 WHERE id = ?1",
        params![id, kind, title.trim(), content, now_iso()],
    )?;
    if changed == 0 {
        return Err(AppError::not_found("Note not found"));
    }
    get(conn, id)
}

pub fn delete(conn: &Connection, id: &str) -> AppResult<()> {
    let changed = conn.execute("DELETE FROM project_notes WHERE id = ?1", [id])?;
    if changed == 0 {
        return Err(AppError::not_found("Note not found"));
    }
    Ok(())
}

pub fn counts(conn: &Connection) -> AppResult<Vec<(String, i64)>> {
    let mut stmt = conn.prepare("SELECT kind, count(*) FROM project_notes GROUP BY kind")?;
    let rows = stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row?);
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{projects, Db};
    use crate::services::detector::Detection;

    fn seed_project(conn: &Connection) -> String {
        let detection = Detection {
            name: "Notes Demo".into(),
            project_type: "rust".into(),
            package_manager: None,
            is_git_repo: false,
            language: Some("Rust".into()),
            framework: None,
            version: None,
            description: None,
            has_tests: false,
            build_command: None,
            test_command: None,
            run_command: None,
            scripts: Vec::new(),
            markers: vec!["Cargo.toml".into()],
            git_remote: None,
            git_branch: None,
            extra: serde_json::json!({}),
        };
        projects::upsert(conn, "C:\\notes-demo", &detection).expect("project").id
    }

    #[test]
    fn notes_crud_and_search() {
        let db = Db::open_in_memory().expect("db");
        db.with(|conn| {
            let project_id = seed_project(conn);
            let note = create(conn, &project_id, "bug", "Parser crash", "stack overflow in 100% case")?;
            assert_eq!(get(conn, &note.id)?.title, "Parser crash");
            update(conn, &note.id, "solution", "Parser fix", "fixed with ? operator")?;
            assert_eq!(list(conn, Some(&project_id), Some("solution"), Some("fixed"))?.len(), 1);
            assert_eq!(list(conn, None, None, Some("100%"))?.len(), 1);
            assert_eq!(list(conn, None, None, Some("100%"))?[0].kind, "solution");
            delete(conn, &note.id)?;
            assert!(list(conn, None, None, None)?.is_empty());
            assert!(create(conn, &project_id, "bogus", "x", "y").is_err());
            Ok(())
        })
        .expect("notes");
    }
}
