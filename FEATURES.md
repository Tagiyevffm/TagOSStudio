# TagOS Studio — Features

Everything below is implemented in this build. Nothing is mocked: data comes from SQLite, the filesystem, Git, the Windows system APIs, real PTY processes, or endpoints you configure.

## Dashboard

- Live summary of registered projects, active projects, Git repositories, AI providers with stored keys, known models, notes, conversations, releases and running Autopilot tasks.
- Recent projects (last opened), recent activity (commits, notes, releases, tasks), recent terminal commands and saved commands.
- System pulse: CPU, memory and disk utilisation from the same sampler used by Resources.
- Empty states everywhere a module has no data yet — no placeholder statistics.

## Projects

- Register a project by folder picker or path entry; the detector infers type, language, framework, version, description, package manager, Git repository/remote/branch and **build / test / run** commands from real manifest files.
- Bounded workspace scan: choose scan folders in Settings, discover nested projects (depth limited, `node_modules`/`.git`/`target`/`bin`/`obj`/`dist` skipped), register the ones you want.
- Search, filter (all / git / active / archived), archive/restore and remove with confirmation.
- Project detail: detected toolchain, saved commands, command history, Git panel (branch, ahead/behind, staged/unstaged files, diff viewer, suggested commit message, confirmed commit and confirmed push), and a release-notes generator from Git log.
- Project notes (see Knowledge) with quick add/edit from the detail view.

## AI Agents

- Multiple providers: Ollama (local), OpenAI, and any OpenAI-compatible endpoint (LM Studio, llama.cpp, vLLM, gateways).
- Streaming responses rendered as Markdown while tokens arrive; stop button cancels the stream in Rust.
- Conversation list stored in SQLite, per-conversation model/provider restore, optional project context attachment, copy answer.
- **Agent tools:** with a project attached, the model can list folders, read files and search the project before answering. Two explicit toggles unlock file writes and PowerShell commands in the project root. Every call appears as a step with the real tool output, and results are persisted with the conversation.
- Tool access is implemented as a fenced request protocol, so it works with every model — including endpoints that do not support native function calling.
- All paths are canonicalised against the project root: `..`, drive-root and Windows-directory access are rejected. File reads are size-capped, command output is capped, and destructive shell commands are blocked.
- Explicit *Refresh models* discovers models from the endpoint; nothing is downloaded or loaded automatically.
- API keys live in Windows Credential Manager and are never sent back to the UI, logged, or included in backups.

## Command Center

- Real ConPTY terminals (PowerShell, pwsh, cmd, bash or an absolute .exe path), multiple tabs, per-tab buffer restored after restarting the app.
- Four selectable layouts, remembered between sessions: one terminal, two side by side, two stacked, or a 2×2 grid. Each pane has its own prompt, draft, scroll position and Ctrl+C / Clear / Kill controls; clicking a tab brings it to the first pane.
- Line-based command entry plus raw input, keyboard history, run-in-project working directories, ANSI-free output view with auto-scroll.
- Stop button sends Ctrl+C; *Kill* terminates the whole process tree.
- Command history and saved commands (global or per project) stored in SQLite.

## Resources

- CPU total/cores/name, memory and swap, uptime, network throughput, disk usage per volume, process count.
- Process table with sorting and filtering, protected-process flags, and confirmed termination (`taskkill`-free `sysinfo` kill with a denylist for system-critical processes).
- Sampling is a single 2 s thread backend-side; the UI polls only while the page is visible.

## Releases

- Local release records per project: version, title, notes (generated from Git history), checklist, status `draft` → `ready`.
- Status is limited by design: publishing happens on GitHub, not from TagOS.
- Optional GitHub **draft** release creation using your token and the repository's GitHub origin, after an explicit confirmation dialog.

## Knowledge

- Notes of seven kinds (note, session, decision, bug, solution, todo, doc) attached to projects.
- Global search across title and content, kind filter, preview and full editor, create/update/delete with confirmation.

## Autopilot

- Deterministic plans (never model-generated) for `full_check`, `build`, `tests`, `release_prep` and `custom` tasks.
- The exact command, working directory, rationale, risk and timeout of every step is displayed **before** anything runs.
- Execution starts only after *Approve & run*; cancel stops the running step and its process tree.
- Every step logs to SQLite with exit code, duration and trimmed output; a Markdown report summarises the run. Interrupted runs are reconciled on startup.
- Autopilot never commits, pushes or publishes.

## Settings

- General: scan directories, default shell, startup view, resource sampling interval, Autopilot timeout, log level, Git author identity, AI defaults.
- AI providers: add/edit/delete, presets for Ollama/LM Studio/OpenAI, test connection, refresh models, store/replace/delete keys.
- Git & GitHub: token status, store/replace/remove token, explicit safety rules for remote actions.
- Storage & backup: data and database paths, free disk space, create backup (or save as…), staged restore applied on restart, relocate data directory, open data folder.
- Logs: application log viewer with refresh and copy.
- About: version, Tauri version, OS, paths, privacy statement.

## Cross-cutting

- Background mode: closing the window hides TagOS to the notification area instead of quitting, so terminals, AI streams and Autopilot runs continue. Left-click the tray icon to restore; right-click for *Open TagOS Studio* / *Quit TagOS Studio*. Configurable in Settings → General (on by default).
- Command palette (`Ctrl+K`) for navigation, project jumps and workspace refresh; `Ctrl+B` collapses the sidebar.
- Toast notifications and a single confirmation system for every destructive or remote action.
- Error boundary around the UI; structured backend errors surfaced with retry actions.
- Strict Content Security Policy, no telemetry, no analytics, no cloud sync.
- App branding uses the supplied TagOS logo: the icon set (`32/64/128/256/512`, Store logos, `icon.ico`, `icon.icns`, iOS/Android assets), the sidebar mark, the boot screen and the NSIS installer icon are all generated from `logo.png`.
