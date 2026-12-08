use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

use serde_json::Value;

use crate::db::now_iso;
use crate::error::{AppError, AppResult};
use crate::models::{ProjectMetadata, ProjectScript, ScanCandidate};

const MAX_FILE_READ: u64 = 512 * 1024;
const MAX_SCAN_DEPTH: usize = 3;
const MAX_CANDIDATES: usize = 400;

const SKIP_DIRS: [&str; 20] = [
    "node_modules",
    "target",
    ".git",
    "dist",
    "build",
    ".next",
    ".nuxt",
    "venv",
    ".venv",
    "env",
    "__pycache__",
    "vendor",
    ".cache",
    ".vscode",
    ".idea",
    "bin",
    "obj",
    "coverage",
    "packages",
    "Pods",
];

#[derive(Debug, Clone)]
pub struct Detection {
    pub name: String,
    pub project_type: String,
    pub package_manager: Option<String>,
    pub is_git_repo: bool,
    pub language: Option<String>,
    pub framework: Option<String>,
    pub version: Option<String>,
    pub description: Option<String>,
    pub has_tests: bool,
    pub build_command: Option<String>,
    pub test_command: Option<String>,
    pub run_command: Option<String>,
    pub scripts: Vec<ProjectScript>,
    pub markers: Vec<String>,
    pub git_remote: Option<String>,
    pub git_branch: Option<String>,
    #[allow(dead_code)]
    pub extra: Value,
}

impl Detection {
    pub fn to_metadata(&self) -> ProjectMetadata {
        ProjectMetadata {
            language: self.language.clone(),
            framework: self.framework.clone(),
            version: self.version.clone(),
            description: self.description.clone(),
            git_remote: self.git_remote.clone(),
            git_branch: self.git_branch.clone(),
            has_tests: self.has_tests,
            build_command: self.build_command.clone(),
            test_command: self.test_command.clone(),
            run_command: self.run_command.clone(),
            scripts: self.scripts.clone(),
            markers: self.markers.clone(),
            updated_at: now_iso(),
        }
    }
}

