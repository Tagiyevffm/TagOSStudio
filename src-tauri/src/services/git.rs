use std::path::Path;
use std::process::Command;
#[cfg(windows)]
use std::os::windows::process::CommandExt;

use serde::Serialize;

use crate::error::{AppError, AppResult};
use crate::models::{GitCommit, GitFileChange, GitStatus};

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

const MAX_TEXT: usize = 400 * 1024;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitCommandOutput {
    pub success: bool,
    pub stdout: String,
    pub stderr: String,
}

fn git_command(cwd: &Path) -> Command {
    let mut cmd = Command::new("git");
    cmd.current_dir(cwd)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_OPTIONAL_LOCKS", "1");
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd
}

pub fn run_git(cwd: &Path, args: &[&str]) -> AppResult<GitCommandOutput> {
    if !cwd.is_dir() {
        return Err(AppError::validation("Project directory does not exist"));
    }
    let output = git_command(cwd).args(args).output().map_err(|e| {
        AppError::message(format!(
            "Git is not available. Install Git for Windows and restart TagOS Studio. ({e})"
        ))
    })?;
    let mut stdout = String::from_utf8_lossy(&output.stdout).to_string();
    let mut stderr = String::from_utf8_lossy(&output.stderr).to_string();
    truncate(&mut stdout);
    truncate(&mut stderr);
    Ok(GitCommandOutput {
        success: output.status.success(),
        stdout,
        stderr,
    })
}

pub fn is_repo(cwd: &Path) -> bool {
    cwd.join(".git").exists()
}

pub fn status(cwd: &Path) -> GitStatus {
    let mut result = GitStatus {
        is_repo: false,
        branch: None,
        upstream: None,
        ahead: 0,
        behind: 0,
        files: Vec::new(),
        clean: true,
        remote_url: None,
        commits: Vec::new(),
        tags: Vec::new(),
        error: None,
    };
    if !cwd.is_dir() || !is_repo(cwd) {
        result.error = Some("Not a Git repository".to_string());
        return result;
    }
    let branch_output = match run_git(cwd, &["rev-parse", "--abbrev-ref", "HEAD"]) {
        Ok(out) => out,
        Err(err) => {
            result.error = Some(err.to_string());
            return result;
        }
    };
    result.is_repo = true;
    if branch_output.success {
        let branch = branch_output.stdout.trim().to_string();
        if branch != "HEAD" && !branch.is_empty() {
            result.branch = Some(branch);
        }
    }

    if let Ok(out) = run_git(cwd, &["status", "--porcelain=v1", "--branch"]) {
        for (index, line) in out.stdout.lines().enumerate() {
            if index == 0 && line.starts_with("## ") {
                let header = &line[3..];
                if let Some((left, right)) = header.split_once(" [") {
                    result.upstream = Some(left.trim().to_string());
                    let flags = right.trim_end_matches(']');
                    for part in flags.split(',') {
                        let part = part.trim();
                        if let Some(n) = part.strip_prefix("ahead ") {
                            result.ahead = n.parse().unwrap_or(0);
                        }
                        if let Some(n) = part.strip_prefix("behind ") {
                            result.behind = n.parse().unwrap_or(0);
                        }
                    }
                } else {
                    result.upstream = Some(header.to_string());
                }
                continue;
            }
            if line.len() < 3 {
                continue;
            }
            let chars: Vec<char> = line.chars().collect();
            if chars.len() < 3 {
                continue;
            }
            let x = chars[0];
            let y = chars[1];
            let mut path = line.chars().skip(3).collect::<String>();
            if let Some((_, new_path)) = path.split_once(" -> ") {
                path = new_path.to_string();
            }
            let staged = x != ' ' && x != '?';
            result.files.push(GitFileChange {
                path,
                status: format!("{}{}", x, y).trim().to_string(),
                staged,
            });
        }
    }
    result.clean = result.files.is_empty();

    if let Ok(out) = run_git(cwd, &["remote", "get-url", "origin"]) {
        if out.success {
            result.remote_url = Some(out.stdout.trim().to_string());
        }
    }

    if let Ok(out) = run_git(
        cwd,
        &[
            "log",
            "-n",
            "10",
            "--pretty=format:%H%x1f%h%x1f%an%x1f%aI%x1f%s",
        ],
    ) {
        if out.success {
            for line in out.stdout.lines() {
                let fields: Vec<&str> = line.split('\u{1f}').collect();
                if fields.len() >= 5 {
                    result.commits.push(GitCommit {
                        hash: fields[0].to_string(),
                        short_hash: fields[1].to_string(),
                        author: fields[2].to_string(),
                        date: fields[3].to_string(),
                        subject: fields[4].to_string(),
                    });
                }
            }
        }
    }

    if let Ok(out) = run_git(cwd, &["tag", "--sort=-creatordate"]) {
        if out.success {
            result.tags = out
                .stdout
                .lines()
                .filter(|l| !l.trim().is_empty())
                .take(12)
                .map(str::to_string)
                .collect();
        }
    }
    result
}

