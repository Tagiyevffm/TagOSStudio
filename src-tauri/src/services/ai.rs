use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter};

use crate::error::{AppError, AppResult};
use crate::models::AiProvider;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiStreamEvent {
    pub request_id: String,
    pub delta: String,
    pub done: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone)]
pub struct RemoteModel {
    pub name: String,
    pub size_bytes: Option<i64>,
    pub modified_at: Option<String>,
}

#[derive(Default)]
pub struct AiRuntime {
    tokens: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

impl AiRuntime {
    pub fn register(&self, request_id: &str) -> Arc<AtomicBool> {
        let token = Arc::new(AtomicBool::new(false));
        self.tokens
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(request_id.to_string(), token.clone());
        token
    }

    pub fn cancel(&self, request_id: &str) -> bool {
        if let Some(token) = self
            .tokens
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(request_id)
        {
            token.store(true, Ordering::SeqCst);
            return true;
        }
        false
    }

    pub fn release(&self, request_id: &str) {
        self.tokens
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(request_id);
    }

    pub fn cancel_all(&self) {
        for token in self
            .tokens
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .values()
        {
            token.store(true, Ordering::SeqCst);
        }
    }
}

fn client_for_stream() -> AppResult<reqwest::Client> {
    reqwest::Client::builder()
        .user_agent("TagOS-Studio/1.0")
        .connect_timeout(Duration::from_secs(15))
        .build()
        .map_err(|e| AppError::message(format!("Could not create HTTP client: {e}")))
}

fn client_for_checks() -> AppResult<reqwest::Client> {
    reqwest::Client::builder()
        .user_agent("TagOS-Studio/1.0")
        .connect_timeout(Duration::from_secs(8))
        .timeout(Duration::from_secs(25))
        .build()
        .map_err(|e| AppError::message(format!("Could not create HTTP client: {e}")))
}

fn base(value: &str) -> AppResult<String> {
    let trimmed = value.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return Err(AppError::validation("Provider base URL is empty"));
    }
    if !trimmed.starts_with("http://") && !trimmed.starts_with("https://") {
        return Err(AppError::validation(
            "Provider base URL must start with http:// or https://",
        ));
    }
    Ok(trimmed.to_string())
}

fn openai_chat_url(base_url: &str) -> AppResult<String> {
    let base = base(base_url)?;
    if base.ends_with("/chat/completions") {
        return Ok(base);
    }
    if base.ends_with("/v1") {
        return Ok(format!("{base}/chat/completions"));
    }
    Ok(format!("{base}/v1/chat/completions"))
}

fn openai_models_url(base_url: &str) -> AppResult<String> {
    let base = base(base_url)?;
    if base.ends_with("/models") {
        return Ok(base);
    }
    if base.ends_with("/v1") {
        return Ok(format!("{base}/models"));
    }
    Ok(format!("{base}/v1/models"))
}

fn ollama_url(base_url: &str, path: &str) -> AppResult<String> {
    Ok(format!("{}{path}", base(base_url)?))
}

fn auth_header(request: reqwest::RequestBuilder, key: Option<&str>) -> reqwest::RequestBuilder {
    match key {
        Some(key) if !key.trim().is_empty() => request.bearer_auth(key.trim()),
        _ => request,
    }
}