pub fn detect(path: &Path) -> AppResult<Detection> {
    if !path.is_dir() {
        return Err(AppError::validation("Project path is not a directory"));
    }
    let folder_name = path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| path.display().to_string());
    let is_git_repo = path.join(".git").exists();
    let mut markers = Vec::new();
    let mut name = folder_name.clone();
    let mut version = None;
    let mut description = None;
    let mut scripts = Vec::new();
    let mut project_type = "unknown".to_string();
    let mut package_manager = None;
    let mut language = None;
    let mut framework = None;
    let mut has_tests = false;
    let mut build_command = None;
    let mut test_command = None;
    let mut run_command = None;

    if is_git_repo {
        markers.push(".git".to_string());
    }

    let package_json_path = path.join("package.json");
    if package_json_path.is_file() {
        markers.push("package.json".to_string());
        if let Some(json) = read_json(&package_json_path) {
            if let Some(value) = json.get("name").and_then(Value::as_str) {
                name = value.to_string();
            }
            version = json.get("version").and_then(Value::as_str).map(str::to_string);
            description = json.get("description").and_then(Value::as_str).map(str::to_string);
            let pm = detect_node_package_manager(path, &json);
            package_manager = Some(pm.clone());
            project_type = "node".to_string();
            language = Some(if path.join("tsconfig.json").exists() { "TypeScript" } else { "JavaScript" }.to_string());
            if let Some(deps) = json.get("dependencies") {
                framework = detect_js_framework(deps);
            }
            if framework.is_none() {
                if let Some(deps) = json.get("devDependencies") {
                    framework = detect_js_framework(deps);
                }
            }
            if let Some(script_map) = json.get("scripts").and_then(Value::as_object) {
                for (key, value) in script_map {
                    if let Some(cmd) = value.as_str() {
                        scripts.push(ProjectScript {
                            name: key.clone(),
                            command: cmd.to_string(),
                        });
                    }
                }
                if script_map.contains_key("test") {
                    test_command = Some(pm_test(&pm));
                    has_tests = true;
                }
                if script_map.contains_key("build") {
                    build_command = Some(pm_run(&pm, "build"));
                }
                if script_map.contains_key("dev") {
                    run_command = Some(pm_run(&pm, "dev"));
                } else if script_map.contains_key("start") {
                    run_command = Some(pm_run(&pm, "start"));
                }
            }
            if path.join("src-tauri").join("tauri.conf.json").is_file() {
                project_type = "tauri".to_string();
                framework = Some(match framework {
                    Some(existing) => format!("Tauri + {existing}"),
                    None => "Tauri".to_string(),
                });
                markers.push("src-tauri/tauri.conf.json".to_string());
            }
            if path.join("src").is_dir() && has_test_files(path) {
                has_tests = true;
            }
        }
    }

    let cargo_path = path.join("Cargo.toml");
    if cargo_path.is_file() {
        markers.push("Cargo.toml".to_string());
        if project_type == "unknown" {
            project_type = "rust".to_string();
            language = Some("Rust".to_string());
            package_manager = Some("cargo".to_string());
            build_command = Some("cargo build".to_string());
            test_command = Some("cargo test".to_string());
            run_command = Some("cargo run".to_string());
            has_tests = path.join("tests").is_dir() || rust_has_tests(path);
        }
        if let Some((cargo_name, cargo_version)) = read_cargo_package(&cargo_path) {
            if name == folder_name {
                name = cargo_name;
            }
            if version.is_none() {
                version = cargo_version;
            }
        }
        if project_type == "rust" && path.join("src-tauri").join("tauri.conf.json").is_file() {
            project_type = "tauri".to_string();
            framework = Some("Tauri".to_string());
        }
    }

    if project_type == "unknown" {
        let pubspec = path.join("pubspec.yaml");
        if pubspec.is_file() {
            markers.push("pubspec.yaml".to_string());
            project_type = "flutter".to_string();
            language = Some("Dart".to_string());
            package_manager = Some("pub".to_string());
            framework = Some("Flutter".to_string());
            build_command = Some("flutter build windows".to_string());
            test_command = Some("flutter test".to_string());
            run_command = Some("flutter run -d windows".to_string());
            has_tests = path.join("test").is_dir();
            if let Some(text) = read_text(&pubspec, 32_768) {
                for line in text.lines() {
                    if let Some(rest) = line.strip_prefix("name:") {
                        name = rest.trim().to_string();
                    }
                    if let Some(rest) = line.strip_prefix("version:") {
                        version = Some(rest.trim().to_string());
                    }
                    if let Some(rest) = line.strip_prefix("description:") {
                        description = Some(rest.trim().trim_matches('"').to_string());
                    }
                }
            }
        }
    }

    if project_type == "unknown" {
        let pyproject = path.join("pyproject.toml");
        let setup = path.join("setup.py");
        let requirements = path.join("requirements.txt");
        let pipfile = path.join("Pipfile");
        if pyproject.is_file() || setup.is_file() || requirements.is_file() || pipfile.is_file() {
            project_type = "python".to_string();
            language = Some("Python".to_string());
            for (marker, candidate) in [
                ("pyproject.toml", &pyproject),
                ("setup.py", &setup),
                ("requirements.txt", &requirements),
                ("Pipfile", &pipfile),
            ] {
                if candidate.is_file() {
                    markers.push(marker.to_string());
                }
            }
            package_manager = Some(if path.join("uv.lock").exists() {
                "uv".to_string()
            } else if path.join("poetry.lock").exists() {
                "poetry".to_string()
            } else if pipfile.is_file() {
                "pipenv".to_string()
            } else {
                "pip".to_string()
            });
            let dep_text = [&pyproject, &requirements, &setup, &pipfile]
                .iter()
                .filter_map(|candidate| fs::read_to_string(candidate).ok())
                .collect::<Vec<_>>()
                .join("\n")
                .to_ascii_lowercase();
            framework = if dep_text.contains("fastapi") {
                Some("FastAPI".to_string())
            } else if dep_text.contains("django") {
                Some("Django".to_string())
            } else if dep_text.contains("flask") {
                Some("Flask".to_string())
            } else {
                None
            };
            has_tests = path.join("tests").is_dir() || path.join("test").is_dir();
            if has_tests {
                test_command = Some("python -m pytest -q".to_string());
            }
            run_command = if framework.as_deref() == Some("FastAPI") {
                Some("python -m uvicorn main:app --reload".to_string())
            } else {
                None
            };
            if let Some((py_name, py_version, py_desc)) = read_pyproject(&pyproject) {
                if name == folder_name {
                    name = py_name;
                }
                if version.is_none() {
                    version = py_version;
                }
                if description.is_none() {
                    description = py_desc;
                }
            }
        }
    }

    if project_type == "unknown" && path.join("go.mod").is_file() {
        markers.push("go.mod".to_string());
        project_type = "go".to_string();
        language = Some("Go".to_string());
        package_manager = Some("go".to_string());
        build_command = Some("go build ./...".to_string());
        test_command = Some("go test ./...".to_string());
        run_command = Some("go run .".to_string());
        if let Some(text) = read_text(&path.join("go.mod"), 16_384) {
            for line in text.lines() {
                if let Some(rest) = line.trim().strip_prefix("module ") {
                    name = rest.rsplit('/').next().unwrap_or(rest).to_string();
                }
            }
        }
    }

    if project_type == "unknown" {
        if let Ok(entries) = fs::read_dir(path) {
            for entry in entries.flatten() {
                let file = entry.path();
                let ext = file.extension().and_then(|e| e.to_str()).unwrap_or_default();
                if ext.eq_ignore_ascii_case("sln") || ext.eq_ignore_ascii_case("csproj") {
                    markers.push(file.file_name().unwrap_or_default().to_string_lossy().to_string());
                    project_type = "dotnet".to_string();
                    language = Some("C#".to_string());
                    package_manager = Some("dotnet".to_string());
                    build_command = Some("dotnet build".to_string());
                    test_command = Some("dotnet test".to_string());
                    break;
                }
            }
        }
    }

    if project_type == "unknown" && markers.is_empty() {
        project_type = "folder".to_string();
    }

    if has_tests && test_command.is_none() && project_type == "node" {
        if let Some(pm) = &package_manager {
            test_command = Some(pm_test(pm));
        }
    }

    let (git_branch, git_remote) = if is_git_repo {
        (read_git_branch(path), read_git_remote(path))
    } else {
        (None, None)
    };

    markers.sort();
    markers.dedup();
    scripts.sort_by(|a, b| a.name.cmp(&b.name));

    Ok(Detection {
        name,
        project_type,
        package_manager,
        is_git_repo,
        language,
        framework,
        version,
        description,
        has_tests,
        build_command,
        test_command,
        run_command,
        scripts,
        markers,
        git_remote,
        git_branch,
        extra: serde_json::json!({ "detectedAt": now_iso() }),
    })
}

