# AGENTS.md — Chrono audit rules
# Place this file in: Downloads\projects\chrono-app\tauri\  (run Codex from that folder)

Chrono is a Windows desktop time tracker built with Tauri 2 (Rust backend) and a plain
JavaScript UI. It logs the day in half-hour cells on a yearly grid, syncs to Google Drive,
and shows a read-only Google Calendar panel. The owner uses it daily: the live tracker is
REAL PERSONAL DATA.

## Mode
READ-ONLY AUDIT. Do not edit, create, rename or delete any file except the report below.
Do not run cargo/npm installs or builds, the app, or the tests. Never open, copy or
modify the live data folder or any time-tracker.json. Never contact Google.
Do not browse the web.

## Scope — read ONLY these paths (relative to this folder)
- src-tauri/src/main.rs           ← entry point → lib.rs
- src-tauri/src/lib.rs
- src-tauri/src/repository.rs
- src-tauri/src/integrity.rs
- src-tauri/src/jsjson.rs
- src-tauri/src/platform.rs
- src-tauri/src/drive.rs
- src-tauri/src/gcal.rs
- src-tauri/tauri.conf.json
- src-tauri/capabilities/main.json
- src-tauri/Cargo.toml            ← deps + release profile only
- ui/index.html                   ← UI entry point
- ui/theme-boot.js, ui/desktop-bridge.js, ui/app.js, ui/core.js, ui/storage.js,
  ui/events.js, ui/layout.js, ui/shell.js, ui/analysis.js, ui/editor-state.js,
  ui/note-editor.js, ui/calendar-panel.js

## Never read
preview-profile/, tests/ (including tests/results/), src-tauri/target/, src-tauri/gen/,
src-tauri/src/bin/parity.rs, ui/data/, ui/assets/, ui/styles/ (CSS — only if a finding
needs it), node_modules/, lock files.
Also never read anything OUTSIDE this tauri folder: not ../src (old Electron version),
not ../build, ../dist-suite, ../backup-*, and not projects\chrono\.

## Stay on task
- No refactors, no style/naming/formatting comments, no "while I'm here" work.
- If something outside scope looks relevant, add ONE line under
  "Out of scope — flagged" in the report. Do not go read it.
- Only report issues you can point to by file:line. No generic best-practice filler.

## Output
Write the report to `audits/chrono.md`. Nothing else.