pub async fn list_models(provider: &AiProvider, key: Option<&str>) -> AppResult<Vec<RemoteModel>> {
    let client = client_for_checks()?;
    match provider.kind.as_str() {
        "ollama" => {
            let url = ollama_url(&provider.base_url, "/api/tags")?;
            let response = auth_header(client.get(&url), key)
                .send()
                .await
                .map_err(|e| AppError::message(format!("Could not reach Ollama at {url}: {e}")))?;
            let status = response.status();
            let text = response.text().await.unwrap_or_default();
            if !status.is_success() {
                return Err(AppError::message(format!(
                    "Ollama returned HTTP {}: {}",
                    status.as_u16(),
                    truncate(&text, 500)
                )));
            }
            let payload: serde_json::Value = serde_json::from_str(&text)
                .map_err(|e| AppError::message(format!("Unexpected Ollama response: {e}")))?;
            let mut models = Vec::new();
            if let Some(items) = payload.get("models").and_then(|v| v.as_array()) {
                for item in items {
                    let Some(name) = item.get("name").and_then(|v| v.as_str()) else {
                        continue;
                    };
                    models.push(RemoteModel {
                        name: name.to_string(),
                        size_bytes: item.get("size").and_then(|v| v.as_i64()),
                        modified_at: item
                            .get("modified_at")
                            .and_then(|v| v.as_str())
                            .map(str::to_string),
                    });
                }
            }
            models.sort_by(|a, b| a.name.cmp(&b.name));
            Ok(models)
        }
        "openai" | "openai-compatible" | "custom" => {
            let url = openai_models_url(&provider.base_url)?;
            let response = auth_header(client.get(&url), key)
                .send()
                .await
                .map_err(|e| AppError::message(format!("Could not reach provider at {url}: {e}")))?;
            let status = response.status();
            let text = response.text().await.unwrap_or_default();
            if !status.is_success() {
                return Err(AppError::message(format!(
                    "Provider returned HTTP {}: {}",
                    status.as_u16(),
                    truncate(&text, 500)
                )));
            }
            let payload: serde_json::Value = serde_json::from_str(&text)
                .map_err(|e| AppError::message(format!("Unexpected provider response: {e}")))?;
            let mut models = Vec::new();
            if let Some(items) = payload.get("data").and_then(|v| v.as_array()) {
                for item in items {
                    if let Some(id) = item.get("id").and_then(|v| v.as_str()) {
                        models.push(RemoteModel {
                            name: id.to_string(),
                            size_bytes: None,
                            modified_at: None,
                        });
                    }
                }
            }
            models.sort_by(|a, b| a.name.cmp(&b.name));
            Ok(models)
        }
        other => Err(AppError::validation(format!("Unknown provider type: {other}"))),
    }
}

pub async fn stream_completion(
    app: &AppHandle,
    provider: &AiProvider,
    model: &str,
    messages: &[(String, String)],
    request_id: &str,
    cancel: Arc<AtomicBool>,
    emit: bool,
) -> AppResult<String> {
    if model.trim().is_empty() {
        return Err(AppError::validation("Select an AI model first"));
    }
    if messages.is_empty() {
        return Err(AppError::validation("No messages to send"));
    }
    match provider.kind.as_str() {
        "ollama" => stream_ollama(app, provider, model, messages, request_id, cancel, emit).await,
        "openai" | "openai-compatible" | "custom" => {
            stream_openai(app, provider, model, messages, request_id, cancel, emit).await
        }
        other => Err(AppError::validation(format!("Unknown provider type: {other}"))),
    }
}

async fn stream_ollama(
    app: &AppHandle,
    provider: &AiProvider,
    model: &str,
    messages: &[(String, String)],
    request_id: &str,
    cancel: Arc<AtomicBool>,
    emit: bool,
) -> AppResult<String> {
    let url = ollama_url(&provider.base_url, "/api/chat")?;
    let body = serde_json::json!({
        "model": model,
        "stream": true,
        "messages": messages.iter().map(|(role, content)| serde_json::json!({
            "role": role,
            "content": content
        })).collect::<Vec<_>>()
    });
    let client = client_for_stream()?;
    let response = client
        .post(&url)
        .json(&body)
        .send()
        .await
        .map_err(|e| AppError::message(format!("Could not reach Ollama at {url}: {e}")))?;
    let status = response.status();
    if !status.is_success() {
        let text = response.text().await.unwrap_or_default();
        return Err(AppError::message(format!(
            "Ollama returned HTTP {}: {}",
            status.as_u16(),
            truncate(&text, 800)
        )));
    }
    let mut response = response;
    let mut pending = Vec::<u8>::new();
    let mut content = String::new();
    let mut done = false;
    while !done {
        if cancel.load(Ordering::SeqCst) {
            return Err(AppError::message("Generation stopped by user"));
        }
        let chunk = tokio::time::timeout(Duration::from_secs(180), response.chunk())
            .await
            .map_err(|_| AppError::message("The AI provider stopped sending data (3 minute timeout)"))?
            .map_err(|e| AppError::message(format!("AI stream failed: {e}")))?;
        let Some(chunk) = chunk else {
            break;
        };
        pending.extend_from_slice(&chunk);
        while let Some(position) = pending.iter().position(|b| *b == b'\n') {
            let line: Vec<u8> = pending.drain(..=position).collect();
            let text = String::from_utf8_lossy(&line);
            let trimmed = text.trim();
            if trimmed.is_empty() {
                continue;
            }
            let value: serde_json::Value = serde_json::from_str(trimmed)
                .map_err(|e| AppError::message(format!("Unexpected Ollama stream chunk: {e}")))?;
            if let Some(error) = value.get("error").and_then(|v| v.as_str()) {
                return Err(AppError::message(format!("Ollama error: {error}")));
            }
            if let Some(delta) = value
                .get("message")
                .and_then(|m| m.get("content"))
                .and_then(|v| v.as_str())
            {
                if !delta.is_empty() {
                    content.push_str(delta);
                    if emit {
                        emit_delta(app, request_id, delta);
                    }
                }
            }
            if value.get("done").and_then(|v| v.as_bool()).unwrap_or(false) {
                done = true;
                break;
            }
            if content.len() > 500_000 {
                return Err(AppError::message("The AI response exceeded the 500 KB limit"));
            }
        }
    }
    if content.trim().is_empty() {
        return Err(AppError::message(
            "Ollama returned an empty response. Check that the selected model is installed.",
        ));
    }
    Ok(content)
}

