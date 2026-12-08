# TagOS Studio — Architecture

TagOS Studio is a local-first Windows desktop application built with **Tauri 2** (Rust core) and a **React + TypeScript** user interface. There is no server component: every byte of application data lives in SQLite files on the machine, and any network traffic is initiated explicitly by the user (AI providers, GitHub draft releases, optional Git remotes).

## 1. Process model

```
┌──────────────────────────── TagOS Studio.exe (WebView2) ────────────────────────────┐
│  React 18 + Zustand (src/)                                                          │
│    stores: app · monitor · terminal · ai                                            │
│    pages:  Dashboard · Projects · Agents · Command Center · Resources …             │
│                │  invoke (typed wrappers in src/lib/api.ts)                          │
│                ▼                                                                    │
│  Rust core (src-tauri/src)                                                          │
│    commands/  ← one module per domain, ~75 #[tauri::command]s                       │
│    services/  ← detector · git · shell · credential · monitor · terminal · ai …      │
│    db/        ← rusqlite repositories + migrations                                  │
│    state.rs   ← AppState { paths, db, monitor, terminal, autopilot, ai }            │
└─────────────────────────────────────────────────────────────────────────────────────┘
```

| Layer | Technology | Responsibility |
| --- | --- | --- |
| UI shell | React 18, Vite 6, Tailwind 3, lucide-react | Rendering, navigation, optimistic state |
| Client state | Zustand 5 | Settings, projects, terminals, AI conversations, toasts, confirmations |
| IPC | `@tauri-apps/api` `invoke` + events | Typed command calls, streaming events |
| Core | Rust 2021 | Validation, filesystem/Git/PTY/HTTP work, persistence |
| Storage | SQLite (rusqlite, bundled) | All structured state, WAL mode, migrations |
| Secrets | Windows Credential Manager (keyring crate) | AI provider keys, GitHub token |

## 2. Rust core

### 2.1 Bootstrap (`lib.rs`, `services/paths.rs`)

1. `AppPaths::init` resolves the config directory (`%APPDATA%\com.tagos.studio`), reads the optional bootstrap file `storage.json`, and resolves the data directory (Tauri `app_data_dir`, `%APPDATA%\com.tagos.studio` on Windows, or the configured custom path).
2. Rolling file logging is initialised in `<data>/logs/tagos.log`.
3. `Db::open` runs `PRAGMA user_version` migrations, enables WAL, foreign keys and a 5 s busy timeout.
4. Stale terminal sessions from a previous run are marked `ended`.
5. The `Monitor` sampling thread starts once; `TerminalManager` and `AutopilotManager` are constructed; interrupted Autopilot tasks are reconciled to a terminal state.
6. `AppState` is registered with `app.manage`, then all commands are exposed via `generate_handler!`.
7. A tray icon (menu: *Open TagOS Studio* / *Quit TagOS Studio*, left-click restores the window) is created with the bundled app icon.

`WindowEvent::CloseRequested` on the main window is intercepted: when the `close_to_tray` setting is on (default) and the tray exists, the close is prevented and the window is hidden. The process keeps running with its terminals, AI streams and Autopilot worker; quitting happens only through the tray menu, which raises `RunEvent::Exit`.

On `RunEvent::Exit` all AI streams are cancelled and every PTY is terminated (process-tree kill) so no orphan processes remain.

### 2.2 Command modules (`src-tauri/src/commands/`)

| Module | Commands |
| --- | --- |
| `system.rs` | app/storage info, settings whitelist, logs, backups, restore, relocate, system snapshot, process list/kill, open data folder |
| `projects.rs` | project CRUD, bounded scanning, status, saved commands, command history, Git status/diff/suggest/commit/push/release notes, notes CRUD |
| `terminal.rs` | start/write/run/resize/kill/list/buffer |
| `ai.rs` | providers CRUD, key testing, model refresh, conversations, messages, streaming chat, project agent loop, cancel, GitHub token |
| `autopilot.rs` | plan creation, approval/run, cancel, list/get/logs/delete |
| `releases.rs` | local release records, status transitions, deletion, GitHub draft creation |

Every command returns `AppResult<T>`; errors are `AppError { kind, message }` and serialise to a structured object the frontend converts into `ApiError`.

### 2.3 Services

- **detector** — reads manifests (`package.json`, `Cargo.toml`, `pyproject.toml`, `pubspec.yaml`, `go.mod`, `.sln`/`.csproj`, …) to infer type, language, framework, version and build/test/run commands. Scanning is bounded (depth, entry counts, skipped folders such as `node_modules`, `.git`, `target`, `dist`), and system locations are rejected as scan roots.
- **git** — thin wrapper over the `git` CLI. Read-only first (`status --porcelain`, `diff`, `log`, `tag`), with commit/push only after an explicit confirmation flag. Child processes are created with `CREATE_NO_WINDOW`.
- **shell** — runs a captured command inside a PowerShell wrapper with a working directory, timeout, cancellation token and process-tree kill (`taskkill /T /F`). ANSI sequences are stripped from captured output.
- **monitor** — a single `sysinfo::System` owned by one sampling thread (default every 2 s). Commands read the latest cached snapshot; a `refresh_now` path re-samples only when the UI asks.
- **terminal** — real ConPTY sessions via `portable-pty`; output is pumped to `terminal://output` events, stripped of ANSI, and kept in a 500 KB ring buffer per session.
- **ai** — `reqwest` (rustls) with streaming responses for Ollama (`/api/chat`) and OpenAI-compatible `/v1/chat/completions`. Deltas are emitted as `ai://stream` events with a request id; cancellation is a shared `AtomicBool`.
- **agent** — project-scoped tool runtime for the AI chat. The model answers with a fenced ```` ```tool ```` JSON block (`tool`, `arguments`); `parse_tool_call` extracts it, `AgentTools` executes `list_dir`, `read_file`, `search_text`, `write_file` (only with the edit toggle) or `run_command` (only with the command toggle, 120 s timeout, denylist). Paths are canonicalised and must stay under the project root; reads are capped at 2 MB / 4000 lines, writes at 400 KB, tool output at 24 000 characters. A text protocol was chosen over native function calling so every Ollama/OpenAI-compatible gateway works. The loop (max 12 steps) streams quietly per step and re-emits only the final answer, while `ai://agent` events show each step to the UI.
- **credential** — `keyring` 3 targeting the Windows credential store. Keys are named `ai-provider:{id}` and `github:token`; values are never returned to the frontend.
- **autopilot** — builds deterministic plans (no model involved), persists them, executes only after `approve_autopilot_task(confirmed = true)` on a worker thread, logs every step to SQLite and emits `autopilot://event`.

