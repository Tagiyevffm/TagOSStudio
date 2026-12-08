use std::path::{Component, Path, PathBuf};
use std::time::Duration;

use serde::Serialize;
use serde_json::Value;
use walkdir::WalkDir;

use crate::error::{AppError, AppResult};
use crate::models::Project;

const MAX_OUTPUT: usize = 24_000;
const MAX_READ_BYTES: usize = 512 * 1024;
const MAX_SEARCH_FILE: u64 = 2 * 1024 * 1024;
const SKIP_DIRS: [&str; 14] = [
    "node_modules", ".git", "target", "dist", "build", ".next", ".nuxt", "venv", ".venv",
    "__pycache__", ".idea", ".vs", "bin", "obj",
];

/// Filesystem and shell tools exposed to the local agent. Every path is resolved
/// against the registered project root and can never escape it.
#[derive(Clone)]
pub struct AgentTools {
    root: PathBuf,
    allow_write: bool,
    allow_shell: bool,
}

pub struct ToolOutcome {
    pub ok: bool,
    pub target: String,
    pub output: String,
}

#[derive(Debug, Clone)]
pub struct ToolCall {
    pub name: String,
    pub arguments: Value,
}

impl AgentTools {
    pub fn new(root: &Path, allow_write: bool, allow_shell: bool) -> AppResult<Self> {
        let canonical = std::fs::canonicalize(root)
            .map_err(|_| AppError::validation("The project folder could not be opened"))?;
        if !canonical.is_dir() {
            return Err(AppError::validation("The project folder does not exist"));
        }
        Ok(Self { root: canonical, allow_write, allow_shell })
    }

    fn display(&self, path: &Path) -> String {
        path.strip_prefix(&self.root)
            .map(|rest| rest.to_string_lossy().replace('/', "\\"))
            .unwrap_or_else(|_| path.to_string_lossy().to_string())
    }

    fn resolve(&self, raw: &str) -> AppResult<PathBuf> {
        let trimmed = raw.trim();
        let candidate = if trimmed.is_empty() || trimmed == "." {
            self.root.clone()
        } else {
            let path = Path::new(trimmed);
            if path.is_absolute() { path.to_path_buf() } else { self.root.join(path) }
        };
        if candidate.components().any(|c| matches!(c, Component::ParentDir)) {
            return Err(AppError::validation("Paths may not leave the project folder"));
        }
        let resolved = if candidate.exists() {
            std::fs::canonicalize(&candidate)
                .map_err(|_| AppError::validation("That path cannot be opened"))?
        } else {
            let parent = candidate
                .parent()
                .ok_or_else(|| AppError::validation("Invalid path"))?;
            if !parent.exists() {
                return Err(AppError::validation("The parent folder does not exist"));
            }
            let parent = std::fs::canonicalize(parent)
                .map_err(|_| AppError::validation("That folder cannot be opened"))?;
            match candidate.file_name() {
                Some(name) => parent.join(name),
                None => parent,
            }
        };
        if !resolved.starts_with(&self.root) {
            return Err(AppError::validation("That path is outside the project folder"));
        }
        Ok(resolved)
    }

    pub fn execute(&self, call: &ToolCall) -> ToolOutcome {
        match call.name.as_str() {
            "list_dir" => self.list_dir(&call.arguments),
            "read_file" => self.read_file(&call.arguments),
            "search_text" => self.search_text(&call.arguments),
            "write_file" => self.write_file(&call.arguments),
            "run_command" => self.run_command(&call.arguments),
            other => failure(other, format!("Unknown tool '{other}'.")),
        }
    }

