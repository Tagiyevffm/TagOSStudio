# TagOS Studio — Development Log

Chronological record of how this build was produced, including the problems found and how they were resolved.

## 1. Environment audit

- Windows 11 x64, Node v26.1.0, npm 12.0.2, Rust 1.96.0 (MSVC), Git 2.56, WebView2 runtime 158.0.4370.45 present, NSIS toolchain cached by Tauri.
- ~83 GB free disk; the workspace path contains a space (`C:\project\TagOS Studio`), which required quoting discipline in every build script.
- `npm install` initially failed during the esbuild postinstall step on this machine. Resolved by using the already-present `node_modules/@esbuild/win32-x64` binary instead of re-downloading it; the install then completed with the lockfile intact.

## 2. Backend (Rust / Tauri 2)

1. Scaffolded the crate with `tauri 2`, dialog/opener plugins and a strict release profile (`lto`, `codegen-units = 1`, `opt-level = "s"`, `strip`, `panic = "abort"`).
2. Data layer: `Db` wrapper around `rusqlite` (bundled SQLite), WAL mode, foreign keys, busy timeout, `user_version` migrations, and typed repositories per domain (projects, notes, commands, terminals, AI, releases, tasks, settings).
3. Services: project detector, Git wrapper, PowerShell command runner, credential manager bridge, system monitor, PTY terminal manager, AI streaming client, Autopilot planner/executor, paths/logging.
4. Commands: six modules exposing ~75 commands, all returning structured `AppError` values.
5. Lifecycle: on exit, cancel AI streams and terminate every PTY process tree; on start, mark stale terminal sessions ended and reconcile interrupted Autopilot tasks.

### Backend issues found and fixed

| Issue | Fix |
| --- | --- |
| Missing `thiserror` dependency produced 176 compile errors | Added `thiserror = "2"` |
| `lib.rs` lacked the `tauri::Manager` trait import | Imported the trait |
| Borrow conflict while cloning a terminal buffer | Clone the `Arc` and drop the sessions guard before cloning |
| `monitor.rs` tuple destructuring error and undefined `disks` binding | Rewrote the disk sampling loop |
| `shell.rs` `kill_tree` / `shell_command` signature mismatch | Pass `Some(child.id())` and build the `Command` locally |
| `creation_flags` unresolved on `git` commands | Imported `std::os::windows::process::CommandExt` under `cfg(windows)` |
| Autopilot closure wanted `&str` but received `String` | Pass `&format!(...)` |
| AI history returned the oldest N messages | Query the newest N and reverse them |
| Python framework detection read only the first manifest | Concatenate `pyproject.toml`, `requirements.txt`, `setup.py`, `Pipfile` before matching |
| Note search with `%` returned nothing | Treat `%`/`_` as literal characters (LIKE with ESCAPE plus an explicit `%` match) |
| Provider deletion test assumed conversations were deleted | Conversations are intentionally kept with `provider_id = NULL`; test updated to the real behaviour |
| Autopilot custom-command test assumed the Git step was always absent | The Git inspection step is prepended for Git repos; test now locates the custom step |
| `is_safe_scan_root` accepted drive roots | Reimplemented with segment checks (any drive letter), UNC prefix stripping and a wider blocklist |
| Shadowed `list` binding in a DB test failed to compile | Renamed the local binding |
| Dead-code warnings (unused helpers, `with_mut`, `json_or_default`, `resolve_program`, `mask`, `session_project`, `config_dir`) | Removed or `#[cfg(test)]`-gated; `cargo check --tests` is now warning-free |

## 3. Frontend (React / TypeScript)

1. Design system: dark graphite palette with mint accent, CSS variables, Tailwind component classes (`.card`, `.btn`, `.input`, `.badge`, `.page`, terminal and Markdown styles).
2. Layout: fixed sidebar grouped by Workspace / Intelligence / Delivery / System, top bar with project switcher, command palette (`Ctrl+K`), toasts and a single confirmation dialog.
3. State: Zustand stores for app (settings, projects, navigation, toasts, confirmations), monitor history, multi-tab terminals and AI conversations.
4. Pages: Dashboard, Projects, Project Detail, AI Agents, Command Center, Resources, Releases, Knowledge, Autopilot, Settings.

