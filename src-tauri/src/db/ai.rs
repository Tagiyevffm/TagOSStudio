use rusqlite::{params, Connection, OptionalExtension, Row};

use super::{new_id, now_iso, parse_bool};
use crate::error::{AppError, AppResult};
use crate::models::{AiModel, AiProvider, ChatMessage, Conversation};

pub struct ProviderDraft {
    pub name: String,
    pub kind: String,
    pub base_url: String,
    pub default_model: Option<String>,
    pub enabled: bool,
    pub has_key: bool,
    pub credential_key: Option<String>,
}

pub struct FetchedModel {
    pub name: String,
    pub size_bytes: Option<i64>,
    pub modified_at: Option<String>,
}

fn map_provider(row: &Row<'_>) -> rusqlite::Result<AiProvider> {
    Ok(AiProvider {
        id: row.get(0)?,
        name: row.get(1)?,
        kind: row.get(2)?,
        base_url: row.get(3)?,
        default_model: row.get(4)?,
        enabled: parse_bool(row.get::<_, i64>(5)?),
        has_key: parse_bool(row.get::<_, i64>(6)?),
        last_status: row.get(7)?,
        last_checked_at: row.get(8)?,
        created_at: row.get(9)?,
    })
}

pub fn list_providers(conn: &Connection) -> AppResult<Vec<AiProvider>> {
    let mut stmt = conn.prepare(
        "SELECT id, name, kind, base_url, default_model, enabled, has_key, last_status, last_checked_at, created_at
         FROM ai_providers ORDER BY created_at ASC",
    )?;
    let rows = stmt.query_map([], map_provider)?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row?);
    }
    Ok(out)
}

pub fn get_provider(conn: &Connection, id: &str) -> AppResult<AiProvider> {
    conn.query_row(
        "SELECT id, name, kind, base_url, default_model, enabled, has_key, last_status, last_checked_at, created_at
         FROM ai_providers WHERE id = ?1",
        [id],
        map_provider,
    )
    .optional()?
    .ok_or_else(|| AppError::not_found("AI provider not found"))
}

pub fn insert_provider(conn: &Connection, draft: &ProviderDraft) -> AppResult<AiProvider> {
    let id = new_id();
    let created = now_iso();
    conn.execute(
        "INSERT INTO ai_providers (id, name, kind, base_url, default_model, enabled, credential_key, has_key, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![
            id,
            draft.name,
            draft.kind,
            draft.base_url,
            draft.default_model,
            draft.enabled as i64,
            draft.credential_key,
            draft.has_key as i64,
            created
        ],
    )?;
    get_provider(conn, &id)
}

pub fn update_provider(conn: &Connection, id: &str, draft: &ProviderDraft) -> AppResult<AiProvider> {
    let changed = conn.execute(
        "UPDATE ai_providers SET name=?2, kind=?3, base_url=?4, default_model=?5, enabled=?6, has_key=?7 WHERE id=?1",
        params![
            id,
            draft.name,
            draft.kind,
            draft.base_url,
            draft.default_model,
            draft.enabled as i64,
            draft.has_key as i64
        ],
    )?;
    if changed == 0 {
        return Err(AppError::not_found("AI provider not found"));
    }
    get_provider(conn, id)
}

pub fn delete_provider(conn: &Connection, id: &str) -> AppResult<()> {
    let changed = conn.execute("DELETE FROM ai_providers WHERE id = ?1", [id])?;
    if changed == 0 {
        return Err(AppError::not_found("AI provider not found"));
    }
    Ok(())
}

pub fn set_status(conn: &Connection, id: &str, status: &str) -> AppResult<()> {
    conn.execute(
        "UPDATE ai_providers SET last_status = ?2, last_checked_at = ?3 WHERE id = ?1",
        params![id, status, now_iso()],
    )?;
    Ok(())
}

pub fn set_has_key(conn: &Connection, id: &str, has_key: bool) -> AppResult<()> {
    conn.execute(
        "UPDATE ai_providers SET has_key = ?2 WHERE id = ?1",
        params![id, has_key as i64],
    )?;
    Ok(())
}

pub fn replace_models(conn: &Connection, provider_id: &str, models: &[FetchedModel]) -> AppResult<()> {
    let tx = conn.unchecked_transaction()?;
    tx.execute("DELETE FROM ai_models WHERE provider_id = ?1", [provider_id])?;
    for model in models {
        tx.execute(
            "INSERT INTO ai_models (id, provider_id, name, size_bytes, modified_at, details_json) VALUES (?1, ?2, ?3, ?4, ?5, '{}')",
            params![new_id(), provider_id, model.name, model.size_bytes, model.modified_at],
        )?;
    }
    tx.commit()?;
    Ok(())
}

pub fn list_models(conn: &Connection, provider_id: &str) -> AppResult<Vec<AiModel>> {
    let mut stmt = conn.prepare(
        "SELECT id, provider_id, name, size_bytes, modified_at FROM ai_models WHERE provider_id = ?1 ORDER BY name ASC",
    )?;
    let rows = stmt.query_map([provider_id], |row| {
        Ok(AiModel {
            id: row.get(0)?,
            provider_id: row.get(1)?,
            name: row.get(2)?,
            size_bytes: row.get(3)?,
            modified_at: row.get(4)?,
        })
    })?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row?);
    }
    Ok(out)
}

