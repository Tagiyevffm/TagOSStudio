use rusqlite::{params, Connection, OptionalExtension, Row};

use super::{new_id, now_iso, parse_bool};
use crate::error::{AppError, AppResult};
use crate::models::{
    CommandHistoryEntry, DashboardSummary, Project, ProjectCommand, ProjectMetadata, RecentActivity,
    SavedCommand,
};
use crate::services::detector::Detection;

fn map_project(row: &Row<'_>) -> rusqlite::Result<Project> {
    let raw_meta: Option<String> = row.get("metadata_json")?;
    let mut metadata: ProjectMetadata = raw_meta
        .as_deref()
        .and_then(|raw| serde_json::from_str(raw).ok())
        .unwrap_or_default();
    if metadata.updated_at.is_empty() {
        metadata.updated_at = row.get::<_, Option<String>>("updated_at")?.unwrap_or_default();
    }
    if metadata.language.is_none() {
        metadata.language = row.get("language")?;
    }
    if metadata.framework.is_none() {
        metadata.framework = row.get("framework")?;
    }
    if metadata.version.is_none() {
        metadata.version = row.get("version")?;
    }
    if metadata.description.is_none() {
        metadata.description = row.get("description")?;
    }
    if metadata.git_remote.is_none() {
        metadata.git_remote = row.get("git_remote")?;
    }
    if metadata.git_branch.is_none() {
        metadata.git_branch = row.get("git_branch")?;
    }
    Ok(Project {
        id: row.get("id")?,
        name: row.get("name")?,
        path: row.get("path")?,
        project_type: row.get("project_type")?,
        package_manager: row.get("package_manager")?,
        is_git_repo: parse_bool(row.get::<_, i64>("is_git_repo")?),
        last_opened_at: row.get("last_opened_at")?,
        created_at: row.get("created_at")?,
        status: row.get("status")?,
        note_count: row.get("note_count")?,
        metadata,
    })
}

const PROJECT_SELECT: &str = "SELECT p.id, p.name, p.path, p.project_type, p.package_manager, p.is_git_repo,
    p.last_opened_at, p.created_at, p.status, m.language, m.framework, m.version, m.description,
    m.git_remote, m.git_branch, m.metadata_json, m.updated_at,
    (SELECT count(*) FROM project_notes n WHERE n.project_id = p.id) AS note_count
    FROM projects p LEFT JOIN project_metadata m ON m.project_id = p.id";

pub fn list(conn: &Connection) -> AppResult<Vec<Project>> {
    let mut stmt = conn.prepare(&format!("{PROJECT_SELECT} ORDER BY COALESCE(p.last_opened_at, p.created_at) DESC"))?;
    let rows = stmt.query_map([], map_project)?;
    let mut projects = Vec::new();
    for row in rows {
        projects.push(row?);
    }
    Ok(projects)
}

pub fn get(conn: &Connection, id: &str) -> AppResult<Project> {
    conn.query_row(
        &format!("{PROJECT_SELECT} WHERE p.id = ?1"),
        [id],
        map_project,
    )
    .optional()?
    .ok_or_else(|| AppError::not_found("Project not found"))
}

pub fn find_by_path(conn: &Connection, path: &str) -> AppResult<Option<Project>> {
    Ok(conn
        .query_row(
            &format!("{PROJECT_SELECT} WHERE lower(p.path) = lower(?1)"),
            [path],
            map_project,
        )
        .optional()?)
}