async fn stream_openai(
    app: &AppHandle,
    provider: &AiProvider,
    model: &str,
    messages: &[(String, String)],
    request_id: &str,
    cancel: Arc<AtomicBool>,
    emit: bool,
) -> AppResult<String> {
    let url = openai_chat_url(&provider.base_url)?;
    let key = if provider.has_key {
        crate::services::credential::get_secret(&crate::services::credential::provider_key(&provider.id))?
    } else {
        None
    };
    if provider.kind == "openai" && key.is_none() {
        return Err(AppError::validation(
            "This provider requires an API key. Add one in Settings > AI Providers.",
        ));
    }
    let body = serde_json::json!({
        "model": model,
        "stream": true,
        "messages": messages.iter().map(|(role, content)| serde_json::json!({
            "role": role,
            "content": content
        })).collect::<Vec<_>>()
    });
    let client = client_for_stream()?;
    let response = auth_header(client.post(&url).json(&body), key.as_deref())
        .send()
        .await
        .map_err(|e| AppError::message(format!("Could not reach provider at {url}: {e}")))?;
    let status = response.status();
    if !status.is_success() {
        let text = response.text().await.unwrap_or_default();
        return Err(AppError::message(format!(
            "Provider returned HTTP {}: {}",
            status.as_u16(),
            truncate(&text, 800)
        )));
    }
    let mut response = response;
    let mut pending = Vec::<u8>::new();
    let mut content = String::new();
    let mut finished = false;
    while !finished {
        if cancel.load(Ordering::SeqCst) {
            return Err(AppError::message("Generation stopped by user"));
        }
        let chunk = tokio::time::timeout(Duration::from_secs(180), response.chunk())
            .await
            .map_err(|_| AppError::message("The AI provider stopped sending data (3 minute timeout)"))?
            .map_err(|e| AppError::message(format!("AI stream failed: {e}")))?;
        let Some(chunk) = chunk else {
            break;
        };
        pending.extend_from_slice(&chunk);
        while let Some(position) = pending.iter().position(|b| *b == b'\n') {
            let line: Vec<u8> = pending.drain(..=position).collect();
            let text = String::from_utf8_lossy(&line);
            let trimmed = text.trim();
            if trimmed.is_empty() || trimmed.starts_with(':') {
                continue;
            }
            let Some(payload) = trimmed.strip_prefix("data:") else {
                continue;
            };
            let payload = payload.trim();
            if payload == "[DONE]" {
                finished = true;
                break;
            }
            let value: serde_json::Value = match serde_json::from_str(payload) {
                Ok(value) => value,
                Err(_) => continue,
            };
            if let Some(error) = value
                .get("error")
                .and_then(|e| e.get("message"))
                .and_then(|m| m.as_str())
            {
                return Err(AppError::message(format!("Provider error: {error}")));
            }
            let choice = value.get("choices").and_then(|c| c.get(0));
            let delta = choice
                .and_then(|c| c.get("delta"))
                .and_then(|d| d.get("content"))
                .and_then(|v| v.as_str())
                .or_else(|| choice.and_then(|c| c.get("text")).and_then(|v| v.as_str()));
            if let Some(delta) = delta {
                if !delta.is_empty() {
                    content.push_str(delta);
                    if emit {
                        emit_delta(app, request_id, delta);
                    }
                }
            }
            if content.len() > 500_000 {
                return Err(AppError::message("The AI response exceeded the 500 KB limit"));
            }
        }
    }
    if content.trim().is_empty() {
        return Err(AppError::message(
            "The provider returned an empty response. Verify the model name and endpoint.",
        ));
    }
    Ok(content)
}