fn read_json(path: &Path) -> Option<Value> {
    let text = read_text(path, MAX_FILE_READ)?;
    serde_json::from_str(&text).ok()
}

fn read_text(path: &Path, max: u64) -> Option<String> {
    let meta = fs::metadata(path).ok()?;
    if meta.len() > max {
        return None;
    }
    fs::read_to_string(path).ok()
}

fn detect_node_package_manager(path: &Path, package_json: &Value) -> String {
    if let Some(pm) = package_json.get("packageManager").and_then(Value::as_str) {
        let name = pm.split('@').next().unwrap_or(pm);
        if !name.is_empty() {
            return name.to_string();
        }
    }
    if path.join("pnpm-lock.yaml").exists() {
        return "pnpm".to_string();
    }
    if path.join("yarn.lock").exists() {
        return "yarn".to_string();
    }
    if path.join("bun.lockb").exists() || path.join("bun.lock").exists() {
        return "bun".to_string();
    }
    "npm".to_string()
}

fn detect_js_framework(deps: &Value) -> Option<String> {
    let Some(map) = deps.as_object() else {
        return None;
    };
    let has = |name: &str| map.contains_key(name);
    if has("next") {
        Some("Next.js".to_string())
    } else if has("@tauri-apps/api") {
        Some("Tauri".to_string())
    } else if has("electron") {
        Some("Electron".to_string())
    } else if has("@angular/core") {
        Some("Angular".to_string())
    } else if has("svelte") {
        Some("Svelte".to_string())
    } else if has("vue") {
        Some("Vue".to_string())
    } else if has("solid-js") {
        Some("Solid".to_string())
    } else if has("react") {
        Some("React".to_string())
    } else if has("express") {
        Some("Express".to_string())
    } else if has("@nestjs/core") {
        Some("NestJS".to_string())
    } else {
        None
    }
}