    fn list_dir(&self, args: &Value) -> ToolOutcome {
        let raw = arg_str(args, "path").unwrap_or_default();
        let target = raw.clone();
        let dir = match self.resolve(&raw) {
            Ok(dir) => dir,
            Err(err) => return failure(&target, err.to_string()),
        };
        if !dir.is_dir() {
            return failure(&target, format!("{} is not a folder", self.display(&dir)));
        }
        let mut entries: Vec<(bool, String, u64)> = Vec::new();
        match std::fs::read_dir(&dir) {
            Ok(read) => {
                for entry in read.flatten() {
                    let name = entry.file_name().to_string_lossy().to_string();
                    let is_dir = entry.file_type().map(|t| t.is_dir()).unwrap_or(false);
                    let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
                    entries.push((is_dir, name, size));
                }
            }
            Err(err) => return failure(&target, format!("Could not list the folder: {err}")),
        }
        entries.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.to_lowercase().cmp(&b.1.to_lowercase())));
        let total = entries.len();
        entries.truncate(200);
        let mut out = format!("Contents of {} ({} entries):\n", self.display(&dir), total);
        for (is_dir, name, size) in entries {
            if is_dir {
                out.push_str(&format!("dir   {name}/\n"));
            } else {
                out.push_str(&format!("file  {size:>9}  {name}\n"));
            }
        }
        if total > 200 {
            out.push_str("... (limited to 200 entries)\n");
        }
        ToolOutcome { ok: true, target, output: cap(out) }
    }
    fn read_file(&self, args: &Value) -> ToolOutcome {
        let raw = match arg_str(args, "path") {
            Some(value) if !value.trim().is_empty() => value,
            _ => return failure("read_file", "A path is required.".to_string()),
        };
        let file = match self.resolve(&raw) {
            Ok(file) => file,
            Err(err) => return failure(&raw, err.to_string()),
        };
        if !file.is_file() {
            return failure(&raw, format!("{} is not a file", self.display(&file)));
        }
        let size = std::fs::metadata(&file).map(|m| m.len()).unwrap_or(0);
        if size > MAX_READ_BYTES as u64 * 4 {
            return failure(&raw, format!("{} is too large to read ({size} bytes)", self.display(&file)));
        }
        let bytes = match std::fs::read(&file) {
            Ok(bytes) => bytes,
            Err(err) => return failure(&raw, format!("Could not read the file: {err}")),
        };
        let text = String::from_utf8_lossy(&bytes).to_string();
        let lines: Vec<&str> = text.lines().collect();
        let total = lines.len();
        if total == 0 {
            return ToolOutcome { ok: true, target: raw, output: format!("{} is empty.", self.display(&file)) };
        }
        let start = arg_u64(args, "start_line").unwrap_or(1).max(1) as usize;
        let end = arg_u64(args, "end_line").unwrap_or(total as u64).min(total as u64) as usize;
        let start = start.min(total);
        let end = end.max(start);
        let mut out = format!("{} (lines {start}-{end} of {total})\n", self.display(&file));
        for (index, line) in lines[start - 1..end].iter().enumerate() {
            out.push_str(&format!("{:>5}| {}\n", start + index, line));
        }
        ToolOutcome { ok: true, target: raw, output: cap(out) }
    }

    fn search_text(&self, args: &Value) -> ToolOutcome {
        let query = match arg_str(args, "query") {
            Some(value) if value.trim().len() >= 2 => value,
            _ => return failure("search_text", "A query of at least 2 characters is required.".to_string()),
        };
        let scope_raw = arg_str(args, "path").unwrap_or_default();
        let scope = match self.resolve(&scope_raw) {
            Ok(path) => path,
            Err(err) => return failure(&query, err.to_string()),
        };
        let needle = query.to_lowercase();
        let limit = arg_u64(args, "max_results").unwrap_or(40).clamp(1, 200) as usize;
        let mut matches: Vec<String> = Vec::new();
        let mut scanned = 0usize;
        'outer: for entry in WalkDir::new(&scope)
            .max_depth(12)
            .into_iter()
            .filter_entry(|entry| {
                if entry.depth() == 0 { return true; }
                let name = entry.file_name().to_string_lossy().to_lowercase();
                !SKIP_DIRS.contains(&name.as_str())
            })
            .flatten()
        {
            if !entry.file_type().is_file() { continue; }
            let path = entry.path();
            if entry.metadata().map(|m| m.len()).unwrap_or(0) > MAX_SEARCH_FILE { continue; }
            scanned += 1;
            if scanned > 5_000 { break; }
            let bytes = match std::fs::read(path) { Ok(bytes) => bytes, Err(_) => continue };
            let text = String::from_utf8_lossy(&bytes);
            if !text.to_lowercase().contains(&needle) { continue; }
            let relative = self.display(path);
            for (index, line) in text.lines().enumerate() {
                if line.to_lowercase().contains(&needle) {
                    let preview: String = line.trim().chars().take(220).collect();
                    matches.push(format!("{relative}:{}: {preview}", index + 1));
                    if matches.len() >= limit { break 'outer; }
                }
            }
        }
        if matches.is_empty() {
            return ToolOutcome {
                ok: true,
                target: query.clone(),
                output: format!("No matches for '{query}' in {}.", self.display(&scope)),
            };
        }
        let header = format!("{} match(es) for '{query}' in {} (scanned {scanned} files):\n", matches.len(), self.display(&scope));
        ToolOutcome { ok: true, target: query, output: cap(header + &matches.join("\n")) }
    }

    fn write_file(&self, args: &Value) -> ToolOutcome {
        if !self.allow_write {
            return failure("write_file", "Editing files is disabled for this conversation. Turn on 'Allow edits' first.".to_string());
        }
        let raw = match arg_str(args, "path") {
            Some(value) if !value.trim().is_empty() => value,
            _ => return failure("write_file", "A path is required.".to_string()),
        };
        let content = match arg_str(args, "content") {
            Some(value) => value,
            None => return failure(&raw, "A content field is required.".to_string()),
        };
        if content.len() > 400_000 {
            return failure(&raw, "The content is larger than 400 KB.".to_string());
        }
        let file = match self.resolve(&raw) {
            Ok(file) => file,
            Err(err) => return failure(&raw, err.to_string()),
        };
        if file.is_dir() {
            return failure(&raw, format!("{} is a folder", self.display(&file)));
        }
        match std::fs::write(&file, content.as_bytes()) {
            Ok(()) => ToolOutcome {
                ok: true,
                target: raw,
                output: format!("Wrote {} bytes to {}.", content.len(), self.display(&file)),
            },
            Err(err) => failure(&raw, format!("Could not write the file: {err}")),
        }
    }

    fn run_command(&self, args: &Value) -> ToolOutcome {
        if !self.allow_shell {
            return failure("run_command", "Running commands is disabled for this conversation. Turn on 'Allow commands' first.".to_string());
        }
        let command = match arg_str(args, "command") {
            Some(value) if !value.trim().is_empty() => value,
            _ => return failure("run_command", "A command is required.".to_string()),
        };
        let lowered = command.to_lowercase();
        if ["format ", "shutdown", "restart-computer", "stop-computer", "clear-disk", "diskpart"]
            .iter()
            .any(|word| lowered.contains(word))
        {
            return failure(&command, "That command is blocked for safety.".to_string());
        }
        match crate::services::shell::run_captured_with_cancel(
            &command,
            &self.root,
            Duration::from_secs(120),
            None,
        ) {
            Ok(result) => {
                let mut out = format!("$ {}\n", command);
                if !result.stdout.trim().is_empty() {
                    out.push_str(result.stdout.trim_end());
                    out.push('\n');
                }
                if !result.stderr.trim().is_empty() {
                    out.push_str("[stderr]\n");
                    out.push_str(result.stderr.trim_end());
                    out.push('\n');
                }
                out.push_str(&format!(
                    "\n[exit code: {:?}{}{}]",
                    result.exit_code,
                    if result.timed_out { ", timed out after 120s" } else { "" },
                    if result.truncated { ", output truncated" } else { "" }
                ));
                ToolOutcome { ok: result.success, target: command, output: cap(out) }
            }
            Err(err) => failure(&command, err.to_string()),
        }
    }
}