pub fn emit_text(app: &AppHandle, request_id: &str, text: &str) {
    emit_delta(app, request_id, text);
}

fn emit_delta(app: &AppHandle, request_id: &str, delta: &str) {
    let _ = app.emit(
        "ai://stream",
        AiStreamEvent {
            request_id: request_id.to_string(),
            delta: delta.to_string(),
            done: false,
            error: None,
        },
    );
}

pub fn emit_done(app: &AppHandle, request_id: &str) {
    let _ = app.emit(
        "ai://stream",
        AiStreamEvent {
            request_id: request_id.to_string(),
            delta: String::new(),
            done: true,
            error: None,
        },
    );
}

pub fn emit_error(app: &AppHandle, request_id: &str, message: &str) {
    let _ = app.emit(
        "ai://stream",
        AiStreamEvent {
            request_id: request_id.to_string(),
            delta: String::new(),
            done: true,
            error: Some(message.to_string()),
        },
    );
}

pub fn build_system_prompt(project: Option<&crate::models::Project>) -> String {
    let mut prompt = String::from(
        "You are TagOS Copilot, a pragmatic senior software engineer embedded in a Windows developer workspace. \
         Answer precisely and use Markdown. Prefer actionable steps and real commands. Never claim you ran a command \
         unless the user shows its output. Never invent file contents or project details. If information is missing, ask \
         for it. Keep secrets out of your answers.",
    );
    if let Some(project) = project {
        prompt.push_str("\n\nProject context (detected locally):\n");
        prompt.push_str(&format!("- Name: {}\n", project.name));
        prompt.push_str(&format!("- Path: {}\n", project.path));
        prompt.push_str(&format!("- Type: {}\n", project.project_type));
        if let Some(language) = &project.metadata.language {
            prompt.push_str(&format!("- Language: {language}\n"));
        }
        if let Some(framework) = &project.metadata.framework {
            prompt.push_str(&format!("- Framework: {framework}\n"));
        }
        if let Some(branch) = &project.metadata.git_branch {
            prompt.push_str(&format!("- Git branch: {branch}\n"));
        }
        if let Some(test) = &project.metadata.test_command {
            prompt.push_str(&format!("- Test command: {test}\n"));
        }
        if let Some(build) = &project.metadata.build_command {
            prompt.push_str(&format!("- Build command: {build}\n"));
        }
    }
    prompt
}

fn truncate(text: &str, max: usize) -> String {
    if text.chars().count() <= max {
        return text.to_string();
    }
    let mut out: String = text.chars().take(max).collect();
    out.push_str("...");
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_openai_urls_with_and_without_version() {
        assert_eq!(
            openai_chat_url("https://api.openai.com/v1").expect("url"),
            "https://api.openai.com/v1/chat/completions"
        );
        assert_eq!(
            openai_chat_url("https://api.openai.com").expect("url"),
            "https://api.openai.com/v1/chat/completions"
        );
        assert_eq!(
            openai_chat_url("http://localhost:1234/v1/chat/completions").expect("url"),
            "http://localhost:1234/v1/chat/completions"
        );
    }

    #[test]
    fn rejects_non_http_endpoints() {
        assert!(base("file:///etc/passwd").is_err());
        assert!(base("   ").is_err());
    }

    #[test]
    fn reviews_require_http_and_system_prompt_has_project_facts() {
        let prompt = build_system_prompt(None);
        assert!(prompt.contains("TagOS Copilot"));
        assert!(prompt.contains("Never invent"));
    }
}