### 2.4 Database

SQLite with `user_version` migrations (one transaction per version). Tables: `projects`, `project_metadata`, `project_notes`, `project_commands`, `saved_commands`, `command_history`, `terminal_sessions`, `ai_providers`, `ai_models`, `conversations`, `messages`, `releases`, `development_tasks`, `task_logs`, `application_settings`.

Backups use `VACUUM INTO ?1` (an online, consistent copy). Restore and storage relocation write a staging file and are applied on the next launch; the running database is never overwritten in place.

## 3. Frontend

```
src/
  App.tsx            bootstrap, keyboard shortcuts, view switch
  components/        Layout, Sidebar, TopBar, CommandPalette, Toasts, ConfirmDialog,
                     ui primitives, MarkdownView, ProjectSelect, ErrorBoundary
  pages/             Dashboard, Projects, ProjectDetail, Agents (agent toolbar + step rows), CommandCenter,
                     Resources, Releases, Knowledge, Autopilot, Settings
  stores/            app (settings/navigation/toasts/confirmations), monitor, terminal, ai
  lib/               api.ts (typed IPC), format.ts, useMonitorPolling.ts
```

- **Routing** is Zustand state (`view` + `projectId`); each page mounts only when selected, so idle modules hold no timers or listeners.
- **One page per module** lives in `src/pages`; heavy lists (processes, logs, notes) request bounded result sets from Rust.
- **Polling** happens only while `Dashboard` or `Resources` is mounted, and pauses when `document.hidden` is true.
- **Confirmations** are centralised: `requestConfirm({ … })` renders a modal and runs the action on approval; destructive backend commands additionally require `confirmed: true`.
- **Events** are registered once (terminal and AI stores guard with module-level flags) and filtered by id, so no WebView listener leaks.
- **Command Center layouts** (`tabs` | `columns` | `rows` | `grid`) are kept in `localStorage`; the grid renders one `TerminalPane` per visible tab, each owning its draft (`terminal` store), scroll container and controls. The active tab is always the first pane.
- **Agent UI** keeps three toggles in `localStorage` (`tagos.agent.mode/write/shell`); the request carries them to Rust, and `ai://agent` steps render live until the final answer replaces them. Persisted `role: "tool"` messages render as collapsible chips.

## 4. Security model

| Area | Control |
| --- | --- |
| Secrets | Windows Credential Manager; never logged, never serialised to the UI |
| Shell | PTY starts only allow PowerShell, pwsh, cmd, bash or an absolute `.exe`; captured commands are validated and run through a controlled wrapper |
| Processes | `taskkill /T /F` for PTYs; Autopilot uses a bounded timeout; killing a system process requires confirmation and rejects protected names/PIDs |
| Git | Commit/push/release require `confirmed`; GitHub token only used for the draft release REST call |
| Releases | Local statuses limited to `draft`/`ready`; GitHub releases are created as drafts and never published automatically |
| Web content | Strict CSP, no remote assets, no `eval`; Markdown is rendered as text nodes |
| Filesystem | Scan roots are bounded and system directories are rejected; backups refuse to overwrite existing files |
| Agent tools | Every agent path is canonicalised and must start with the canonical project root (`..` and outside paths rejected); writes require an explicit toggle and are capped; commands require a second toggle, run with a 120 s timeout, and `format`/`diskpart`/`shutdown`/`restart-computer`/`stop-computer`/`clear-disk` are refused |
| Background mode | Closing hides the window only while a tray icon exists; quitting through the tray runs the same shutdown path that cancels AI streams and kills PTYs |

## 5. Performance profile

- One monitoring thread (2 s default, configurable), PTY reader threads only while terminals are open, a task thread only while Autopilot runs.
- No model is loaded, downloaded or polled automatically; model lists are fetched only on explicit *Refresh*.
- Frontend ships as a single ~350 KB JS bundle (~93 KB gzipped) with CSS ~36 KB; lists render bounded result sets.

## 6. Data locations

| Item | Default path |
| --- | --- |
| Database | `%APPDATA%\com.tagos.studio\tagos.db` (WAL) |
| Logs | `%APPDATA%\com.tagos.studio\logs\tagos.log` |
| Bootstrap | `%APPDATA%\com.tagos.studio\storage.json` |
| Secrets | Windows Credential Manager |

Both locations are visible in Settings → Storage and can be relocated from there (applied on restart).