fn failure(target: &str, message: String) -> ToolOutcome {
    ToolOutcome { ok: false, target: target.to_string(), output: message }
}

fn cap(mut text: String) -> String {
    if text.chars().count() > MAX_OUTPUT {
        text = text.chars().take(MAX_OUTPUT).collect();
        text.push_str("\n... (output truncated)");
    }
    text
}

fn arg_str(args: &Value, key: &str) -> Option<String> {
    args.get(key).and_then(|value| value.as_str()).map(str::to_string)
}

fn arg_u64(args: &Value, key: &str) -> Option<u64> {
    args.get(key).and_then(|value| value.as_u64())
}
/// Extracts the first fenced tool request from a model reply.
pub fn parse_tool_call(text: &str) -> Option<ToolCall> {
    let start = text.find("```tool")?;
    let rest = &text[start + "```tool".len()..];
    let body_start = rest.find('\n')?;
    let body = &rest[body_start + 1..];
    let end = body.find("```")?;
    let raw = body[..end].trim();
    let value: Value = serde_json::from_str(raw).ok()?;
    let name = value
        .get("tool")
        .or_else(|| value.get("name"))
        .and_then(|item| item.as_str())?
        .trim()
        .to_string();
    if name.is_empty() {
        return None;
    }
    let arguments = match value.get("arguments").or_else(|| value.get("args")) {
        Some(Value::String(raw)) => serde_json::from_str(raw).unwrap_or(Value::Null),
        Some(other) => other.clone(),
        None => Value::Null,
    };
    Some(ToolCall { name, arguments })
}

pub fn tool_target(call: &ToolCall) -> String {
    let key = match call.name.as_str() {
        "run_command" => "command",
        "search_text" => "query",
        _ => "path",
    };
    call.arguments
        .get(key)
        .and_then(|value| value.as_str())
        .map(|value| value.chars().take(120).collect::<String>())
        .unwrap_or_else(|| call.name.clone())
}