fn pm_run(pm: &str, script: &str) -> String {
    match pm {
        "yarn" => format!("yarn {script}"),
        "bun" => format!("bun run {script}"),
        "pnpm" => format!("pnpm run {script}"),
        _ => format!("npm run {script}"),
    }
}

fn pm_test(pm: &str) -> String {
    match pm {
        "yarn" => "yarn test".to_string(),
        "bun" => "bun test".to_string(),
        "pnpm" => "pnpm test".to_string(),
        _ => "npm test".to_string(),
    }
}

fn has_test_files(path: &Path) -> bool {
    let mut count = 0;
    for entry in walkdir::WalkDir::new(path)
        .max_depth(4)
        .into_iter()
        .filter_entry(|e| !is_skipped_dir(e.path()))
        .flatten()
    {
        count += 1;
        if count > 3000 {
            break;
        }
        if !entry.file_type().is_file() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
        if (name.contains(".test.") || name.contains(".spec.") || name.starts_with("test_"))
            && ["ts", "tsx", "js", "jsx", "mjs", "cjs"].iter().any(|ext| name.ends_with(ext))
        {
            return true;
        }
    }
    false
}

fn rust_has_tests(path: &Path) -> bool {
    let src = path.join("src");
    if !src.is_dir() {
        return false;
    }
    let mut scanned = 0;
    for entry in walkdir::WalkDir::new(src)
        .max_depth(4)
        .into_iter()
        .filter_entry(|e| !is_skipped_dir(e.path()))
        .flatten()
    {
        if !entry.file_type().is_file() || entry.path().extension().and_then(|e| e.to_str()) != Some("rs") {
            continue;
        }
        scanned += 1;
        if scanned > 500 {
            break;
        }
        if let Some(text) = read_text(entry.path(), 256 * 1024) {
            if text.contains("#[test]") || text.contains("#[tokio::test]") {
                return true;
            }
        }
    }
    false
}

fn read_cargo_package(path: &Path) -> Option<(String, Option<String>)> {
    let text = read_text(path, 64 * 1024)?;
    let mut in_package = false;
    let mut name = None;
    let mut version = None;
    for line in text.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with('[') {
            in_package = trimmed.starts_with("[package]");
            continue;
        }
        if !in_package {
            continue;
        }
        if let Some(rest) = trimmed.strip_prefix("name =") {
            name = Some(rest.trim().trim_matches('"').to_string());
        }
        if let Some(rest) = trimmed.strip_prefix("version =") {
            version = Some(rest.trim().trim_matches('"').to_string());
        }
    }
    name.map(|n| (n, version))
}