pub fn diff(cwd: &Path, staged: bool) -> AppResult<String> {
    let args = if staged {
        vec!["diff", "--cached", "--stat", "--patch"]
    } else {
        vec!["diff", "--stat", "--patch"]
    };
    let out = run_git(cwd, &args)?;
    if !out.success {
        return Err(AppError::message(format!("git diff failed: {}", out.stderr.trim())));
    }
    Ok(out.stdout)
}

pub fn release_notes(cwd: &Path, version: &str) -> AppResult<String> {
    let last_tag = run_git(cwd, &["describe", "--tags", "--abbrev=0"])
        .ok()
        .filter(|o| o.success)
        .map(|o| o.stdout.trim().to_string());
    let range = match &last_tag {
        Some(tag) => format!("{tag}..HEAD"),
        None => "HEAD".to_string(),
    };
    let mut args = vec!["log", "--pretty=format:%h%x1f%s", "--max-count=100"];
    args.push(&range);
    let out = run_git(cwd, &args)?;
    let mut features = Vec::new();
    let mut fixes = Vec::new();
    let mut other = Vec::new();
    for line in out.stdout.lines() {
        let Some((hash, subject)) = line.split_once('\u{1f}') else {
            continue;
        };
        let subject = subject.trim();
        if subject.to_ascii_lowercase().starts_with("merge ") {
            continue;
        }
        let entry = format!("- {subject} ({hash})");
        let lower = subject.to_ascii_lowercase();
        if lower.starts_with("feat") {
            features.push(entry);
        } else if lower.starts_with("fix") || lower.contains("bug") {
            fixes.push(entry);
        } else {
            other.push(entry);
        }
    }
    let mut notes = format!("# TagOS Studio release {version}\n\n");
    if let Some(tag) = &last_tag {
        notes.push_str(&format!("Changes since `{tag}`.\n\n"));
    } else {
        notes.push_str("Changes in this release.\n\n");
    }
    if !features.is_empty() {
        notes.push_str("## Features\n");
        notes.push_str(&features.join("\n"));
        notes.push_str("\n\n");
    }
    if !fixes.is_empty() {
        notes.push_str("## Fixes\n");
        notes.push_str(&fixes.join("\n"));
        notes.push_str("\n\n");
    }
    if !other.is_empty() {
        notes.push_str("## Other changes\n");
        notes.push_str(&other.join("\n"));
        notes.push_str("\n");
    }
    if features.is_empty() && fixes.is_empty() && other.is_empty() {
        notes.push_str("_No commits found since the previous tag._\n");
    }
    Ok(notes)
}

