# Chronus — deep audit (2026-11-07)

Audit only: no source file was changed. This report is the only file added.

**What was audited:** the working copy on `main` as it is on disk, including the
**uncommitted 1.0.3 work** (26 files, +571 / −129 lines). Every Rust file in
`tauri/src-tauri/src` was read in full except `gcal.rs` (read from line 196 on), `things.rs`
(outline and the account code) and `macrotrack.rs` (read to line 260). The two Things crates
were checked through their tests. On the UI side the save, close and load-window paths in
`app.js`, the diffs of every changed UI file, `core.js` `normalize`, `reminders.js`,
`calendar-rules.js`, `beta-features.js` and every place where user text goes into HTML were
reviewed. Everything else in `tauri/ui` got targeted greps only. Also checked: `install.ps1`,
`Cargo.lock` versions, `.gitignore`, and the legacy `src/` tree.

**Not done:** I did not open your live data (`%APPDATA%\Chrono`) or the tracker copies in
`install-backups/`. I did not drive the installed app, sign in to anything or contact Google.

---

## 1. Summary

| Severity | Count |
|---|---|
| Critical | 0 |
| High | 1 |
| Medium | 5 |
| Low | 14 |

**Good news first:** in the working copy, every one of the 25 findings from the Nov 6 audit
looks fixed in code (table in section 3). This includes both Criticals (renaming or removing an
activity left older history behind). Tests are green: Rust 45 + 36 + 25, JS 52/52, UI smoke 67/67.

**The five that matter most:**

1. **H1** None of the 1.0.3 fixes are committed. They sit as uncommitted changes on `main`, and
   the version still says 1.0.2.
2. **M1** If the tray icon fails to load, closing the window hides Chronus with no way back
   except launching it again.
3. **M2** The old Electron starter file `src/data/initial-data.json` holds a full year of your
   logged time (365 days, 12,160 half-hours). It is committed to GitHub. The repo is private,
   but the data is still in its history.
4. **M3** The code is very hard to change safely. `app.js` is 271 KB in long, minified-style
   lines. Add-on scripts reach into its globals. There is no lint, type check or CI.
5. **M4** None of the new 1.0.3 behaviour has a test: hide to tray, `--quit`, Ctrl+Q, and the
   history loading after startup (on the Rust side).

**What looks solid:**
- Atomic, verified tracker writes with checkpoints (`integrity.rs:678`, `repository.rs:256`).
- The generation check is repeated under the write lock (`lib.rs:246`).
- Drive keeps the losing copy in every conflict (`drive.rs:659`).
- The strict CSP (`script-src 'self'`) and consistent `esc()` on every value I traced.
- Minimal Tauri permissions.
- The new load window design: the page holds recent days, the rest arrives right after start,
  and the backend fills in whatever the page doesn't hold (`integrity.rs:48`).

---

## 2. Findings

### High

| ID | Area | What's wrong | Where | Fix |
|---|---|---|---|---|
| H1 | Process | The whole 1.0.3 change set (tray, load window, renames, 401 retry, layout, installer) is uncommitted on `main`. One `git checkout .`, a bad merge, or a disk problem loses it, and nothing records what is installed. The version is still `1.0.2` in `Cargo.toml:3` and `tauri.conf.json:4`, but `install.ps1:34` already says "1.0.3 and later hide to the tray". So About and recovery-point manifests will report 1.0.2 for 1.0.3 behaviour. | `git status`; `tauri/src-tauri/Cargo.toml:3`; `tauri/src-tauri/tauri.conf.json:4` | Bump to 1.0.3 and commit, ideally on a branch with a PR like #1 and #3. |

### Medium