pub fn list_conversations(conn: &Connection, project_id: Option<&str>) -> AppResult<Vec<Conversation>> {
    let mut stmt = conn.prepare(
        "SELECT c.id, c.project_id, p.name, c.provider_id, c.title, c.model, c.created_at, c.updated_at,
         (SELECT count(*) FROM messages m WHERE m.conversation_id = c.id)
         FROM conversations c LEFT JOIN projects p ON p.id = c.project_id
         WHERE (?1 IS NULL OR c.project_id = ?1) ORDER BY c.updated_at DESC LIMIT 200",
    )?;
    let rows = stmt.query_map([project_id], |row| {
        Ok(Conversation {
            id: row.get(0)?,
            project_id: row.get(1)?,
            project_name: row.get(2)?,
            provider_id: row.get(3)?,
            title: row.get(4)?,
            model: row.get(5)?,
            created_at: row.get(6)?,
            updated_at: row.get(7)?,
            message_count: row.get(8)?,
        })
    })?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row?);
    }
    Ok(out)
}

pub fn get_conversation(conn: &Connection, id: &str) -> AppResult<Conversation> {
    conn.query_row(
        "SELECT c.id, c.project_id, p.name, c.provider_id, c.title, c.model, c.created_at, c.updated_at,
         (SELECT count(*) FROM messages m WHERE m.conversation_id = c.id)
         FROM conversations c LEFT JOIN projects p ON p.id = c.project_id WHERE c.id = ?1",
        [id],
        |row| {
            Ok(Conversation {
                id: row.get(0)?,
                project_id: row.get(1)?,
                project_name: row.get(2)?,
                provider_id: row.get(3)?,
                title: row.get(4)?,
                model: row.get(5)?,
                created_at: row.get(6)?,
                updated_at: row.get(7)?,
                message_count: row.get(8)?,
            })
        },
    )
    .optional()?
    .ok_or_else(|| AppError::not_found("Conversation not found"))
}

pub fn create_conversation(
    conn: &Connection,
    provider_id: Option<&str>,
    project_id: Option<&str>,
    title: &str,
    model: Option<&str>,
) -> AppResult<Conversation> {
    let id = new_id();
    let now = now_iso();
    conn.execute(
        "INSERT INTO conversations (id, project_id, provider_id, title, model, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![id, project_id, provider_id, title.trim(), model, now, now],
    )?;
    get_conversation(conn, &id)
}

pub fn rename_conversation(conn: &Connection, id: &str, title: &str) -> AppResult<()> {
    conn.execute(
        "UPDATE conversations SET title = ?2, updated_at = ?3 WHERE id = ?1",
        params![id, title.trim(), now_iso()],
    )?;
    Ok(())
}

pub fn touch_conversation(conn: &Connection, id: &str, model: Option<&str>) -> AppResult<()> {
    conn.execute(
        "UPDATE conversations SET updated_at = ?2, model = COALESCE(?3, model) WHERE id = ?1",
        params![id, now_iso(), model],
    )?;
    Ok(())
}

pub fn delete_conversation(conn: &Connection, id: &str) -> AppResult<()> {
    conn.execute("DELETE FROM conversations WHERE id = ?1", [id])?;
    Ok(())
}

pub fn messages(conn: &Connection, conversation_id: &str, limit: usize) -> AppResult<Vec<ChatMessage>> {
    let mut stmt = conn.prepare(
        "SELECT id, conversation_id, role, content, created_at FROM messages WHERE conversation_id = ?1 ORDER BY created_at DESC, rowid DESC LIMIT ?2",
    )?;
    let rows = stmt.query_map(params![conversation_id, limit as i64], |row| {
        Ok(ChatMessage {
            id: row.get(0)?,
            conversation_id: row.get(1)?,
            role: row.get(2)?,
            content: row.get(3)?,
            created_at: row.get(4)?,
        })
    })?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row?);
    }
    out.reverse();
    Ok(out)
}

pub fn add_message(conn: &Connection, conversation_id: &str, role: &str, content: &str) -> AppResult<ChatMessage> {
    if !["user", "assistant", "system"].contains(&role) {
        return Err(AppError::validation("Invalid message role"));
    }
    let id = new_id();
    let created = now_iso();
    conn.execute(
        "INSERT INTO messages (id, conversation_id, role, content, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
        params![id, conversation_id, role, content, created],
    )?;
    conn.execute(
        "UPDATE conversations SET updated_at = ?2 WHERE id = ?1",
        params![conversation_id, created],
    )?;
    Ok(ChatMessage {
        id,
        conversation_id: conversation_id.to_string(),
        role: role.to_string(),
        content: content.to_string(),
        created_at: created,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::Db;

    fn draft() -> ProviderDraft {
        ProviderDraft {
            name: "Local".into(),
            kind: "ollama".into(),
            base_url: "http://127.0.0.1:11434".into(),
            default_model: Some("llama3.2".into()),
            enabled: true,
            has_key: false,
            credential_key: None,
        }
    }

    #[test]
    fn provider_and_conversation_round_trip() {
        let db = Db::open_in_memory().expect("db");
        db.with(|conn| {
            let provider = insert_provider(conn, &draft())?;
            assert_eq!(provider.name, "Local");
            set_status(conn, &provider.id, "ok")?;
            assert_eq!(get_provider(conn, &provider.id)?.last_status.as_deref(), Some("ok"));
            let conversation = create_conversation(conn, Some(&provider.id), None, "Test chat", Some("llama3.2"))?;
            add_message(conn, &conversation.id, "user", "hi")?;
            let msgs = messages(conn, &conversation.id, 10)?;
            assert_eq!(msgs.len(), 1);
            assert_eq!(list_conversations(conn, None)?.len(), 1);
            delete_provider(conn, &provider.id)?;
            // Deleting a provider keeps conversations and clears their provider link.
            let kept = get_conversation(conn, &conversation.id)?;
            assert!(kept.provider_id.is_none());
            delete_provider(conn, &provider.id).expect_err("provider already deleted");
            Ok(())
        })
        .expect("ai db");
    }
}