pub fn suggest_commit_message(project_name: &str, status: &GitStatus) -> String {
    if status.files.is_empty() {
        return format!("chore: update {project_name}");
    }
    let has = |suffix: &str| status.files.iter().any(|f| f.path.to_ascii_lowercase().ends_with(suffix));
    let prefix = if has(".md") && status.files.iter().all(|f| f.path.ends_with(".md")) {
        "docs"
    } else if status.files.iter().all(|f| {
        let p = f.path.to_ascii_lowercase();
        p.contains("test") || p.contains("spec")
    }) {
        "test"
    } else if status
        .files
        .iter()
        .any(|f| f.status.contains('A') && !f.path.to_ascii_lowercase().contains("config"))
    {
        "feat"
    } else if status.files.iter().any(|f| f.status.contains('M')) {
        "fix"
    } else {
        "chore"
    };
    let areas: Vec<String> = status
        .files
        .iter()
        .take(3)
        .map(|f| f.path.clone())
        .collect();
    let summary = if areas.len() == 1 {
        areas[0].clone()
    } else {
        format!("{} files", status.files.len())
    };
    let mut message = format!("{prefix}: update {summary}");
    if status.files.len() > 1 {
        message.push_str("\n\nChanged files:\n");
        for file in status.files.iter().take(10) {
            message.push_str(&format!("- {}\n", file.path));
        }
    }
    message
}

pub fn commit(cwd: &Path, files: &[String], message: &str, author: Option<(&str, &str)>) -> AppResult<String> {
    if message.trim().is_empty() {
        return Err(AppError::validation("Commit message cannot be empty"));
    }
    if message.len() > 5000 {
        return Err(AppError::validation("Commit message is too long"));
    }
    if files.is_empty() {
        return Err(AppError::validation("Select at least one changed file to commit"));
    }
    for file in files {
        let path = Path::new(file);
        if path.is_absolute() || file.contains("..") || file.contains('\0') || file.len() > 1000 {
            return Err(AppError::validation("Invalid file path in commit"));
        }
    }
    let mut add_args: Vec<&str> = vec!["add", "--"];
    add_args.extend(files.iter().map(String::as_str));
    let add = run_git(cwd, &add_args)?;
    if !add.success {
        return Err(AppError::message(format!("git add failed: {}", add.stderr.trim())));
    }
    let mut cmd = git_command(cwd);
    cmd.args(["commit", "-m", message]);
    if let Some((name, email)) = author {
        if !name.trim().is_empty() {
            cmd.env("GIT_AUTHOR_NAME", name).env("GIT_COMMITTER_NAME", name);
        }
        if !email.trim().is_empty() {
            cmd.env("GIT_AUTHOR_EMAIL", email).env("GIT_COMMITTER_EMAIL", email);
        }
    }
    let output = cmd.output()?;
    let stdout = String::from_utf8_lossy(&output.stdout).to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).to_string();
    if !output.status.success() {
        return Err(AppError::message(format!("git commit failed: {}", stderr.trim())));
    }
    Ok(format!("{}{}", stdout, stderr).trim().to_string())
}

pub fn push(cwd: &Path, remote: &str, branch: &str) -> AppResult<String> {
    let safe_remote = sanitize_ref(remote).ok_or_else(|| AppError::validation("Invalid remote name"))?;
    let safe_branch = sanitize_ref(branch).ok_or_else(|| AppError::validation("Invalid branch name"))?;
    let out = run_git(cwd, &["push", &safe_remote, &safe_branch])?;
    if !out.success {
        return Err(AppError::message(format!("git push failed: {}", out.stderr.trim())));
    }
    Ok(out.stdout.trim().to_string())
}

fn sanitize_ref(value: &str) -> Option<String> {
    let trimmed = value.trim();
    if trimmed.is_empty()
        || trimmed.len() > 200
        || trimmed.starts_with('-')
        || !trimmed
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '/' | '_' | '-' | '.'))
    {
        return None;
    }
    Some(trimmed.to_string())
}

pub fn current_branch(cwd: &Path) -> Option<String> {
    let out = run_git(cwd, &["rev-parse", "--abbrev-ref", "HEAD"]).ok()?;
    if out.success {
        let branch = out.stdout.trim().to_string();
        if !branch.is_empty() && branch != "HEAD" {
            return Some(branch);
        }
    }
    None
}