| ID | Area | What's wrong | Where | Fix |
|---|---|---|---|---|
| M1 | Window | Close now always hides the window to the tray. If the tray icon fails, that failure is only logged, so closing the window leaves Chronus running and invisible. The only way back is to launch it again (single-instance then shows it). | `lib.rs:1016-1018` (tray error only logged); `lib.rs:1074-1084` (hide with no check) | Keep a `tray_ok` flag. Without a tray, treat close as quit. |
| M2 | Privacy | `src/data/initial-data.json` (Electron era) holds 365 days with 12,160 logged half-hours. It was committed in `aa5362d` and pushed to `austinchaselange-png/chronus` (private). The 1.0.1 audit cleaned the Tauri starter file but not this one. | `src/data/initial-data.json` | Replace it with the empty starter, or drop `src/` (it is archived in `chronus-legacy`). Rewriting history is optional because the repo is private. |
| M3 | Maintainability | `tauri/ui/app.js` is 271 KB with minified-style lines (up to thousands of characters each). The same `esc()` is copied into 14 files. Add-on scripts call app.js globals through `typeof x === 'function'` checks (e.g. `extras.js:71`, `shell.js:331`), so a rename breaks them silently. There is no lint, type check or CI on push. | `tauri/ui/*.js` | Run Prettier once to make lines readable (no logic change). Then add one shared `ui/util.js`, `// @ts-check` with JSDoc, and a GitHub Action that runs the existing tests. |
| M4 | Tests | No test covers: hide to tray, `--quit`, Ctrl+Q; the Rust `store_load_history` command; a save from a page that already holds full history (the C1 fix end to end); Drive sync against a fake server; `install.ps1`. | `tauri/tests/`, `lib.rs` | Add a Rust test for `with_stored_history` plus a rename across the window. Add an isolated e2e check that close hides and `--quit` saves and exits. |
| M5 | Performance | Every save sends and checks the whole history. The page stringifies all of `state` (`app.js:517`). Rust then loads and deep-copies the stored tracker twice (`lib.rs:182`, `lib.rs:198`), validates it 4 times (`lib.rs:192`, `repository.rs:257`, `integrity.rs:679`, `integrity.rs:685`), hashes it, compares it, writes it and reads it back twice. Fine at about 1 MB per year. It grows linearly, so a few years in, each keystroke costs several MB of work. Now that 1.0.3 loads full history again, the window no longer limits this. | as listed | Skip the extra validations on the save path, and keep the cached `Current` instead of cloning. Longer term, save per day (only changed days). |

### Low

