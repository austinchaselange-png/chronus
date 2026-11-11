# Chronus — full audit (2026-11-08)

Audit only: no source file was changed. This report is the only file added.

**What was audited:** `main` at `3054119` (Chronus 1.0.3, not pushed yet) plus the one
uncommitted change (`tauri/ui/styles/app.css`, split-cell diagonal). The Nov 7 deep audit
already covered most of 1.0.3, so this pass read in full everything that arrived after it:
`merge.rs`, `folder_sync.rs`, `activity_sense.rs`, the 1.0.3 diffs of `lib.rs`, `drive.rs`,
`gcal.rs`, `integrity.rs`, `platform.rs`, `repository.rs`, `tray.rs`, `macrotrack.rs`,
`things.rs`, and the new UI modules `nl-log.js`, `app-sense.js`, `limits.js`,
`time-blocking.js`, `activity-safety.js`, `recovery-diff.js`, `sync-extras.js`,
`mood-insights.js` (statistics part). Also `install.ps1`, `tauri.conf.json`,
`capabilities/main.json`, and the Settings save path in `app.js` (activity renames).
The rest of `tauri/ui` got targeted greps only.

**Hands-on test (added later the same day):** the installed app was driven with computer use on
the DELL monitor: maximised, snapped left (half screen), the minimum window size, larger text,
light and dark themes. Results are in section 2 (H4, M6, M7, L13–L15) and section 4b.
I did not open `%APPDATA%\Chrono` or `install-backups/`. Nothing was signed in, synced or sent.

---

## 1. Summary

| Severity | Count |
|---|---|
| Critical | 0 |
| High | 4 |
| Medium | 7 |
| Low | 15 |

**The five that matter most:**

1. **H4** Google Drive sync is signed out on this PC ("Google access was removed or expired"),
   so your tracker has no copy off this computer. Only Settings › Sync says so; the sidebar
   still shows a green "Saved".
2. **H1** Renaming or swapping an activity's code updates past cells but not recurring blocks,
   calendar rules, app rules, limits or time-blocking plans. After a swap they quietly log the
   *other* activity. Activity goals for the old code are deleted on the next load.
3. **H3** "Merge changes from both sides" (**switched on in your app**) doesn't notice an
   activity code rename, swap or removal on one device. New entries from the other device end up
   on the wrong activity or on a code that no longer exists. Dormant until Drive is reconnected.
4. **H2** Plain-English quick log reads "6-8 dinner" or "5-7 gym" as 6 PM → 8 AM (14 h) and
   overwrites what was there. (Off in your app.)
5. **M6** The "You were away" banner covers the footer totals at every size. At the minimum
   window size it wraps one word per line and covers a week of the grid and the Activities panel.

**What looks solid:**
- Every Nov 7 finding I re-checked is fixed, except the ones listed again below (section 3).
- The three-way merge is careful in the right places: it refuses on any cell conflict,
  re-validates the result, keeps a protected recovery point first, and only merges against a
  base whose hash matches `lastSyncedHash` (`drive.rs`, `folder_sync.rs:101`).
- Folder sync never overwrites a file that changed since it was read (`folder_sync.rs:114`),
  and it reports a missing drive instead of creating folders on it.
- Mood insights are statistically honest: minimum samples, Welch t-test, Benjamini–Hochberg,
  and a Spearman direction check (`mood-insights.js`).
- Every new module escapes user text before it goes into HTML.
- CSP and Tauri permissions are still minimal. Clippy is now clean.

---

## 2. Issues

### High