pub fn github_repo(remote: &str) -> Option<(String, String)> {
    let cleaned = remote.trim().trim_end_matches('/').trim_end_matches(".git");
    let path = if let Some(rest) = cleaned.strip_prefix("https://github.com/") {
        rest
    } else if let Some(rest) = cleaned.strip_prefix("http://github.com/") {
        rest
    } else if let Some(rest) = cleaned.strip_prefix("git@github.com:") {
        rest
    } else if let Some(rest) = cleaned.strip_prefix("ssh://git@github.com/") {
        rest
    } else {
        return None;
    };
    let mut parts = path.split('/');
    let owner = parts.next()?.to_string();
    let repo = parts.next()?.to_string();
    if owner.is_empty() || repo.is_empty() {
        return None;
    }
    Some((owner, repo))
}

pub async fn create_github_draft(
    token: &str,
    owner: &str,
    repo: &str,
    tag: &str,
    title: &str,
    body: &str,
) -> AppResult<serde_json::Value> {
    if token.trim().is_empty() {
        return Err(AppError::validation("A GitHub token is required"));
    }
    let url = format!("https://api.github.com/repos/{owner}/{repo}/releases");
    let client = reqwest::Client::builder()
        .user_agent("TagOS-Studio/1.0")
        .timeout(std::time::Duration::from_secs(30))
        .build()
        .map_err(|e| AppError::message(format!("HTTP client error: {e}")))?;
    let response = client
        .post(&url)
        .header("Accept", "application/vnd.github+json")
        .header("X-GitHub-Api-Version", "2022-11-28")
        .bearer_auth(token)
        .json(&serde_json::json!({
            "tag_name": tag,
            "name": title,
            "body": body,
            "draft": true,
            "prerelease": false
        }))
        .send()
        .await
        .map_err(|e| AppError::message(format!("GitHub request failed: {e}")))?;
    let status = response.status();
    let payload: serde_json::Value = response
        .json()
        .await
        .unwrap_or_else(|_| serde_json::json!({}));
    if !status.is_success() {
        let message = payload
            .get("message")
            .and_then(|v| v.as_str())
            .unwrap_or("GitHub rejected the request");
        return Err(AppError::message(format!(
            "GitHub API error ({}): {message}",
            status.as_u16()
        )));
    }
    Ok(serde_json::json!({
        "id": payload.get("id"),
        "htmlUrl": payload.get("html_url"),
        "draft": payload.get("draft"),
        "tagName": payload.get("tag_name")
    }))
}

fn truncate(text: &mut String) {
    if text.len() > MAX_TEXT {
        let mut cut = MAX_TEXT;
        while !text.is_char_boundary(cut) {
            cut -= 1;
        }
        text.truncate(cut);
        text.push_str("\n... output truncated ...");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_github_remotes() {
        assert_eq!(
            github_repo("https://github.com/tagos/studio.git"),
            Some(("tagos".into(), "studio".into()))
        );
        assert_eq!(
            github_repo("git@github.com:owner/repo.git"),
            Some(("owner".into(), "repo".into()))
        );
        assert_eq!(github_repo("https://gitlab.com/owner/repo"), None);
    }

    #[test]
    fn sanitizes_git_refs() {
        assert!(sanitize_ref("main").is_some());
        assert!(sanitize_ref("feature/login").is_some());
        assert!(sanitize_ref("--upload-pack=evil").is_none());
        assert!(sanitize_ref("a b").is_none());
    }

    #[test]
    fn suggests_commit_messages_from_status() {
        let status = GitStatus {
            is_repo: true,
            branch: Some("main".into()),
            upstream: None,
            ahead: 0,
            behind: 0,
            files: vec![
                GitFileChange { path: "src/app.tsx".into(), status: "M".into(), staged: false },
                GitFileChange { path: "src/lib.ts".into(), status: "A".into(), staged: false },
            ],
            clean: false,
            remote_url: None,
            commits: Vec::new(),
            tags: Vec::new(),
            error: None,
        };
        let message = suggest_commit_message("demo", &status);
        assert!(message.starts_with("feat: update"));
        assert!(message.contains("Changed files"));
    }
}