| ID | Area | What's wrong | Where | Fix |
|---|---|---|---|---|
| L1 | Dates | The mood shortcut with nothing selected uses the **UTC** date (`toISOString().slice(0,10)`). In New York after 7–8 PM it opens tomorrow's mood, or nothing at all. | `app.js:2937` | Use `localDateKey()`. |
| L2 | Load window | If the stored tracker has no day inside the window (no use for over a month), the page starts at `historyFrom`. The days between the last stored day and that date are never created, so the Timeline jumps (e.g. Aug 31 → Oct 1). 1.0.1 filled that gap. | `app.js:246-253` | After history loads, run `ensureDaysThroughToday` from the true last day. |
| L3 | Load window | Older days now pass through `Core.normalize` and are saved back. Unknown day fields are dropped, whitespace-only notes are cleared, and secondary codes that no longer exist are removed. Low risk, since 1.0.1 already normalized every day, but these days were byte-exact in 1.0.2. | `app.js:300` (`loadOlderHistory`); `core.js:28-31` | Accept, or keep unknown day fields in `normalize`. |
| L4 | Shutdown | Not checked in the real app: with close-to-tray, a Windows sign-out or restart while Chronus is hidden may not run the save handshake or the Drive push on close. Saves are debounced to 180 ms, so at most the last moment is at risk. | `lib.rs:1066-1094` | Handle `WM_QUERYENDSESSION` / `RunEvent::ExitRequested` and run the same flush. |
| L5 | Calendar rules | The "done" list lives in webview `localStorage`, not the tracker. Planned cells stay when an event moves or is cancelled. Auto-logged cells skip undo (`history: false`). | `calendar-rules.js:14-16`, `:39`, `:42` | Remember which cells a rule planned, and clear them when the event changes. |
| L6 | Calendar | The token refresh ignores the HTTP status. A Google 5xx or HTML reply is reported as "Couldn't reach Google", and the panel switches to offline cached mode. | `gcal.rs:684-689` | Check the status before `.json()` and map 5xx to `sync`. |
| L7 | Privacy | `calendar-cache.json` keeps event titles, descriptions and locations unencrypted for up to 400 days. | `gcal.rs:31`, `gcal.rs:206-213` | Store the cache with DPAPI too, or drop descriptions. |
| L8 | Security | DPAPI is used with no extra entropy (CurrentUser), so any program running as you can decrypt the Google and Things sign-ins. This is normal for desktop apps; noted for completeness. | `platform.rs:19-21` | Optional: pass an app-specific entropy blob. |
| L9 | Integrations | Things uses the unofficial Things Cloud protocol and stores your Things password (DPAPI). It can break or be blocked at any time. | `things.rs:8`, `things.rs:295` | Informational. Keep the "Connect from Things 3" path as the default. |
| L10 | Keyboard | Ctrl+Q quits from anywhere (also while typing a note) with no confirmation. It saves first, so this is only an annoyance. | `titlebar.js:132-135` | Ignore it inside text fields, or ask once. |
| L11 | MacroTrack | If reading back the displaced file fails, `.macrotrack-data.json.replaced-*` files are left behind. Daily backups in MacroTrack's folder are never pruned from Chronus's side. | `macrotrack.rs:217-223`, `:200-206` | Clean stale `replaced-*` files on the next write. |
| L12 | Disk | `install-backups/` holds 4 plain-text tracker copies plus 2 exes each (127 MB), and nothing prunes it. `src-tauri/target` is 7.7 GB. Both are now git-ignored. | `install.ps1:59-66` | Keep the last 3 backups; run `cargo clean` now and then. |
| L13 | Build | Two `reqwest` versions (0.12.28 and 0.13.5) are compiled in, which makes the exe bigger and the build slower. Clippy reports 8 style warnings. | `Cargo.lock` | Line up on one `reqwest` version and run `cargo clippy --fix`. |
| L14 | Performance | Smart fill polls the selection every 350 ms. The Things "time logged" helper observes every DOM change in the whole document. | `beta-features.js:229`, `beta-features.js:198` | Use the existing `chrono:edited` and selection events instead. |

---

## 3. Nov 6 findings, status in the working copy

All of these are **fixed in code, uncommitted, and not checked in the real app**.

| ID | Fix seen |
|---|---|
| C1, C2 | Renames and removals wait for the full history (`requireFullHistory`). Rust keeps the page's days as sent and only adds days it lacks (`fill_missing_days`). |
| H1 | Rolling window from the 1st of last month (`integrity.rs:17`); the older days load right after start (`store_load_history`). |
| H2, H3 | CSV export and import wait for the full history; rows outside the tracker's dates are reported separately. |
| H4, L1, L2, L3 | `groupColor()` is used for goals and the sidebar; group colours follow a group rename; Settings swatches use `uiColor`; `Analysis` uses the same first-activity rule. |
| H5 | `install-backups/` is in `.gitignore`. |
| M1–M4 | Cells can shrink to 7 px; the icon sidebar shows below 900 px; panels overlay when there's no room; the time axis thins labels; the year heatmap scrolls to today; the minimum window is 720×600. |
| M5 | A Calendar 401 drops the cached token and retries once. |
| M6 | One window date, computed in Rust from today and sent to the page. |
| L4 | The Month view follows the date change at midnight and New Year. |
| L5, L6 | The Things sign-in, PNG and CSV/HTML exports use `write_file_atomic`. |
| L7 | Offline Drive error text is plain. |
| L8 | The installer backs up `drive-sync.json` and handles a first install. |
| L9 | User-visible text and file names say "Chronus". |
| L10 | Close hides to the tray; Quit is in the tray, File › Quit and Ctrl+Q. |
| L11 | Timeline cells show a focus ring. |
| L12 | Recurring-block and band timers are replaced by edit events. |