pub fn upsert(conn: &Connection, path: &str, detection: &Detection) -> AppResult<Project> {
    let existing = find_by_path(conn, path)?;
    let now = now_iso();
    let id = match &existing {
        Some(project) => project.id.clone(),
        None => new_id(),
    };
    let is_new = existing.is_none();
    if is_new {
        conn.execute(
            "INSERT INTO projects (id, name, path, project_type, package_manager, is_git_repo, created_at, status)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'active')",
            params![
                id,
                detection.name,
                path,
                detection.project_type,
                detection.package_manager,
                detection.is_git_repo as i64,
                now
            ],
        )?;
    } else {
        conn.execute(
            "UPDATE projects SET name = ?2, project_type = ?3, package_manager = ?4, is_git_repo = ?5 WHERE id = ?1",
            params![
                id,
                detection.name,
                detection.project_type,
                detection.package_manager,
                detection.is_git_repo as i64
            ],
        )?;
    }
    let metadata = detection.to_metadata();
    let metadata_json = serde_json::to_string(&metadata)?;
    conn.execute(
        "INSERT INTO project_metadata (project_id, language, framework, version, description, git_remote, git_branch, metadata_json, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
         ON CONFLICT(project_id) DO UPDATE SET language=excluded.language, framework=excluded.framework, version=excluded.version,
         description=excluded.description, git_remote=excluded.git_remote, git_branch=excluded.git_branch,
         metadata_json=excluded.metadata_json, updated_at=excluded.updated_at",
        params![
            id,
            metadata.language,
            metadata.framework,
            metadata.version,
            metadata.description,
            metadata.git_remote,
            metadata.git_branch,
            metadata_json,
            metadata.updated_at
        ],
    )?;
    get(conn, &id)
}

pub fn remove(conn: &Connection, id: &str) -> AppResult<()> {
    let changed = conn.execute("DELETE FROM projects WHERE id = ?1", [id])?;
    if changed == 0 {
        return Err(AppError::not_found("Project not found"));
    }
    Ok(())
}

pub fn touch(conn: &Connection, id: &str) -> AppResult<()> {
    conn.execute(
        "UPDATE projects SET last_opened_at = ?2 WHERE id = ?1",
        params![id, now_iso()],
    )?;
    Ok(())
}

pub fn set_status(conn: &Connection, id: &str, status: &str) -> AppResult<()> {
    if !["active", "archived"].contains(&status) {
        return Err(AppError::validation("Unknown project status"));
    }
    conn.execute(
        "UPDATE projects SET status = ?2 WHERE id = ?1",
        params![id, status],
    )?;
    Ok(())
}

pub fn list_commands(conn: &Connection, project_id: &str) -> AppResult<Vec<ProjectCommand>> {
    let mut stmt = conn.prepare(
        "SELECT id, project_id, label, command, cwd, created_at FROM project_commands WHERE project_id = ?1 ORDER BY created_at ASC",
    )?;
    let rows = stmt.query_map([project_id], |row| {
        Ok(ProjectCommand {
            id: row.get(0)?,
            project_id: row.get(1)?,
            label: row.get(2)?,
            command: row.get(3)?,
            cwd: row.get(4)?,
            created_at: row.get(5)?,
        })
    })?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row?);
    }
    Ok(out)
}

pub fn add_command(conn: &Connection, project_id: &str, label: &str, command: &str, cwd: Option<&str>) -> AppResult<ProjectCommand> {
    let id = new_id();
    let created = now_iso();
    conn.execute(
        "INSERT INTO project_commands (id, project_id, label, command, cwd, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![id, project_id, label, command, cwd, created],
    )?;
    Ok(ProjectCommand {
        id,
        project_id: project_id.to_string(),
        label: label.to_string(),
        command: command.to_string(),
        cwd: cwd.map(str::to_string),
        created_at: created,
    })
}

pub fn delete_command(conn: &Connection, id: &str) -> AppResult<()> {
    conn.execute("DELETE FROM project_commands WHERE id = ?1", [id])?;
    Ok(())
}