pub fn system_prompt(project: &Project, allow_write: bool, allow_shell: bool) -> String {
    let mut parts: Vec<String> = vec![
        "You are TagOS Copilot working inside a real project folder on the user's Windows machine.".to_string(),
        "You MUST inspect the actual files with the tools below before answering questions about the code. Never guess file contents.".to_string(),
        String::new(),
        "## Tools".to_string(),
        "Request exactly one tool per reply, using only this fenced block and nothing else:".to_string(),
        "```tool".to_string(),
        "{\"tool\":\"read_file\",\"arguments\":{\"path\":\"src/main.ts\"}}".to_string(),
        "```".to_string(),
        String::new(),
        "Available tools:".to_string(),
        "- list_dir {path}: list a folder relative to the project root.".to_string(),
        "- read_file {path, start_line?, end_line?}: read a text file with line numbers.".to_string(),
        "- search_text {query, path?, max_results?}: search text across project files.".to_string(),
    ];
    if allow_write {
        parts.push("- write_file {path, content}: create or overwrite a file (the user allowed edits).".to_string());
    }
    if allow_shell {
        parts.push("- run_command {command}: run a PowerShell command in the project root (the user allowed commands).".to_string());
    }
    parts.extend([
        String::new(),
        "## Rules".to_string(),
        "1. Use relative paths such as src/app.ts, never absolute paths.".to_string(),
        "2. After a tool call you receive a message starting with Tool result; continue from there.".to_string(),
        "3. When you have enough information, answer normally in Markdown with no tool block.".to_string(),
        "4. Never invent command output or file contents. If a tool fails, say so or try another path.".to_string(),
        "5. Never run destructive commands, install packages or rewrite git history unless the user asked.".to_string(),
        "6. Keep secrets out of your answer.".to_string(),
        String::new(),
        "## Project".to_string(),
        format!("- Name: {}", project.name),
        format!("- Root: {}", project.path),
        format!("- Type: {}", project.project_type),
    ]);
    if let Some(language) = &project.metadata.language {
        parts.push(format!("- Language: {language}"));
    }
    if let Some(framework) = &project.metadata.framework {
        parts.push(format!("- Framework: {framework}"));
    }
    if let Some(branch) = &project.metadata.git_branch {
        parts.push(format!("- Git branch: {branch}"));
    }
    if let Some(build) = &project.metadata.build_command {
        parts.push(format!("- Build command: {build}"));
    }
    if let Some(test) = &project.metadata.test_command {
        parts.push(format!("- Test command: {test}"));
    }
    parts.push(String::new());
    parts.push("Start with list_dir when you do not know the structure.".to_string());
    parts.join("\n")
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolSummary {
    pub tool: String,
    pub target: String,
    pub ok: bool,
    pub output: String,
}

impl ToolOutcome {
    pub fn summary(&self, tool: &str) -> ToolSummary {
        ToolSummary {
            tool: tool.to_string(),
            target: self.target.clone(),
            ok: self.ok,
            output: self.output.chars().take(600).collect(),
        }
    }
}

pub fn tool_summary_json(tool: &str, outcome: &ToolOutcome) -> String {
    serde_json::to_string(&outcome.summary(tool)).unwrap_or_else(|_| "{}".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn parses_a_fenced_tool_request() {
        let call = parse_tool_call("thinking...\n```tool\n{\"tool\":\"read_file\",\"arguments\":{\"path\":\"Cargo.toml\"}}\n```").expect("call");
        assert_eq!(call.name, "read_file");
        assert_eq!(call.arguments["path"], "Cargo.toml");
    }

    #[test]
    fn ignores_plain_answers() {
        assert!(parse_tool_call("just an answer, no tools").is_none());
    }

    #[test]
    fn blocks_paths_outside_the_project() {
        let dir = std::env::temp_dir().join(format!("tagos-agent-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).expect("temp dir");
        std::fs::write(dir.join("a.txt"), "hello").expect("write");
        let tools = AgentTools::new(&dir, false, false).expect("tools");
        assert!(tools.resolve("a.txt").is_ok());
        assert!(tools.resolve("..\\..\\windows").is_err());
        assert!(tools.resolve("C:\\Windows\\win.ini").is_err());
        let outcome = tools.execute(&ToolCall { name: "read_file".to_string(), arguments: json!({"path": "a.txt"}) });
        assert!(outcome.ok);
        assert!(outcome.output.contains("hello"));
        let denied = tools.execute(&ToolCall { name: "write_file".to_string(), arguments: json!({"path": "b.txt", "content": "x"}) });
        assert!(!denied.ok);
        let denied = tools.execute(&ToolCall { name: "run_command".to_string(), arguments: json!({"command": "echo hi"}) });
        assert!(!denied.ok);
        std::fs::remove_dir_all(&dir).ok();
    }
}