### Frontend issues found and fixed

| Issue | Fix |
| --- | --- |
| `tsc -b` failed with no project references | Build script changed to `tsc --noEmit && vite build` |
| `EmptyState` expected a bare `ComponentType`, rejecting lucide icons | Prop type is now `LucideIcon` |
| `ProjectSelect` had no “no context” option used by Agents | Added `allowNone` |
| Unused imports/variables (`Badge`, `AlertTriangle`, `Settings2`, `shortPath`, `X`, `Unlisteners`, `applyInfo`) broke `noUnusedLocals` | Removed or wired into the UI |
| Agents' model was overwritten by a provider effect every time providers reloaded | Model is set only when the provider changes; reopening a conversation restores its provider/model |
| Agents' Send button showed a spinner when merely disabled | Replaced with a static icon |
| Missing `src/test/setup.ts` required by the Vitest config | Added setup with `jest-dom`, cleanup and a `crypto.randomUUID` fallback |
| Syntax error in a Settings confirmation object (stray semicolon) | Corrected |
| Project fixture missing `markers`/`updatedAt` | Fixture aligned with `ProjectMetadata` |
| One format test asserted the wrong shortened path | Test corrected to the actual (and intended) `…\Projects\TagOS Studio` output |

## 4. Verification runs

1. `npm install` — completed (with the esbuild note above).
2. `npx tsc --noEmit` — clean (strict, `noUnusedLocals`, `noUnusedParameters`).
3. `npm test` — 14 frontend tests across 4 files, all passing.
4. `cargo check --tests` — no warnings.
5. `cargo test` — 35 Rust unit tests, all passing.
6. `npm run build` — production bundle built.
7. `npx tauri build` — release binary and NSIS installer produced (see `TEST_REPORT.md`).

## 5. Decisions worth recording

- **No xterm.js**: the terminal is a real PTY driven by line-based input with ANSI stripping in Rust. This keeps the bundle small and the memory profile flat while still running genuine interactive shells and long-running dev servers (with a documented limitation for full-screen TUIs).
- **Deterministic Autopilot**: no model decides what runs. Plans are derived from detected commands, shown verbatim, and require explicit approval — which is also what makes the audit log meaningful.
- **Secrets stay in Windows**: the database records only `has_key`; every secret read happens in Rust at the moment of use.
- **Staged restore/relocation**: data-destructive storage operations never touch the live database; they are validated, staged, and applied on the next launch.
- **Bounded scanning**: workspace discovery is depth- and count-limited and refuses system folders so a mis-configured root cannot freeze the UI or enumerate the OS drive.

## 6. Follow-up build — agent tools, terminal layouts, branding, background mode

This round addressed three user-reported gaps plus a background-mode request, and rebuilt the installer from the same commit line.

### 6.1 AI agents can work inside a project