fn read_pyproject(path: &Path) -> Option<(String, Option<String>, Option<String>)> {
    let text = read_text(path, 128 * 1024)?;
    let mut name = None;
    let mut version = None;
    let mut description = None;
    let mut in_project = false;
    for line in text.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with('[') {
            in_project = trimmed == "[project]" || trimmed == "[tool.poetry]";
            continue;
        }
        if !in_project {
            continue;
        }
        if let Some(rest) = trimmed.strip_prefix("name =") {
            name = Some(rest.trim().trim_matches('"').to_string());
        }
        if let Some(rest) = trimmed.strip_prefix("version =") {
            version = Some(rest.trim().trim_matches('"').to_string());
        }
        if let Some(rest) = trimmed.strip_prefix("description =") {
            description = Some(rest.trim().trim_matches('"').to_string());
        }
    }
    name.map(|n| (n, version, description))
}

fn read_git_branch(path: &Path) -> Option<String> {
    let git_dir = resolve_git_dir(path)?;
    let head = fs::read_to_string(git_dir.join("HEAD")).ok()?;
    let head = head.trim();
    Some(head.strip_prefix("ref: refs/heads/").unwrap_or(head).to_string())
}

fn resolve_git_dir(path: &Path) -> Option<PathBuf> {
    let dot_git = path.join(".git");
    if dot_git.is_dir() {
        return Some(dot_git);
    }
    if dot_git.is_file() {
        let raw = fs::read_to_string(&dot_git).ok()?;
        let target = raw.trim().strip_prefix("gitdir:")?.trim();
        let target_path = PathBuf::from(target);
        return Some(if target_path.is_absolute() {
            target_path
        } else {
            path.join(target_path)
        });
    }
    None
}

fn read_git_remote(path: &Path) -> Option<String> {
    let git_dir = resolve_git_dir(path)?;
    let config = fs::read_to_string(git_dir.join("config")).ok()?;
    let mut in_origin = false;
    for line in config.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with('[') {
            in_origin = trimmed == "[remote \"origin\"]";
            continue;
        }
        if in_origin {
            if let Some(url) = trimmed.strip_prefix("url =") {
                return Some(url.trim().to_string());
            }
        }
    }
    None
}

fn is_skipped_dir(path: &Path) -> bool {
    path.file_name()
        .and_then(|n| n.to_str())
        .map(|name| SKIP_DIRS.iter().any(|skip| name.eq_ignore_ascii_case(skip)))
        .unwrap_or(false)
}

fn has_marker(path: &Path) -> Vec<String> {
    let mut markers = Vec::new();
    for file in ["package.json", "Cargo.toml", "pyproject.toml", "requirements.txt", "setup.py", "pubspec.yaml", "go.mod", ".git"] {
        if path.join(file).exists() {
            markers.push(file.to_string());
        }
    }
    if let Ok(entries) = fs::read_dir(path) {
        for entry in entries.flatten() {
            let file = entry.path();
            let ext = file.extension().and_then(|e| e.to_str()).unwrap_or_default();
            if ext.eq_ignore_ascii_case("sln") || ext.eq_ignore_ascii_case("csproj") {
                markers.push(file.file_name().unwrap_or_default().to_string_lossy().to_string());
                break;
            }
        }
    }
    markers
}

fn strip_unc(path: String) -> String {
    match path.strip_prefix("\\\\?\\") {
        Some(rest) => rest.to_string(),
        None => path,
    }
}

pub fn is_safe_scan_root(root: &Path) -> bool {
    let Ok(root) = root.canonicalize() else {
        return false;
    };
    if root.parent().is_none() {
        return false;
    }
    let lower = strip_unc(root.to_string_lossy().to_ascii_lowercase());
    let blocked = [
        "windows",
        "program files",
        "program files (x86)",
        "programdata",
        "$recycle.bin",
        "system volume information",
        "recovery",
    ];
    let mut segments = lower.split('\\').filter(|s| !s.is_empty());
    let drive = segments.next().unwrap_or_default();
    if !drive.ends_with(':') {
        return false;
    }
    match segments.next() {
        Some(first) => !blocked.contains(&first),
        None => false,
    }
}

