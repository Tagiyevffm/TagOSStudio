use std::path::Path;
use std::sync::atomic::Ordering;
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, State};

use crate::commands::{ensure_confirmed, project_by_id};
use crate::db::{self, ai as ai_db};
use crate::error::{AppError, AppResult};
use crate::models::{AiModel, AiProvider, ChatMessage, Conversation, Project};
use crate::services::agent::{self, AgentTools};
use crate::services::ai as ai_service;
use crate::services::credential;
use crate::state::AppState;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderInput {
    pub name: String,
    pub kind: String,
    pub base_url: String,
    pub default_model: Option<String>,
    pub enabled: bool,
    pub api_key: Option<String>,
    pub clear_key: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderTestResult {
    pub message: String,
    pub models: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GithubTokenStatus {
    pub configured: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiChatRequest {
    pub provider_id: String,
    pub model: Option<String>,
    pub project_id: Option<String>,
    pub conversation_id: Option<String>,
    pub message: String,
    pub request_id: Option<String>,
    #[serde(default)]
    pub agent_mode: bool,
    #[serde(default)]
    pub allow_write: bool,
    #[serde(default)]
    pub allow_shell: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiChatResponse {
    pub conversation: Conversation,
    pub user_message: ChatMessage,
    pub assistant_message: ChatMessage,
    pub request_id: String,
}

fn validate_kind(kind: &str) -> AppResult<()> {
    if !["ollama", "openai", "openai-compatible", "custom"].contains(&kind) {
        return Err(AppError::validation("Unsupported AI provider type"));
    }
    Ok(())
}

fn normalize_base_url(kind: &str, value: &str) -> AppResult<String> {
    let trimmed = value.trim().trim_end_matches('/');
    let fallback = match kind {
        "ollama" => "http://127.0.0.1:11434",
        "openai" => "https://api.openai.com/v1",
        _ => "",
    };
    let url = if trimmed.is_empty() { fallback } else { trimmed };
    if url.is_empty() {
        return Err(AppError::validation("A base URL is required"));
    }
    if !url.starts_with("http://") && !url.starts_with("https://") {
        return Err(AppError::validation("The base URL must start with http:// or https://"));
    }
    if url.len() > 500 {
        return Err(AppError::validation("The base URL is too long"));
    }
    Ok(url.to_string())
}

#[tauri::command]
pub fn list_providers(state: State<'_, AppState>) -> AppResult<Vec<AiProvider>> {
    state.db.with(ai_db::list_providers)
}

#[tauri::command]
pub fn create_provider(state: State<'_, AppState>, input: ProviderInput) -> AppResult<AiProvider> {
    validate_kind(&input.kind)?;
    db::validate_text(&input.name, "Provider name", 80)?;
    let base_url = normalize_base_url(&input.kind, &input.base_url)?;
    let draft = ai_db::ProviderDraft {
        name: input.name.trim().to_string(),
        kind: input.kind.clone(),
        base_url,
        default_model: input.default_model.map(|m| m.trim().to_string()).filter(|m| !m.is_empty()),
        enabled: input.enabled,
        has_key: false,
        credential_key: None,
    };
    let provider = state.db.with(|conn| ai_db::insert_provider(conn, &draft))?;
    if let Some(key) = input.api_key.filter(|k| !k.trim().is_empty()) {
        if let Err(err) = credential::set_secret(&credential::provider_key(&provider.id), key.trim()) {
            let _ = state.db.with(|conn| ai_db::delete_provider(conn, &provider.id));
            return Err(err);
        }
        state.db.with(|conn| ai_db::set_has_key(conn, &provider.id, true))?;
    }
    log::info!("AI provider added: {} ({})", provider.name, provider.kind);
    state.db.with(|conn| ai_db::get_provider(conn, &provider.id))
}

#[tauri::command]
pub fn update_provider(state: State<'_, AppState>, id: String, input: ProviderInput) -> AppResult<AiProvider> {
    validate_kind(&input.kind)?;
    db::validate_text(&input.name, "Provider name", 80)?;
    let existing = state.db.with(|conn| ai_db::get_provider(conn, &id))?;
    let base_url = normalize_base_url(&input.kind, &input.base_url)?;
    let mut has_key = existing.has_key;
    if input.clear_key {
        credential::delete_secret(&credential::provider_key(&id))?;
        has_key = false;
    }
    if let Some(key) = input.api_key.filter(|k| !k.trim().is_empty()) {
        credential::set_secret(&credential::provider_key(&id), key.trim())?;
        has_key = true;
    }
    let draft = ai_db::ProviderDraft {
        name: input.name.trim().to_string(),
        kind: input.kind.clone(),
        base_url,
        default_model: input.default_model.map(|m| m.trim().to_string()).filter(|m| !m.is_empty()),
        enabled: input.enabled,
        has_key,
        credential_key: existing.has_key.then(|| credential::provider_key(&id)),
    };
    state.db.with(|conn| ai_db::update_provider(conn, &id, &draft))
}

#[tauri::command]
pub fn delete_provider(state: State<'_, AppState>, id: String, confirmed: bool) -> AppResult<()> {
    ensure_confirmed(confirmed, "Deleting an AI provider")?;
    let provider = state.db.with(|conn| ai_db::get_provider(conn, &id))?;
    state.db.with(|conn| ai_db::delete_provider(conn, &id))?;
    let _ = credential::delete_secret(&credential::provider_key(&id));
    log::info!("AI provider removed: {}", provider.name);
    Ok(())
}

#[tauri::command]
pub async fn test_provider(state: State<'_, AppState>, id: String) -> AppResult<ProviderTestResult> {
    let provider = state.db.with(|conn| ai_db::get_provider(conn, &id))?;
    let key = if provider.has_key {
        credential::get_secret(&credential::provider_key(&provider.id))?
    } else {
        None
    };
    match ai_service::list_models(&provider, key.as_deref()).await {
        Ok(models) => {
            state.db.with(|conn| ai_db::set_status(conn, &id, "ok"))?;
            Ok(ProviderTestResult {
                message: format!("Connected. {} model(s) available.", models.len()),
                models: models.into_iter().map(|m| m.name).collect(),
            })
        }
        Err(err) => {
            let reason = err.to_string();
            let capped: String = reason.chars().take(300).collect();
            let _ = state.db.with(|conn| ai_db::set_status(conn, &id, &format!("error: {capped}")));
            Err(err)
        }
    }
}

#[tauri::command]
pub async fn refresh_models(state: State<'_, AppState>, provider_id: String) -> AppResult<Vec<AiModel>> {
    let provider = state.db.with(|conn| ai_db::get_provider(conn, &provider_id))?;
    let key = if provider.has_key {
        credential::get_secret(&credential::provider_key(&provider.id))?
    } else {
        None
    };
    let models = ai_service::list_models(&provider, key.as_deref()).await?;
    let fetched: Vec<ai_db::FetchedModel> = models
        .iter()
        .map(|m| ai_db::FetchedModel {
            name: m.name.clone(),
            size_bytes: m.size_bytes,
            modified_at: m.modified_at.clone(),
        })
        .collect();
    state.db.with(|conn| ai_db::replace_models(conn, &provider_id, &fetched))?;
    state.db.with(|conn| ai_db::set_status(conn, &provider_id, "ok"))?;
    state.db.with(|conn| ai_db::list_models(conn, &provider_id))
}

#[tauri::command]
pub fn list_models(state: State<'_, AppState>, provider_id: String) -> AppResult<Vec<AiModel>> {
    state.db.with(|conn| ai_db::list_models(conn, &provider_id))
}

#[tauri::command]
pub fn list_conversations(state: State<'_, AppState>, project_id: Option<String>) -> AppResult<Vec<Conversation>> {
    state.db.with(|conn| ai_db::list_conversations(conn, project_id.as_deref()))
}

#[tauri::command]
pub fn conversation_messages(state: State<'_, AppState>, id: String, limit: Option<usize>) -> AppResult<Vec<ChatMessage>> {
    state.db.with(|conn| ai_db::messages(conn, &id, limit.unwrap_or(200).clamp(1, 500)))
}

#[tauri::command]
pub fn rename_conversation(state: State<'_, AppState>, id: String, title: String) -> AppResult<()> {
    db::validate_text(&title, "Conversation title", 200)?;
    state.db.with(|conn| ai_db::rename_conversation(conn, &id, title.trim()))
}

#[tauri::command]
pub fn delete_conversation(state: State<'_, AppState>, id: String, confirmed: bool) -> AppResult<()> {
    ensure_confirmed(confirmed, "Deleting a conversation")?;
    state.db.with(|conn| ai_db::delete_conversation(conn, &id))
}

const MAX_AGENT_STEPS: usize = 12;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct AgentStepEvent {
    request_id: String,
    step: usize,
    tool: String,
    target: String,
    status: String,
    detail: String,
}

fn emit_agent_step(
    app: &AppHandle,
    request_id: &str,
    step: usize,
    tool: &str,
    target: &str,
    status: &str,
    detail: &str,
) {
    let _ = app.emit(
        "ai://agent",
        AgentStepEvent {
            request_id: request_id.to_string(),
            step,
            tool: tool.to_string(),
            target: target.to_string(),
            status: status.to_string(),
            detail: detail.to_string(),
        },
    );
}

fn snippet(text: &str, limit: usize) -> String {
    let cleaned = text.replace('\n', " ");
    let mut out: String = cleaned.chars().take(limit).collect();
    if cleaned.chars().count() > limit {
        out.push('\u{2026}');
    }
    out
}

#[allow(clippy::too_many_arguments)]
async fn run_agent_turn(
    app: &AppHandle,
    state: &AppState,
    provider: &AiProvider,
    model: &str,
    conversation_id: &str,
    project: &Project,
    prompt: &[(String, String)],
    request_id: &str,
    cancel: Arc<std::sync::atomic::AtomicBool>,
    allow_write: bool,
    allow_shell: bool,
) -> AppResult<String> {
    let tools = AgentTools::new(Path::new(&project.path), allow_write, allow_shell)?;
    let mut messages: Vec<(String, String)> = prompt.to_vec();
    let mut final_text = String::new();
    for step in 0..MAX_AGENT_STEPS {
        if cancel.load(Ordering::SeqCst) {
            return Err(AppError::message("Generation stopped by user"));
        }
        let reply = ai_service::stream_completion(
            app,
            provider,
            model,
            &messages,
            request_id,
            cancel.clone(),
            false,
        )
        .await?;
        let Some(call) = agent::parse_tool_call(&reply) else {
            final_text = reply;
            if !final_text.trim().is_empty() {
                ai_service::emit_text(app, request_id, &final_text);
            }
            break;
        };
        messages.push(("assistant".to_string(), reply));
        let target = agent::tool_target(&call);
        emit_agent_step(app, request_id, step, &call.name, &target, "running", "");
        let tool_name = call.name.clone();
        let outcome = {
            let tools = tools.clone();
            let call = call.clone();
            tokio::task::spawn_blocking(move || tools.execute(&call))
                .await
                .map_err(|err| AppError::message(format!("Tool execution failed: {err}")))?
        };
        let summary = agent::tool_summary_json(&tool_name, &outcome);
        if let Err(err) =
            state
                .db
                .with(|conn| ai_db::add_message(conn, conversation_id, "tool", &summary))
        {
            log::warn!("Could not store the agent step: {err}");
        }
        emit_agent_step(
            app,
            request_id,
            step,
            &tool_name,
            &target,
            if outcome.ok { "ok" } else { "error" },
            &snippet(&outcome.output, 180),
        );
        let tool_text: String = outcome.output.chars().take(12_000).collect();
        messages.push((
            "user".to_string(),
            format!("Tool result for {}:\n{}", tool_name, tool_text),
        ));
    }
    if final_text.trim().is_empty() {
        return Err(AppError::message(
            "The model kept requesting tools without writing an answer. Ask again with a smaller scope.",
        ));
    }
    Ok(final_text)
}

#[tauri::command]
pub async fn ai_chat(app: AppHandle, state: State<'_, AppState>, request: AiChatRequest) -> AppResult<AiChatResponse> {
    let message = request.message.trim();
    if message.is_empty() {
        return Err(AppError::validation("Enter a message"));
    }
    if message.len() > 32_000 {
        return Err(AppError::validation("Message exceeds 32,000 characters"));
    }
    let provider = state.db.with(|conn| ai_db::get_provider(conn, &request.provider_id))?;
    if !provider.enabled {
        return Err(AppError::validation("This AI provider is disabled"));
    }
    let model = request
        .model
        .as_deref()
        .map(str::trim)
        .filter(|m| !m.is_empty())
        .map(str::to_string)
        .or_else(|| provider.default_model.clone())
        .ok_or_else(|| AppError::validation("Select a model for this provider"))?;
    if let Some(project_id) = &request.project_id {
        project_by_id(&state, project_id)?;
    }
    let project = match &request.project_id {
        Some(project_id) => Some(state.db.with(|conn| db::projects::get(conn, project_id))?),
        None => None,
    };
    let conversation = match &request.conversation_id {
        Some(conversation_id) => {
            let conversation = state.db.with(|conn| ai_db::get_conversation(conn, conversation_id))?;
            if conversation.provider_id.as_deref() != Some(provider.id.as_str()) {
                return Err(AppError::validation(
                    "This conversation belongs to a different AI provider. Start a new conversation.",
                ));
            }
            if conversation.project_id != request.project_id {
                return Err(AppError::validation(
                    "This conversation belongs to a different project. Start a new conversation.",
                ));
            }
            conversation
        }
        None => {
            let title: String = message.chars().take(60).collect::<String>().replace('\n', " ");
            state.db.with(|conn| {
                ai_db::create_conversation(
                    conn,
                    Some(&provider.id),
                    request.project_id.as_deref(),
                    &title,
                    Some(&model),
                )
            })?
        }
    };
    let user_message = state.db.with(|conn| ai_db::add_message(conn, &conversation.id, "user", message))?;
    let history = state.db.with(|conn| ai_db::messages(conn, &conversation.id, 60))?;
    let mut prompt: Vec<(String, String)> = Vec::new();
    prompt.push(("system".to_string(), ai_service::build_system_prompt(project.as_ref())));
    let mut budget = 40_000usize;
    let mut selected: Vec<(String, String)> = Vec::new();
    for item in history.iter().rev() {
        if !matches!(item.role.as_str(), "user" | "assistant") {
            continue;
        }
        let content: String = item.content.chars().take(12_000).collect();
        let cost = content.len() + 20;
        if !selected.is_empty() && cost > budget {
            break;
        }
        budget = budget.saturating_sub(cost);
        selected.push((item.role.clone(), content));
    }
    selected.reverse();
    prompt.extend(selected);

    let request_id = request
        .request_id
        .as_deref()
        .map(str::trim)
        .filter(|id| !id.is_empty() && id.len() <= 80)
        .map(str::to_string)
        .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    let cancel = state.ai.register(&request_id);
    let stream_result = if request.agent_mode {
        let project = project.as_ref().ok_or_else(|| {
            AppError::validation("Agent mode needs a project. Pick one from the project switcher.")
        })?;
        let agent_prompt = agent::system_prompt(project, request.allow_write, request.allow_shell);
        prompt[0] = ("system".to_string(), agent_prompt);
        run_agent_turn(
            &app,
            &state,
            &provider,
            &model,
            &conversation.id,
            project,
            &prompt,
            &request_id,
            cancel.clone(),
            request.allow_write,
            request.allow_shell,
        )
        .await
    } else {
        ai_service::stream_completion(
            &app,
            &provider,
            &model,
            &prompt,
            &request_id,
            cancel,
            true,
        )
        .await
    };
    state.ai.release(&request_id);
    let content = match stream_result {
        Ok(content) => content,
        Err(err) => {
            ai_service::emit_error(&app, &request_id, &err.to_string());
            return Err(err);
        }
    };
    let assistant_message = state.db.with(|conn| {
        let message = ai_db::add_message(conn, &conversation.id, "assistant", &content)?;
        ai_db::touch_conversation(conn, &conversation.id, Some(&model))?;
        Ok(message)
    })?;
    let conversation = state.db.with(|conn| ai_db::get_conversation(conn, &conversation.id))?;
    ai_service::emit_done(&app, &request_id);
    Ok(AiChatResponse {
        conversation,
        user_message,
        assistant_message,
        request_id,
    })
}

#[tauri::command]
pub fn ai_cancel(state: State<'_, AppState>, request_id: String) -> bool {
    state.ai.cancel(&request_id)
}

#[tauri::command]
pub fn set_github_token(token: String) -> AppResult<GithubTokenStatus> {
    let value = token.trim();
    if value.is_empty() {
        return Err(AppError::validation("GitHub token cannot be empty"));
    }
    if value.len() > 500 {
        return Err(AppError::validation("GitHub token is too long"));
    }
    credential::set_secret(credential::github_key(), value)?;
    Ok(GithubTokenStatus { configured: true })
}

#[tauri::command]
pub fn clear_github_token(confirmed: bool) -> AppResult<GithubTokenStatus> {
    ensure_confirmed(confirmed, "Removing the GitHub token")?;
    credential::delete_secret(credential::github_key())?;
    Ok(GithubTokenStatus { configured: false })
}

#[tauri::command]
pub fn github_token_status() -> GithubTokenStatus {
    GithubTokenStatus {
        configured: credential::has_secret(credential::github_key()),
    }
}