- Added `services/agent.rs`: a project-scoped tool runtime (`list_dir`, `read_file`, `search_text`, `write_file`, `run_command`) with canonicalised paths that must stay under the project root.
- Added `run_agent_turn` in `commands/ai.rs`: up to 12 steps, quiet streaming per step, tool results appended to the in-memory history and persisted as `role = "tool"` messages, final answer emitted as one `ai://stream` text. New `ai://agent` events carry step/tool/target/status so the UI can show progress.
- Chose a fenced ```` ```tool ```` JSON protocol instead of native function calling: every configured gateway (Ollama, LM Studio, OpenAI-compatible proxies) supports plain text, while native tool calling does not.
- Writes and commands are separate, default-off toggles; the system prompt only advertises the tools that are actually enabled.

| Issue | Fix |
| --- | --- |
| `unused import: json` after switching prompt rendering to plain strings | Import only `serde_json::Value`; tests import `json!` locally |
| Tool results could grow without bound across 12 steps | Each result is truncated to 12,000 characters before entering the history; per-call output is capped at 24,000 |
| A model could ask for a path outside the project | `resolve()` rejects `..` before canonicalising and re-checks `starts_with(root)` |
| Chat responses would have leaked intermediate tool-call text into the UI | `stream_completion` gained an `emit` flag; agent steps stream silently, only the final answer is emitted |

### 6.2 Terminal layouts

- Command Center now offers four layouts — single, two columns, two rows, 2×2 grid — persisted in `localStorage` (`tagos.terminal.layout`).
- Each `TerminalPane` owns its input draft (per-tab drafts in the terminal store), scroll container, and Ctrl+C / Clear / Kill controls; the active tab is always the first pane.

| Issue | Fix |
| --- | --- |
| A leftover reference to `command` in the sidebar pin action broke the type-check (`TS2304`) | Replaced with `setPinCommand('')` |
| The old page-level input ref/auto-scroll logic assumed exactly one terminal | Moved it into `TerminalPane` with per-pane refs and store-backed drafts |

### 6.3 Branding

- Generated the complete icon set from the supplied `logo.png` with `npx tauri icon logo.png` (Windows 32/64/128/256, Store/Square logos, `icon.ico`, `icon.icns`, iOS/Android).
- Sidebar mark and boot screen now render the logo; the bundled UI asset is downscaled to 256×256 (45 KB) while the original 1254×1254 file remains the icon source.
- `npm run icon:gen` now runs `tauri icon logo.png`; the obsolete synthetic icon generator was removed.

### 6.4 Background mode

- Added a tray icon with *Open TagOS Studio* / *Quit TagOS Studio*; left-click restores and focuses the window.
- `WindowEvent::CloseRequested` is intercepted when the new `close_to_tray` setting is on (default) **and** the tray exists: the window is hidden instead of destroyed, so terminals, AI streams and Autopilot keep running.
- The setting is persisted in SQLite and exposed in Settings → General → *Window & background*; turning it off restores immediate exit.
- Tray *Quit* calls `app.exit(0)`, which still runs `RunEvent::Exit` cleanup (cancel AI streams, terminate PTY process trees).

| Issue | Fix |
| --- | --- |
| Hiding the window without a tray icon would strand the process | Close-to-tray only applies when `tray_by_id("main")` exists; otherwise the window closes normally |
| Tauri 2 requires an explicit feature for tray APIs | `tauri = { version = "2", features = ["tray-icon"] }` |

### 6.5 Verification (this build)

1. `npx tsc --noEmit` — clean.
2. `npm test` — 25 tests across 7 files, all passing (added per-pane draft and agent-permission tests).
3. `cargo check --tests` — clean.
4. `cargo test` — 38 tests, all passing (added agent parsing/path-sandbox tests).
5. `npx tauri build` — release binary and NSIS installer rebuilt successfully.

## 7. CI/CD automation

- `.github/workflows/ci.yml` — runs on every push/PR to `main` (and manually) on `windows-latest`: `npm ci`, `tsc --noEmit`, 25 Vitest tests, 38 Rust tests, production bundle. On `main` pushes a second job builds the NSIS installer and uploads the executable + installer as a 14-day artifact.
- `.github/workflows/release.yml` — runs on `v*` tags: refuses to build when the tag does not equal `src-tauri/tauri.conf.json`'s version, then builds the installer and publishes a GitHub Release with the installer and portable exe plus generated release notes.
- Both workflows pin Node 20, stable Rust via `dtolnay/rust-toolchain`, and cache Cargo with `Swatinem/rust-cache` (`src-tauri -> target`).
- The release workflow is intentionally unsigned; the release body tells users SmartScreen may warn.
- First CI run (commit `2c11b54`) finished green: test job and installer job both passed, and the `tagos-studio-windows-installer` artifact (7 411 212 bytes) was uploaded — [run 47991687867](https://github.com/Tagiyevffm/TagOSStudio/actions/runs/47991687867). The release workflow has not run yet; it activates with the first `v*` tag.