pub fn list_saved_commands(conn: &Connection, project_id: Option<&str>, limit: usize) -> AppResult<Vec<SavedCommand>> {
    let sql = "SELECT id, project_id, label, command, cwd, created_at FROM saved_commands
               WHERE (?1 IS NULL AND project_id IS NULL) OR project_id = ?1
               ORDER BY created_at DESC LIMIT ?2";
    let mut stmt = conn.prepare(sql)?;
    let rows = stmt.query_map(params![project_id, limit as i64], |row| {
        Ok(SavedCommand {
            id: row.get(0)?,
            project_id: row.get(1)?,
            label: row.get(2)?,
            command: row.get(3)?,
            cwd: row.get(4)?,
            created_at: row.get(5)?,
        })
    })?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row?);
    }
    Ok(out)
}

pub fn add_saved_command(conn: &Connection, project_id: Option<&str>, label: &str, command: &str, cwd: Option<&str>) -> AppResult<SavedCommand> {
    let id = new_id();
    let created = now_iso();
    conn.execute(
        "INSERT INTO saved_commands (id, project_id, label, command, cwd, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![id, project_id, label, command, cwd, created],
    )?;
    Ok(SavedCommand {
        id,
        project_id: project_id.map(str::to_string),
        label: label.to_string(),
        command: command.to_string(),
        cwd: cwd.map(str::to_string),
        created_at: created,
    })
}

pub fn delete_saved_command(conn: &Connection, id: &str) -> AppResult<()> {
    conn.execute("DELETE FROM saved_commands WHERE id = ?1", [id])?;
    Ok(())
}

pub fn add_history(conn: &Connection, project_id: Option<&str>, session_id: Option<&str>, command: &str, cwd: &str) -> AppResult<String> {
    let id = new_id();
    conn.execute(
        "INSERT INTO command_history (id, project_id, session_id, command, cwd, started_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![id, project_id, session_id, command, cwd, now_iso()],
    )?;
    Ok(id)
}

pub fn history(conn: &Connection, limit: usize, project_id: Option<&str>) -> AppResult<Vec<CommandHistoryEntry>> {
    let sql = "SELECT h.id, h.project_id, p.name, h.session_id, h.command, h.cwd, h.started_at
               FROM command_history h LEFT JOIN projects p ON p.id = h.project_id
               WHERE (?1 IS NULL OR h.project_id = ?1) ORDER BY h.started_at DESC LIMIT ?2";
    let mut stmt = conn.prepare(sql)?;
    let rows = stmt.query_map(params![project_id, limit as i64], |row| {
        Ok(CommandHistoryEntry {
            id: row.get(0)?,
            project_id: row.get(1)?,
            project_name: row.get(2)?,
            session_id: row.get(3)?,
            command: row.get(4)?,
            cwd: row.get(5)?,
            started_at: row.get(6)?,
        })
    })?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row?);
    }
    Ok(out)
}

pub fn recent_activity(conn: &Connection, limit: usize) -> AppResult<Vec<RecentActivity>> {
    let sql = "SELECT kind, title, detail, at, project_id FROM (
        SELECT 'project' AS kind, name AS title, 'Project registered' AS detail, COALESCE(last_opened_at, created_at) AS at, id AS project_id FROM projects
        UNION ALL
        SELECT 'note', title, kind, updated_at, project_id FROM project_notes
        UNION ALL
        SELECT 'release', title, 'Release ' || status, created_at, project_id FROM release_history
        UNION ALL
        SELECT 'conversation', title, 'AI thread', updated_at, project_id FROM conversations
        UNION ALL
        SELECT 'task', title, 'Autopilot ' || status, COALESCE(started_at, created_at), project_id FROM development_tasks
      ) ORDER BY at DESC LIMIT ?1";
    let mut stmt = conn.prepare(sql)?;
    let rows = stmt.query_map([limit as i64], |row| {
        Ok(RecentActivity {
            kind: row.get(0)?,
            title: row.get(1)?,
            detail: row.get(2)?,
            at: row.get(3)?,
            project_id: row.get(4)?,
        })
    })?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row?);
    }
    Ok(out)
}

