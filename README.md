# TagOS Studio — README

[![CI](https://github.com/Tagiyevffm/TagOSStudio/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Tagiyevffm/TagOSStudio/actions/workflows/ci.yml)
[![Release](https://github.com/Tagiyevffm/TagOSStudio/actions/workflows/release.yml/badge.svg)](https://github.com/Tagiyevffm/TagOSStudio/actions/workflows/release.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

TagOS Studio is a local-first Windows 11 desktop **Personal Developer Command Center**: it keeps your projects, terminals, AI conversations, notes, release preparation and Autopilot task runs in one place, backed by SQLite on your own machine.

- **Stack:** React 18 + TypeScript + Vite + Tailwind + Zustand · Tauri 2 (Rust) · SQLite (rusqlite) · Windows Credential Manager
- **Installer:** `src-tauri/target/release/bundle/nsis/TagOS Studio_1.0.0_x64-setup.exe` (per-user, no admin prompt)
- **Portable binary:** `src-tauri/target/release/tagos-studio.exe`

## Quick start (installed app)

1. Run the NSIS installer and launch **TagOS Studio** from the Start Menu.
2. Open **Settings → AI providers** and add a provider:
   - Ollama (default `http://127.0.0.1:11434`)
   - LM Studio or any OpenAI-compatible endpoint
   - OpenAI (`https://api.openai.com/v1`, requires a key)
3. Open **Settings → General**, add one or more *scan folders*, and press **Scan** on the Projects page (or add a single project from its folder).
4. Optionally store a GitHub personal access token in **Settings → Git & GitHub** to create draft releases.

The app works fully without any AI provider or network access.

## Build from source

Prerequisites:

- Node.js 20+ and npm
- Rust 1.80+ with the MSVC toolchain (`rustup default stable-x86_64-pc-windows-msvc`)
- Visual Studio Build Tools with the “Desktop development with C++” workload
- WebView2 runtime (preinstalled on Windows 11)

```powershell
npm install
npm test                                        # frontend unit tests
cargo test --manifest-path src-tauri/Cargo.toml  # Rust unit tests
npm run build                                   # type-check + production bundle
npx tauri dev                                   # run in development mode
npx tauri build                                 # release binary + NSIS installer
```

Development commands:

| Command | Purpose |
| --- | --- |
| `npm run dev` | Vite dev server only (UI in a browser has no Rust backend) |
| `npx tauri dev` | Full application with hot-reload |
| `npm test` | Vitest + Testing Library |
| `npm run icon:gen` | Regenerates the app icon set (from `logo.png`) |

## CI / releases

Two GitHub Actions workflows run on `windows-latest`:

| Workflow | Trigger | What it does |
| --- | --- | --- |
| `ci.yml` | push or pull request to `main`, manual run | type check, frontend tests, Rust tests, production bundle; on `main` pushes it also builds the NSIS installer and keeps it as a 14-day artifact |
| `release.yml` | tag `v*` | checks the tag against `src-tauri/tauri.conf.json`, builds the installer, and publishes a GitHub Release with the installer and portable exe |

Release checklist — bump the version in `package.json`, `src-tauri/Cargo.toml` and `src-tauri/tauri.conf.json` together, then:

```powershell
git commit -am "Release 1.0.1"
git tag v1.0.1
git push origin main --tags
```

A tag that does not match the configured version fails the release workflow before the build starts.

## Configuration

Everything is configurable in **Settings** and stored in SQLite:

| Setting | Where | Notes |
| --- | --- | --- |
| Scan folders | Settings → General | Roots used by the Projects scan (system folders are rejected) |
| Default shell | Settings → General | `powershell.exe`, `pwsh.exe`, `cmd.exe`, `bash.exe` or an absolute `.exe` |
| Startup view | Settings → General | Module shown at launch |
| Resource interval | Settings → General | 2 s by default; the backend samples on a single thread |
| Autopilot timeout | Settings → General | Default per-step timeout (30–1800 s) |
| Git author | Settings → General | Optional override for commits made from TagOS |
| AI providers & keys | Settings → AI providers | Keys go to Windows Credential Manager, never to SQLite |
| GitHub token | Settings → Git & GitHub | Only used for creating draft releases |
| Close to tray | Settings → General | On by default: the X button hides TagOS instead of quitting |
| Data location | Settings → Storage | Copy data elsewhere and switch on restart |

### Storage layout

| Item | Default location |
| --- | --- |
| Database (WAL) | `%APPDATA%\com.tagos.studio\tagos.db` |
| Logs | `%APPDATA%\com.tagos.studio\logs\tagos.log` |
| Bootstrap (data dir override) | `%APPDATA%\com.tagos.studio\storage.json` |
| Secrets | Windows Credential Manager |

Example `storage.json` for a custom data directory:

```json
{ "dataDir": "D:\\TagOS-Data" }
```

### Backups

**Settings → Storage → Create backup** writes a consistent online copy (`VACUUM INTO`). It never overwrites an existing file. A restore is validated and staged, then applied on the next launch.

## Using the modules

| Module | What it does |
| --- | --- |
| Dashboard | Live counts, recent activity, recent commands, system pulse |
| Projects | Register/scan projects, inspect detected toolchain, Git panel, notes |
| AI Agents | Streaming chat with your providers, project-aware agent tools (read/search/edit/run), conversation history |
| Command Center | Real PTY terminals with four layouts (single, split, stacked, 2×2), history, saved commands |
| Resources | CPU/memory/disk/network telemetry, process table with confirmed termination |
| Releases | Local draft/ready release records, Git-derived notes, GitHub draft creation |
| Knowledge | Project notes of seven kinds with global search |
| Autopilot | Deterministic build/test/release plans that run only after approval, with full logs |
| Settings | Configuration, providers, storage, logs, about |

Keyboard: `Ctrl+K` command palette, `Ctrl+B` collapse sidebar, `Enter` runs a terminal command, `↑`/`↓` recall terminal history, `Enter` sends in chat and `Shift+Enter` inserts a newline.

## AI agent tools (project access)

With a project selected, the Agents composer shows a small toolbar:

| Toggle | What it unlocks |
| --- | --- |
| **Agent tools** (default on) | `list_dir`, `read_file`, `search_text` inside the project folder |
| **Allow edits** (default off) | `write_file` — create or overwrite project files |
| **Allow commands** (default off) | `run_command` — PowerShell in the project root, 120 s timeout, destructive commands blocked |

Every tool call is displayed as a step with its real result and stored with the conversation, so the transcript shows exactly which files were read or changed. The model is instructed to inspect files instead of guessing. Paths are canonicalised against the project root — `..` and anything outside the project are rejected.

## Background mode

Closing the window with **X** hides TagOS to the notification area instead of quitting (configurable in **Settings → General**). Terminals, AI streams and Autopilot runs keep going. Left-click the tray icon to restore the window; right-click it for **Open TagOS Studio** and **Quit TagOS Studio**. Quit shuts the terminals down cleanly.

## Safety and privacy

- No telemetry, analytics, cloud sync or auto-updates.
- AI requests go **only** to the endpoints you configure, with keys you provide.
- Destructive actions (delete, terminate process, restore, relocate), Git commits/pushes and GitHub releases require explicit confirmation; the backend re-checks a `confirmed` flag.
- GitHub releases are always created as drafts — TagOS never publishes.
- Autopilot shows the exact commands and never commits, pushes or publishes.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| “Connect an AI provider” | Settings → AI providers, then **Test** |
| AI replies stall | Provider endpoint reachable? Model id correct? Press *Refresh* to list models |
| Terminal refuses a shell | Only PowerShell/pwsh/cmd/bash or an absolute `.exe` path is accepted |
| Scan finds nothing | Add scan folders in Settings → General; system directories are intentionally skipped |
| Diagnostics | Settings → Logs, Settings → Storage (paths), `%APPDATA%\com.tagos.studio\logs\tagos.log` |

## Documentation

- `ARCHITECTURE.md` — layers, modules, data flow, security model
- `FEATURES.md` — complete feature list
- `DEVELOPMENT_LOG.md` — build history and resolved issues
- `TEST_REPORT.md` — verification results

## License

MIT — see [LICENSE](LICENSE). Copyright © 2026 Tagiyev.

Third-party dependencies keep their own licenses; `package-lock.json` and `Cargo.lock` pin the exact versions used by this build.