pub fn scan(roots: &[String], registered_paths: &[String]) -> AppResult<(Vec<ScanCandidate>, Vec<String>)> {
    let registered: HashSet<String> = registered_paths.iter().map(|p| p.to_ascii_lowercase()).collect();
    let mut candidates = Vec::new();
    let mut warnings = Vec::new();
    for root in roots {
        let root_path = PathBuf::from(root);
        if !root_path.is_dir() {
            warnings.push(format!("Skipped missing directory: {root}"));
            continue;
        }
        if !is_safe_scan_root(&root_path) {
            warnings.push(format!("Skipped unsafe or drive-root scan location: {root}"));
            continue;
        }
        let mut queue = vec![(root_path.clone(), 0usize)];
        while let Some((dir, depth)) = queue.pop() {
            if candidates.len() >= MAX_CANDIDATES {
                warnings.push(format!("Scan limit of {MAX_CANDIDATES} projects reached"));
                break;
            }
            {
                let markers = has_marker(&dir);
                if !markers.is_empty() {
                    match detect(&dir) {
                        Ok(detection) => {
                            let display_path = dir.display().to_string();
                            candidates.push(ScanCandidate {
                                path: display_path.clone(),
                                name: detection.name.clone(),
                                project_type: detection.project_type.clone(),
                                package_manager: detection.package_manager.clone(),
                                is_git_repo: detection.is_git_repo,
                                registered: registered.contains(&display_path.to_ascii_lowercase()),
                                markers,
                            });
                        }
                        Err(err) => warnings.push(format!("Could not inspect {}: {err}", dir.display())),
                    }
                }
            }
            if depth >= MAX_SCAN_DEPTH {
                continue;
            }
            let Ok(entries) = fs::read_dir(&dir) else {
                warnings.push(format!("Cannot read {}", dir.display()));
                continue;
            };
            for entry in entries.flatten() {
                let path = entry.path();
                let Ok(file_type) = entry.file_type() else {
                    continue;
                };
                if !file_type.is_dir() || is_skipped_dir(&path) {
                    continue;
                }
                let name = entry.file_name().to_string_lossy().to_string();
                if name.starts_with('.') || name.starts_with('$') {
                    continue;
                }
                queue.push((path, depth + 1));
            }
            if candidates.len() >= MAX_CANDIDATES {
                warnings.push(format!("Scan limit of {MAX_CANDIDATES} projects reached"));
                break;
            }
        }
    }
    candidates.sort_by(|a, b| a.path.to_ascii_lowercase().cmp(&b.path.to_ascii_lowercase()));
    candidates.dedup_by(|a, b| a.path.eq_ignore_ascii_case(&b.path));
    Ok((candidates, warnings))
}