---

## 4. Test results

| Run | Result |
|---|---|
| `node --test tauri/tests/*.test.cjs` | **52/52 pass** |
| `node --check` on all 33 UI scripts | all pass |
| `node tauri/tests/ui-smoke.mjs` (headless Edge, sample data, temp profile) | **67/67 pass** |
| `cargo test --lib` (`tauri/src-tauri`) | **45 pass**, 1 ignored (needs a real Things cache) |
| `cargo test` `things-cloud` / `things-sync` (on a scratch copy, so no files appear in the repo) | **36 / 25 pass** |
| `cargo clippy --all-targets` | 0 errors, 8 style warnings |
| `cargo audit` | not installed, not run |
| `e2e.js`, `issue-runtime.mjs` | not run (need a built exe or write into `tests/results`) |

---

## 5. Ten feature ideas

Each idea builds on code that already exists in Chronus. Effort: S = a day or two, M = about a week, L = more.

1. **Day-level merge for Google Drive sync (M).** Today a conflict makes you pick one whole
   tracker (`drive.rs:659`). Keep a copy of the last synced tracker next to `lastSyncedHash`,
   then merge three ways per cell: changes on different days or cells merge silently, and only
   the same cell edited on both sides asks you. The conflict dialog would almost never appear.

2. **Drive-for-desktop folder sync (S–M).** This is open item #1 in HANDOFF. Sync through
   `G:\My Drive\Chronus\` the same way MacroTrack does, reusing the content-hash and conflict
   logic, with no Google Cloud project or OAuth. You already have Drive for desktop.

3. **"What was I doing?" from the active app (M).** Every minute, sample the foreground app and
   window title (`GetForegroundWindow`, next to `idle_seconds` in `lib.rs:1183`) and keep it
   only on this PC. Rules like "Code.exe → Work" or "chess.com → Chess" pre-fill a suggestion
   for empty past cells, the way the away banner does now. Nothing is logged until you accept.

4. **Natural-language quick log (S).** Ctrl+Alt+L already opens a box (`quick-log.js`). Let it
   take "2–4pm study, 4:30 gym 1h, slept 11–7", parse it into cells with the existing
   autocomplete for activity names, show a preview, and apply it as one undoable edit.

5. **Log from your phone through Things (M).** You already sync Things. Add a Things to-do like
   `chronus: gym 5-6:30pm` on the phone. Chronus picks it up on the next refresh, logs it, and
   marks it done. Phone logging with no new app or server (`things.rs`, `things-panel.js`).

6. **Time-blocking (M).** Drag a Things to-do or a Calendar event onto the Timeline to plan its
   cells. Planned cells already exist, and Beta has "plan vs actual". Add a daily "plan kept"
   score in the Weekly Review.

7. **Activity merge / remap tool (S).** Settings › Activities › "Merge into…" and "Fix unknown
   codes": list every code in history that isn't an activity (likely after the 1.0.2 rename
   bug), with counts per code and date range, and remap them in one protected edit. Now safe,
   because renames reach the whole history.

8. **Mood and energy insights (S–M).** You log mood and energy per day. Add an Insights card
   with plain sentences such as "Mood is +0.6 on days after 7+ h of sleep" or "Energy is
   lowest on days with over 3 h of Wasted Time", from simple per-day comparisons with a
   minimum sample size (`analysis.js`).

9. **Limits and smarter reminders (S).** Goals today are "at least" targets. Add "at most"
   limits per group, like "Wasted Time ≤ 8 h / week", with a sidebar warning as you get close.
   Make reminder hours configurable (now fixed at 8 AM–11 PM, `reminders.js:25`), and add an
   optional end-of-day "review today" notification.

10. **"What changed" for recovery points (M).** Recovery points are trustworthy but opaque.
    Add a diff view: days changed, cells per activity gained or lost, notes added or removed
    (`compare_payloads` in `integrity.rs:449` already computes most of this). Show it before a
    restore and in the large-edit dialog, so you can see what you're about to keep or undo.
