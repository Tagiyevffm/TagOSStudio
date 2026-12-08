# TagOS Studio — Test Report

All results below were produced on this machine during this build session; nothing is estimated. This report covers the follow-up build that added project agent tools, terminal layouts, the supplied logo and background/tray mode.

## Environment

| Item | Value |
| --- | --- |
| OS | Windows 11 (build 26300) x64 |
| CPU | 12th Gen Intel Core i5-1235U (12 threads) with Intel Iris Xe graphics |
| Memory | 7.7 GB total |
| Node / npm | v26.1.0 / 12.0.2 |
| Rust | 1.96.0, x86_64-pc-windows-msvc |
| WebView2 | 158 (system runtime) |

## 1. Frontend type check

```
$ npx tsc --noEmit
```

Result: pass (exit code 0). Strict mode with `noUnusedLocals`, `noUnusedParameters`, `noFallthroughCasesInSwitch` enabled.

## 2. Frontend unit tests

```
$ npm test        # vitest run
```

Result: 25 passed / 25, in 7 files.

| File | Tests | Covers |
| --- | --- | --- |
| src/lib/format.test.ts | 6 | byte/duration/number formatting, path shortening |
| src/stores/app.test.ts | 5 | navigation, sidebar/palette toggles, confirmation success and failure, toasts |
| src/stores/terminal.test.ts | 4 | start session, command submission guards, per-pane drafts, closing tabs |
| src/stores/ai.test.ts | 4 | optimistic send and persistence, agent permission forwarding, error surfacing, empty-message guard |
| src/components/ConfirmDialog.test.tsx | 3 | hidden when idle, runs action only after confirm, cancel path |
| src/components/MarkdownView.test.tsx | 2 | structure rendering, raw HTML never injected |
| src/components/ProjectSelect.test.tsx | 1 | no-project-context option |

## 3. Rust unit tests

```
$ cargo test --manifest-path src-tauri/Cargo.toml
```

Result: 38 passed / 0 failed (plus 0 binary and doc tests).

New in this build: `services::agent` parses a fenced tool request, ignores plain answers, and rejects paths outside the project root. The existing suites cover SQLite migrations and CRUD, project detection, scan-root safety, knowledge search, settings, Autopilot planning, terminal persistence, AI provider handling, shell capture/timeout/cancellation and credential masking.

## 4. Production frontend bundle

```
$ npm run build      # tsc --noEmit && vite build
```

Result: pass.

| Asset | Size | Gzip |
| --- | --- | --- |
| dist/assets/index-CVI_zFqi.js | 357.62 kB | 95.23 kB |
| dist/assets/index-BW1qeWLa.css | 36.86 kB | 7.32 kB |
| dist/assets/logo-ClLRKpu0.png | 45.45 kB | n/a |
| dist/index.html | 0.46 kB | n/a |

The original 1254×1254 logo is the icon source; the UI bundles a 256×256 copy.

## 5. Tauri production build

```
$ npx tauri build
```

Result: pass (release profile, LTO, opt-level s, stripped, panic abort; `tray-icon` feature enabled).

| Artifact | Size |
| --- | --- |
| src-tauri/target/release/tagos-studio.exe | 8 466 432 bytes (8.07 MiB) |
| src-tauri/target/release/bundle/nsis/TagOS Studio_1.0.0_x64-setup.exe | 3 319 147 bytes (3.17 MiB) |

The installer shrank from 3.96 MiB to 3.17 MiB after downscaling the UI logo asset; the executable embeds the icon set generated from `logo.png`.

## 6. Runtime smoke test (release build)

Launched `src-tauri/target/release/tagos-studio.exe` and inspected it live:

- The window opened with title **TagOS Studio** and the app created its SQLite database and log at `%APPDATA%\com.tagos.studio` (Tauri's `app_data_dir` resolves to Roaming on Windows).
- Closing the window with `WM_CLOSE` (the same message the X button sends) hid it instead of ending the process: `alive=True`, `visible=False`, and the log recorded `Main window hidden; TagOS Studio keeps running in the tray`.
- The hidden frame was restored with `ShowWindow(SW_RESTORE)` (the same Win32 call `window.show()` uses), confirming the window is recoverable while the process keeps running.
- With `close_to_tray` set to `false` in the database, the next `WM_CLOSE` ended the process (`exited=True`) and the log showed no “hidden” entry. The setting was restored to `true` afterwards.

Verified window state with `EnumWindows`/`IsWindowVisible` on the real `Tauri Window` handle; the tray icon itself was **not** clicked by automation.

## 7. Manual verification checklist

| Area | Check | Result |
| --- | --- | --- |
| Dashboard | Live counters, empty states, system pulse (verified in the first build) | OK |
| Confirmations | Destructive and remote actions require the dialog (automated in ConfirmDialog.test.tsx) | OK |
| Background mode | X hides to tray; quit from tray raises the normal exit path that kills PTYs | Window/process paths verified; tray menu click not automated |
| Shutdown | Stopping the process leaves no tagos-studio.exe child processes behind | OK |

UI navigation beyond the Dashboard was not driven by synthetic input on this machine (synthetic mouse input is not reliable in this session), so the remaining modules — including the new terminal layouts and agent step UI — are covered by type checks, unit tests and the Rust tests listed above rather than by recorded click-throughs.

## 8. GitHub Actions

The workflows are committed and the first run executed on GitHub's `windows-latest` runners:

| Workflow | Trigger | Result |
| --- | --- | --- |
| CI | push `2c11b54` to `main` | **success** — Tests (Windows) and Windows installer jobs both green |
| Release | tag `v*` | not executed yet (no tag pushed) |

Run: https://github.com/Tagiyevffm/TagOSStudio/actions/runs/47991687867

- Tests job: `npm ci`, `tsc --noEmit`, 25 frontend tests, 38 Rust tests and the production bundle all succeeded on the runner.
- Installer job: `npx tauri build` succeeded; artifact `tagos-studio-windows-installer` (7 411 212 bytes, executable + NSIS installer) uploaded with 14-day retention.
## 9. Not verified in this environment

- A real AI round-trip with tools: no Ollama, LM Studio or API key is configured on this machine. The streaming client, tool parser, path sandbox and cancellation paths are covered by Rust unit tests and type-checked UI code.
- A real GitHub draft release: no token was provided. The request builder, token handling and confirmation gate are unit-tested up to the HTTP call.
- Automatic updates and code signing are intentionally out of scope.