pub fn normalize_display_path(path: &Path) -> String {
    let display = path.display().to_string();
    display.strip_prefix("\\\\?\\").unwrap_or(&display).to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(path: &Path, content: &str) {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).expect("mkdir");
        }
        fs::write(path, content).expect("write");
    }

    #[test]
    fn detects_node_project_with_react_and_tauri() {
        let tmp = tempfile::tempdir().expect("tmp");
        let root = tmp.path().join("app");
        write(
            &root.join("package.json"),
            r#"{"name":"demo-app","version":"2.1.0","description":"Demo","scripts":{"dev":"vite","build":"vite build","test":"vitest run"},"dependencies":{"react":"^18.0.0","@tauri-apps/api":"^2.0.0"},"devDependencies":{"typescript":"^5.0.0"}}"#,
        );
        write(&root.join("tsconfig.json"), "{}");
        write(&root.join("package-lock.json"), "{}");
        write(&root.join("src-tauri").join("tauri.conf.json"), "{}");
        let detection = detect(&root).expect("detect");
        assert_eq!(detection.name, "demo-app");
        assert_eq!(detection.project_type, "tauri");
        assert_eq!(detection.package_manager.as_deref(), Some("npm"));
        assert_eq!(detection.version.as_deref(), Some("2.1.0"));
        assert_eq!(detection.build_command.as_deref(), Some("npm run build"));
        assert_eq!(detection.test_command.as_deref(), Some("npm test"));
        assert_eq!(detection.run_command.as_deref(), Some("npm run dev"));
        assert!(detection.has_tests);
        assert!(detection.framework.as_deref().unwrap_or_default().contains("Tauri"));
    }

    #[test]
    fn detects_rust_project_and_tests() {
        let tmp = tempfile::tempdir().expect("tmp");
        let root = tmp.path().join("rusty");
        write(&root.join("Cargo.toml"), "[package]\nname = \"rusty\"\nversion = \"0.3.1\"\n");
        write(&root.join("src").join("main.rs"), "fn main() {}\n#[test]\nfn works() {}\n");
        let detection = detect(&root).expect("detect");
        assert_eq!(detection.project_type, "rust");
        assert_eq!(detection.language.as_deref(), Some("Rust"));
        assert_eq!(detection.version.as_deref(), Some("0.3.1"));
        assert_eq!(detection.test_command.as_deref(), Some("cargo test"));
        assert!(detection.has_tests);
    }

    #[test]
    fn detects_python_and_flutter() {
        let tmp = tempfile::tempdir().expect("tmp");
        let py = tmp.path().join("py");
        write(&py.join("pyproject.toml"), "[project]\nname = \"api\"\nversion = \"1.0.0\"\n");
        write(&py.join("requirements.txt"), "fastapi\nuvicorn\n");
        fs::create_dir_all(py.join("tests")).expect("tests dir");
        let py_det = detect(&py).expect("py detect");
        assert_eq!(py_det.project_type, "python");
        assert_eq!(py_det.framework.as_deref(), Some("FastAPI"));
        assert_eq!(py_det.test_command.as_deref(), Some("python -m pytest -q"));

        let flutter = tmp.path().join("flutter_app");
        write(&flutter.join("pubspec.yaml"), "name: flutter_app\nversion: 1.0.0+1\n");
        let flutter_det = detect(&flutter).expect("flutter detect");
        assert_eq!(flutter_det.project_type, "flutter");
        assert_eq!(flutter_det.test_command.as_deref(), Some("flutter test"));
    }

    #[test]
    fn scanning_ignores_heavy_directories_and_finds_nested_projects() {
        let tmp = tempfile::tempdir().expect("tmp");
        let root = tmp.path().join("workspace");
        write(&root.join("Cargo.toml"), "[package]\nname = \"root\"\n");
        write(&root.join("nested").join("package.json"), r#"{"name":"nested"}"#);
        write(&root.join("node_modules").join("pkg").join("package.json"), r#"{"name":"dep"}"#);
        write(&root.join(".hidden").join("thing").join("Cargo.toml"), "[package]\nname=\"hidden\"\n");
        let (found, warnings) = scan(&[root.display().to_string()], &[]).expect("scan");
        assert!(warnings.is_empty(), "warnings: {warnings:?}");
        let names: Vec<&str> = found.iter().map(|c| c.name.as_str()).collect();
        assert!(names.contains(&"nested"));
        assert!(!names.contains(&"dep"));
        assert!(!names.contains(&"hidden"));
    }

    #[test]
    fn rejects_drive_root_as_scan_root() {
        assert!(!is_safe_scan_root(Path::new("C:\\")));
        assert!(!is_safe_scan_root(Path::new("C:\\Windows")));
        assert!(!is_safe_scan_root(Path::new("C:\\Windows\\System32")));
        assert!(!is_safe_scan_root(Path::new("C:\\Program Files")));
        assert!(!is_safe_scan_root(Path::new("C:\\this\\folder\\does\\not\\exist")));
        assert!(!is_safe_scan_root(Path::new("D:\\")));
        let temp = std::env::temp_dir();
        assert!(is_safe_scan_root(&temp), "{} should be scannable", temp.display());
    }
}