pub fn dashboard(conn: &Connection) -> AppResult<DashboardSummary> {
    let threshold = (chrono::Utc::now() - chrono::Duration::days(7)).to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    let total_projects: i64 = conn.query_row("SELECT count(*) FROM projects", [], |r| r.get(0))?;
    let active_projects: i64 = conn.query_row(
        "SELECT count(*) FROM projects WHERE last_opened_at >= ?1",
        [&threshold],
        |r| r.get(0),
    )?;
    let git_projects: i64 = conn.query_row("SELECT count(*) FROM projects WHERE is_git_repo = 1", [], |r| r.get(0))?;
    let total_providers: i64 = conn.query_row("SELECT count(*) FROM ai_providers WHERE enabled = 1", [], |r| r.get(0))?;
    let connected_providers: i64 = conn.query_row(
        "SELECT count(*) FROM ai_providers WHERE enabled = 1 AND last_status = 'ok'",
        [],
        |r| r.get(0),
    )?;
    let configured_models: i64 = conn.query_row("SELECT count(*) FROM ai_models", [], |r| r.get(0))?;
    let notes_count: i64 = conn.query_row("SELECT count(*) FROM project_notes", [], |r| r.get(0))?;
    let conversations_count: i64 = conn.query_row("SELECT count(*) FROM conversations", [], |r| r.get(0))?;
    let releases_count: i64 = conn.query_row("SELECT count(*) FROM release_history", [], |r| r.get(0))?;
    let tasks_running: i64 = conn.query_row(
        "SELECT count(*) FROM development_tasks WHERE status = 'running'",
        [],
        |r| r.get(0),
    )?;
    Ok(DashboardSummary {
        total_projects,
        active_projects,
        git_projects,
        connected_providers,
        total_providers,
        configured_models,
        notes_count,
        conversations_count,
        releases_count,
        tasks_running,
        recent_activity: recent_activity(conn, 12)?,
        recent_commands: history(conn, 8, None)?,
        saved_commands: list_saved_commands(conn, None, 8)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::Db;
    use crate::services::detector::Detection;

    fn sample_detection() -> Detection {
        Detection {
            name: "Demo".into(),
            project_type: "node".into(),
            package_manager: Some("npm".into()),
            is_git_repo: true,
            language: Some("TypeScript".into()),
            framework: Some("React".into()),
            version: Some("1.2.3".into()),
            description: Some("demo project".into()),
            has_tests: true,
            build_command: Some("npm run build".into()),
            test_command: Some("npm test".into()),
            run_command: Some("npm run dev".into()),
            scripts: Vec::new(),
            markers: vec!["package.json".into()],
            git_remote: None,
            git_branch: Some("main".into()),
            extra: serde_json::json!({}),
        }
    }

    #[test]
    fn project_round_trip() {
        let db = Db::open_in_memory().expect("db");
        let project = db
            .with(|conn| upsert(conn, "C:\\demo", &sample_detection()))
            .expect("insert");
        assert_eq!(project.name, "Demo");
        assert_eq!(project.metadata.version.as_deref(), Some("1.2.3"));
        db.with(|conn| {
            touch(conn, &project.id)?;
            let projects = list(conn)?;
            assert_eq!(projects.len(), 1);
            assert!(projects[0].last_opened_at.is_some());
            let summary = dashboard(conn)?;
            assert_eq!(summary.total_projects, 1);
            remove(conn, &project.id)?;
            assert!(list(conn)?.is_empty());
            Ok(())
        })
        .expect("operations");
    }

    #[test]
    fn command_history_is_recorded() {
        let db = Db::open_in_memory().expect("db");
        db.with(|conn| {
            add_history(conn, None, None, "git status", "C:\\demo")?;
            let items = history(conn, 10, None)?;
            assert_eq!(items.len(), 1);
            assert_eq!(items[0].command, "git status");
            Ok(())
        })
        .expect("history");
    }
}