| ID | Area | What's wrong | Steps to reproduce | Where | Fix |
|---|---|---|---|---|---|
| H1 | Activities | A code change in Settings › Activities ("Change past cells too") rewrites `slots`, `secondarySlots` and recent-activity prefs only. These keep the old code: recurring blocks (`recurring[].code`), calendar rules (`calendarRules[].code`), Beta app rules (`beta.appRules[].code`), Beta limits (`beta.limitRules[].target = "code:…"`) and the time-blocking `day.plan[]`. After a **swap** (4 ↔ 4b, which the dialog allows) they point at the other activity, so ✓ on a recurring block or calendar auto-log logs the wrong one. After a plain rename they silently stop working, and "Plan kept" counts every old plan as missed. `goals.activityTargets` with the old code are dropped by `normalize` on the next load. (The "Keep past cells" path does move goals, but not the rest.) | Make a recurring block for activity A. Swap the codes of A and B in Settings and choose "Change past cells too". The block now shows and logs B. | `app.js:2524-2539` (rename map); `core.js:41` (goal filter); `recurring.js:109`; `calendar-rules.js:74,80`; `app-sense.js:37`; `limits.js:29`; `time-blocking.js:141` | Run the same `renameCode` over every stored code reference in one place (and over `retarget` too), with a test that swaps two codes. |
| H2 | Quick log (Beta) | Bare ranges that cross the 6/7 o'clock line are read as overnight: "6-8 dinner" → 6:00 PM to 8:00 AM (14 h), "5-7 gym" → 14 h, "6:30-7:30 gym" → 13 h. Typed in the evening, the block is in the past, so it is logged (not planned) and replaces every cell it covers, sleep included. The preview shows the times and Ctrl+Z undoes it, but it's an easy Enter to miss. | At 9 PM, Ctrl+Alt+L, type `6-8 dinner`. The preview says 6:00 PM – 8:00 AM. Confirmed by running `ChronoNL.parse` in Node. | `nl-log.js:98-106` (falls to `resolve`); `nl-log.js:61` (7–11 → morning, 1–6 → evening) | For a bare range, choose the reading with the shorter duration (6-8 → 6–8 PM); keep the overnight reading for "slept"/sleep activities. Add these phrasings to `v103.test.cjs`. |
| H4 | Drive sync | Settings › Sync shows "Last attempt: Google access was removed or expired. Connect Google Drive again." Nothing else says so: the sync button in the title bar has no badge, and the sidebar footer shows a green "Saved". You'd believe your tracker is backed up to Drive when it isn't. | Seen in the live app, Settings › Sync, Nov 8 7:48 AM. | Sync status line in the sidebar footer; `drive:status` events | Show a warning dot on the title-bar sync button and "Drive: sign in again" in the sidebar footer while the last error is an auth error. Then reconnect Drive. |
| H3 | Sync merge (Beta) | The merge matches activities by code. If one device renames, swaps or removes a code and the other logs new cells with the old code, the merge takes the rename from one side and the new cells from the other. Cells now read as a different activity (swap) or as an unknown code (rename or removal). The validator only **warns** about unknown codes, so the merge passes validation. No conflict is raised. Recoverable from the protected recovery point, but nothing tells you. | Device A swaps codes 4 ↔ 4b and saves. Device B, before syncing, logs a cell as 4. Sync with merge on: B's cell now shows A's new "4" activity. | `merge.rs:141-177`, `:196-200`; `integrity.rs:277` (warning only) | Treat any change to the code ↔ name/group mapping on either side as a conflict (ask, don't merge). Add a merge test with a rename. |

### Medium

| ID | Area | What's wrong | Steps to reproduce | Where | Fix |
|---|---|---|---|---|---|
| M1 | Folder sync (Beta) | Folder sync reuses `DriveHost`, so its conflict dialog is titled "Google Drive sync" with buttons "Use Google Drive version" / "Keep this computer's version". The body text talks about the sync folder. With both Drive sync and folder sync on, the button doesn't say which copy it means. Nothing is lost (the other copy goes to `folder-conflicts`), but it's the dialog that decides which tracker wins. | Turn on folder sync, edit the same cell on two PCs, sync. | `lib.rs:922`, `lib.rs:1147` | Pass a title and button labels into `ask_conflict` (or give folder sync its own host). |
| M2 | Installer | `install.ps1` defaults to `src-tauri\target-release-2.4\release\Chrono.exe`. The README build command writes to `target\release\Chrono.exe`. Today both exes are 1.0.3 builds 15 minutes apart. After the next README build, running the installer without `-Exe` installs the older build and reports success. The backup step also skips the files 1.0.3 added: `folder-sync.json`, `folder-base.json`, `drive-base.json`, `app-activity.dat`. | Build per README, run `install.ps1`. | `install.ps1:14`, `install.ps1:62` | Default to `target\release` (or the newer of the two, and print which). Add the new files to the backup list. |
| M3 | Maintainability | Still growing. `app.js` is 274 KB with lines up to 3,553 characters. `esc()` is now copied in **20** files (14 on Nov 7). Add-ons reach into app.js through 62 `typeof x === 'function'` checks, and `sync-extras.js:78` reassigns the global `flushDriveBeforeClose`. H1 is a direct result: code references are spread across 6 modules with no shared rename hook. | n/a | `tauri/ui/*.js` | One shared `ui/util.js` (`esc`, date keys, slot maths), a single "activity codes changed" event every module listens to, and a one-time Prettier pass on `app.js`. |
| M4 | Tests | The Beta features have parser and maths tests only. Nothing covers: code renames vs. rules and plans (H1); evening bare ranges (H2); merge with activity changes (H3); Drive merge (only folder merge is tested); the "What changed" restore flow; app-sense chip and review; time-blocking drop; the installer. The UI smoke test (67/67) visits no Beta screen. | n/a | `tauri/tests/` | Add the three regression tests named in H1–H3. Turn on every Beta switch in one smoke-test pass. |
| M6 | Layout | The "You were away 7.5 h … Sleep / Unplanned Time / Choose… ×" banner floats over the Range footer and hides its totals and legend, even maximised. Snapped to half the screen it wraps to 4 lines. At the minimum size (720×600) the message wraps one word per line (12 lines), and the banner covers the Nov 15–22 rows, the footer and the Activities overlay. | Leave the PC overnight; open Range at each window size. Screenshots taken at maximised, half screen and minimum. | Away banner (`beta-features.js` idle detection) | Give the message `min-width` and let the buttons wrap below it; dock the banner above the footer instead of over it. |
| M7 | Data / Insights | October and earlier show **no logged time** but a mood of **0** on many days. Insights › Mood says "average +0.0 · 207 days" while Overview and Weekly Review say **+0.7 over 3 check-ins**, and Energy has only 16 days. If those 0 moods are leftovers (from the old Electron data or a migration) and not real check-ins, they drown out every mood insight. **Needs your answer:** did you really log a neutral mood on those days? | Month › October; Insights › Mood and energy. | `mood-insights.js` `features()` (counts every non-null mood) | If they're leftovers: ignore moods on days with no logged cells, or clear them in one protected edit. |
| M5 | Process | Commit `3054119` (all of 1.0.3) is only on this PC; `main` is 1 ahead of `origin`. The installed `Chrono.exe` (Nov 7, 9:45 PM) was built after the uncommitted `app.css` change (9:21 PM), so what you run matches no commit. | `git status` | — | Commit the CSS change and push (or open a PR as with #1 and #3). |

### Low

| ID | Area | What's wrong | Where | Fix |
|---|---|---|---|---|
| L1 | Folder sync | `suggest()` probes every drive letter D: to Z: and is called from `status()`, so on every sync run and every status refresh. A mapped network drive that is offline can stall each probe for seconds, while folder sync holds its lock. | `folder_sync.rs:35-42`, `:75` | Compute once at startup, or only when Settings opens. |
| L2 | App sense (Beta) | Samples are written every 5 minutes. On quit the worker thread still holds an `Arc`, so `Drop` never runs and nothing flushes them. Up to 5 minutes of app history are lost per quit. | `activity_sense.rs:113-127`, `:233-238` | Call `save()` from the quit path. |
| L3 | App sense (Beta) | "Forget app history" races a save in progress: `save()` builds the data, releases the lock, then writes. If `clear()` runs in between, the deleted history is written back to disk and returns on the next start. Narrow window. | `activity_sense.rs:149-161`, `:223-230` | Hold a write lock across build + write, or bump a generation counter that `save()` checks. |
| L4 | App sense (Beta) | Window titles are stored, including private/incognito tab titles and email subjects (encrypted, 21 days, this PC only). | `activity_sense.rs:50-52`, `:179` | Skip titles of private windows; offer "app names only". |
| L5 | Sync merge (Beta) | A preference deleted on the other side is never deleted here (the loop only walks the other side's keys). A preference changed on both sides keeps this PC's value without saying so (documented). | `merge.rs:207-214` | Also walk base keys missing from the remote. |
| L6 | Time-blocking (Beta) | Dropping a calendar event whose time has passed logs it as done (`planned = false`), even if it didn't happen. | `time-blocking.js:138-139` | Plan it (stripes) and let the person confirm, like recurring blocks. |
| L7 | Time-blocking (Beta) | `arm()` runs every 3 s and on every body mutation, even with the feature off. | `time-blocking.js:73-74` | Skip the interval when `on()` is false. |
| L8 | Shutdown | Still open from Nov 7 (L4): a Windows sign-out or restart while Chronus is hidden in the tray has no `ExitRequested` / `WM_QUERYENDSESSION` handler, so the Drive and folder push on close may not run. | `lib.rs:1194` (`on_window_event` only) | Run the same flush on `RunEvent::ExitRequested`. |
| L9 | Security | The new DPAPI "entropy" is a constant inside the exe. Any program running as you can read it and decrypt the sign-ins. It is obfuscation, not protection. The comment overstates it. | `platform.rs:149`, comment at `:13-14` | Fix the comment; DPAPI CurrentUser is the realistic limit for a desktop app. |
| L10 | Build | Still two `reqwest` versions (0.12.28 and 0.13.5). | `src-tauri/Cargo.lock` | Line up on one. |
| L11 | Privacy | The Electron starter file with 365 days of your logged time is scrubbed in `HEAD` but still in history on GitHub (`aa5362d`). Private repo. | `src/data/initial-data.json` history | Optional history rewrite; otherwise accept. |
| L13 | Layout | An empty dark box (a tooltip with no text) appears near the pointer when hovering empty future cells at the minimum window size, and under the title-bar Activities button. It hides the cells under it. | Seen at 720×600 | Cell / button hover tooltips | Don't render the tooltip when its text is empty. |
| L14 | Panels | After shrinking the window to the minimum size, the Activities button shows as pressed but no panel is visible; it takes two clicks to see the overlay. | Seen at 720×600 | Panel overlay state | Treat "open but hidden for lack of room" as closed for the button state. |
| L15 | Layout | Snapped to half the screen, two-character codes (4b, 9b, 9d, 11c) fill their cells and run together ("4b4b4b"). | Seen at half screen | Timeline cell labels | Hide codes below a cell width, as already happens at the minimum size. |
| L12 | Disk | `src-tauri/target` is 8.5 GB (7.7 GB on Nov 7), and there is a second build folder, `target-release-2.4`. `install-backups/` is 181 MB and is now pruned to 5. | — | `cargo clean` now and then; drop one target folder (see M2). |

---

## 3. Nov 7 findings, status

| Nov 7 ID | Status |
|---|---|
| H1 uncommitted 1.0.3 | Committed as `3054119`, not pushed (M5). |
| M1 hidden with no tray | Fixed (`tray_ok`; close quits without a tray). |
| M2 Electron starter data | Fixed in `HEAD`; still in history (L11). |
| M3 maintainability | Worse (M3). CI added (`.github/workflows/ci.yml`). |
| M4 tests | Partly: tests for the load window, activity safety and folder sync added; Beta gaps remain (M4). |
| M5 save-path cost | Improved: no clone of the stored tracker, one validation less. Still whole-tracker per save. |
| L1 UTC mood date | Fixed (no `toISOString` date keys left in the UI). |
| L2 history gaps | Fixed per the 1.0.3 commit notes (not re-checked in code). |
| L3 unknown day fields | Fixed (test in `v103.test.cjs`). |
| L4 shutdown flush | Open (L8). |
| L5 calendar-rule plans | Fixed per the 1.0.3 commit notes (not re-checked in code). |
| L6 token 5xx | Fixed (`gcal.rs`). |
| L7 calendar cache | Fixed (encrypted). |
| L8 DPAPI entropy | Done, but see L9. |
| L9 Things protocol | Informational, unchanged. |
| L10 Ctrl+Q in fields | Fixed. |
| L11 MacroTrack leftovers | Fixed (`remove_stale_displaced`). |
| L12 disk | Backups pruned to 5; target folder still growing (L12). |
| L13 two reqwest, clippy | Clippy clean; reqwest still doubled (L10). |
| L14 polling | Smart fill is event-driven now; time-blocking adds a new poll (L7). |

---

## 4. Test results

| Run | Result |
|---|---|
| `node --check` on all 40 UI scripts | all pass |
| `node --test tauri/tests/*.test.cjs` | **59/59 pass** |
| `node tauri/tests/ui-smoke.mjs` (headless Edge, sample data, temp profile) | **67/67 pass** |
| `cargo test --lib` (`tauri/src-tauri`) | **53 pass**, 1 ignored (needs a real Things cache) |
| `cargo test` `things-cloud` / `things-sync` | **36 / 25 pass** |
| `cargo clippy --all-targets -D warnings` | **clean** |
| `cargo audit` | not installed, not run |
| `e2e.js`, `issue-runtime.mjs` | not run (need a built exe / write into `tests/results`) |

### 4b. Hands-on check of the installed app (computer use)

| Check | Result |
|---|---|
| Every sidebar page opens (Range, Month, Timeline, Upcoming, Overview, Weekly Review, Insights, Settings) | Pass |
| Totals agree: Range header 94.5 h = footer 94.5 h = This week = This month = Overview = Weekly Review | Pass |
| Coverage 62% (sidebar and Weekly Review), mood +0.7 (Overview and Weekly Review) | Pass (Insights differs, see M7) |
| Calendar, Things, Activities panels: same width, grid doesn't jump when switching | Pass |
| Half screen: sidebar folds to icons, Mood column stays visible | Pass (codes crowd, L15) |
| Minimum size 720×600: grid fits, codes hidden | Pass (banner M6, empty tooltip L13, panel button L14) |
| Larger text ×2 | Pass: labels wrap, nothing overlaps |
| Light theme on Range and Overview | Pass: readable; Sleep turns near-black |
| Quick log (Ctrl+Alt+L) opens, Esc closes | Pass |
| Close button hides to tray; reopening restores page, panel and maximised window | Pass |
| Settings › Beta in your app | Merge **on**, Idle detection on, Smart fill on, Project tags on, Plan vs actual on; quick log, time-blocking, folder sync, active apps and limits **off** |
| Settings › Sync | Drive signed out (H4) |

**Features with no test:** activity code rename vs. rules, plans and goals; plain-English
quick log on evening ranges; merge with activity changes; Drive merge; "What changed" and
restore preview; app-sense chip and "From apps…"; time-blocking drag and drop; limits
notifications; hide-to-tray, `--quit` and Ctrl+Q end to end; `install.ps1`.

---

## 5. Not tested

- From Part 3 (hands-on), skipped because they change your setup or entries, or need the other
  monitor: dragging pages between sidebar sections, hiding a page, the goals tile right-click
  menu, the focus timer, Quick Find, the note editor, reminders, the range picker, the Settings
  unsaved-changes warning, the + buttons in the panels, keyboard Tab order, the tray icon menu
  (on the other monitor's taskbar), and Windows display scaling (a system setting).
- The away banner's buttons were left alone (they would log 7.5 h).
- `cargo audit` (not installed).
- `e2e.js` and `issue-runtime.mjs` (need a built exe or write test profiles into `tests/results`).
- Google Drive, Calendar and Things against the real services (rule 3).

## 6. Changes made while testing

- Running `cargo test` in `tauri/crates/things-cloud` and `tauri/crates/things-sync` created
  `Cargo.lock` and `target/` in each crate. I deleted those four items straight after;
  `git status` is back to showing only your own `app.css` change.
- No other file was touched apart from this report.
- In the live app (preferences only, no entries changed):
  - Text size: View › Larger Text twice, then Smaller Text twice. Settings › General shows 100% again.
  - Theme: Dark → Light → Dark.
  - Window: snapped left, shrunk to the minimum, then maximised again.
  - Panels: opened Calendar and Things, then back to Activities. Opening Things refreshed it on
    its own ("Synced just now"); that is the panel's normal behaviour, not a manual sync.
  - Closed the window to the tray and reopened it.
  - A one-cell selection on the Range page was cleared by Esc; no cell was changed.
  - Each preference change caused a normal save ("Saved 7:57 AM").
- Granted computer use click-only access to the Windows shell, only to click back into Chronus.
