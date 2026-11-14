# Chronus 1.0.2 — full audit (2026-11-06)

Audit only: no code was changed. Scope and rules from `audits/chronus-full-audit-prompt.md`.
Code reviewed: every file in the prompt's list (Rust in `tauri/src-tauri/src`, `tauri.conf.json`,
`capabilities/main.json`, `Cargo.toml`, the UI `.js` files, `index.html`, CSS where a finding needed
it, `install.ps1`). The two Things crates were checked through their tests and how `things.rs` uses them.

**Important limit on Part 3:** access to the Chronus window was declined when I asked for it, so I did
not drive the installed app. Instead I ran the bundled UI (`tauri/ui`) in the built-in browser with its
sample data, served from a throwaway local server, at 1456×819, 980×680 (the app's minimum window
size), 140 % text size, and light and dark themes. Everything that needs the real window (tray, title
bar, real data, accounts, restart) is listed under **Not tested**.

## 1. Summary

| Severity | Count |
|---|---|
| Critical | 2 |
| High | 5 |
| Medium | 6 |
| Low | 12 |
| **Total** | **25** |

The 5 worst:

1. **C1** Renaming an activity code only renames days from Nov 4 on; older history keeps the old code, and if that code was ever a secondary activity, every save after that is refused.
2. **C2** Removing an activity checks and clears only days from Nov 4 on; older uses survive and can make every save fail the same way.
3. **H1** Since 1.0.2 every page only sees days from 2026-11-04 on: Month, Range, Insights, Notes, Quick Find, Sleep Wrapped, streaks, and this week's goals and Weekly Review (Nov 2–3 are missing) all undercount.
4. **H2/H3** CSV export leaves out everything before Nov 4, and CSV import silently skips rows dated before Nov 4.
5. **H5** `install-backups/` (copies of the live tracker and sign-in files) is not git-ignored, so a `git add -A` would commit personal data.

Things that looked sound: atomic, verified tracker writes with a checkpoint before each change
(`integrity.rs:652`, `repository.rs:256`); the storage generation check is done again under the write
lock (`lib.rs:223`); Drive sync keeps the losing side in every conflict path (`drive.rs:655`,
`drive.rs:570`); tokens are DPAPI-encrypted, never logged; the CSP is strict (`script-src 'self'`) and
every `innerHTML` that carries user text goes through `esc()` or `ChronoAutocomplete.mark()`; Tauri
permissions are minimal (`capabilities/main.json`).

## 2. Issues

| ID | Sev. | Area | What's wrong | Steps to reproduce | Where | Suggested fix |
|---|---|---|---|---|---|---|
| C1 | Critical | Data safety | Renaming an activity code rewrites only the days the page holds (Nov 4 on). On save, the stored days before Nov 4 are put back unchanged, still using the old code. A primary use of the old code becomes an "unknown activity" (warning only, history no longer counted); a **secondary** use of the old code is a validation **error**, so the whole tracker is refused and no later edit can be saved. A code swap (4 ↔ 4b) silently assigns the old history to the other activity. | Have a day before Nov 4 with code `4b` as secondary. Settings › Activities, rename `4b` → `4c`, Save. The save fails with "secondary slot … uses invalid activity code" and every later edit fails too. | `ui/app.js:2315-2320` (rename map applied to `state.days` only); `src-tauri/src/lib.rs:158-163` + `integrity.rs:34-43` (old days restored as stored); `integrity.rs:281-283` (unknown secondary = error) | Apply code renames on the Rust side to the stored days before `LOAD_FROM` in the same save (send the rename map in the save metadata). |
| C2 | Critical | Data safety | "Remove activity" decides "It isn't used anywhere yet" and clears cells using only the loaded days. Older days keep the removed code; the same secondary-code error as C1 then blocks every save, and the confirm text is wrong. | Remove an activity last used before Nov 4: dialog says it isn't used; Save. | `ui/app.js:2336-2339` | Ask the backend whether the code is used in stored history, and clear it there in the same save. |
| H1 | High | Correctness | The 1.0.2 load window (fixed date `2026-11-04`) hides all earlier days from the page. Month for October and earlier is empty; Range "Last 2/6 months", Insights "All time", the year heatmap, Sleep panel, streaks, Sleep Wrapped, Notes page and Quick Find miss all history; this week runs Mon Nov 2 – Sun Nov 8 but the page starts on Wed Nov 4, so the sidebar "This week" tile, goals and Weekly Review leave out Nov 2–3. Seen in the preview: "This week Nov 2 – Nov 8" beside a grid that starts on Wed 4. | Open Month › October, or Weekly Review for this week. | `ui/core.js:113-114`; `src-tauri/src/integrity.rs:16`; `lib.rs:106`, `lib.rs:116`, `lib.rs:286` | Load a rolling window that always covers the current week and the periods the pages ask for (or serve per-page history on demand from the backend). |
| H2 | High | Correctness | CSV export only writes the days the page holds, so an export no longer contains anything before Nov 4, with no warning. | Settings › Spreadsheet and phone › Export CSV. | `ui/extras.js:48-51` | Build the CSV in Rust from the stored tracker, or fetch the full history first. |
| H3 | High | Correctness | CSV import skips every row dated before Nov 4 (no loaded day for it) and reports them only as rows that "can't be used". | Import a CSV with October rows. | `ui/extras.js:86` (`!dayByDate(date)`) | Import through the backend into the stored tracker, or say plainly that dates before Nov 4 can't be imported. |
| H4 | High | Settings | Group colors are not used for goal bars: `groupGoalRows` colours each goal by the group's first activity, so Overview and Weekly Review "Goals" ignore Settings › Activities › Group colors (charts and the sidebar tile do use them). | Set a group colour, open Overview › Goals. | `ui/app.js:1577` | Use `groupColor(row.group)`. |
| H5 | High | Security | `install-backups/` holds copies of `time-tracker.json`, `calendar-account.dat`, `things-account.dat` and old exes, and isn't in `.gitignore` (it shows as untracked). | `git status` | `.gitignore`; `tauri/install.ps1:22` | Add `install-backups/` to `.gitignore`, or write backups outside the repo. |
| M1 | Medium | Layout | At the minimum window size (980×680) with any side panel open, the Timeline gets 440 px: the Mood column is cut to "Mo" and the grid scrolls sideways (scroller 440/454 px). The narrow-window give-way rule doesn't apply at this size. | Preview at 980×680, open Calendar. | Screenshot (980×680, Calendar open, 100 % text); `ui/app.js` panel width logic | Let the side panel give way (or overlay) before the 7 px cell floor is reached. |
| M2 | Medium | Layout | At 140 % text and 980 px, Timeline hour labels overlap ("12 AM" over "4", "Noon" over "2") and the weekday/date labels are taller than their rows. | Preview at 980×680, Text size 140 %. | Zoomed screenshot (980×680, 140 %) | Drop every other axis label when the column is too narrow; cap the row label size. |
| M3 | Medium | Layout | Insights › The year at 980 px overflows its panel (655 px box, 852 px grid) and opens scrolled to the oldest week, so the latest ~3 months (incl. today) are off-screen. | Preview at 980×680, Insights. | Screenshot (980×680); `ui/app.js:1803`, `ui/shell.js:577` | Scroll the heatmap to its right end on render, or shrink cells to fit. |
| M4 | Medium | Window | The window's minimum width is 980 px, wider than half of a 1456 px display, so "snap left" can't give a true half-screen window. (From code; not checked on the real window.) | Win+Left on a 1456 px wide screen. | `src-tauri/src/lib.rs:867` | Lower the minimum to ~720 px and test the narrow layouts. |
| M5 | Medium | Sync | Google Calendar: a 401 from the API is reported as "noAccount" (connect again) without clearing the cached access token or retrying once, so a revoked/rotated token shows a false "connect again" until the cache expires. | Revoke the token mid-session. | `src-tauri/src/gcal.rs:917`, `gcal.rs:675-680` | On 401, drop the cached access token and retry once with a refresh. |
| M6 | Medium | Leftovers | `LOAD_FROM` is hard-coded twice (UI and Rust) and must always match; being a fixed date, the "fast start" window grows every day and never trims again. | — | `ui/core.js:113`, `src-tauri/src/integrity.rs:16` | One value from the backend (`store_load_state` can return it), computed relative to today. |
| L1 | Low | Settings | Group colours are keyed by group name; renaming a group in the same Save stores its colour under the old name, and stale keys are never removed. | Rename a group and change its colour, Save. | `ui/app.js:2311`; `ui/core.js:49` | Re-key colours on group rename; drop keys with no group. |
| L2 | Low | Settings | The default colour shown in Settings is the raw hex (`hexColor`) while charts use the theme-adjusted `uiColor`, so in dark mode the Settings swatch may not match the charts. | Dark theme, Settings › Group colors vs Overview. | `ui/app.js:1604-1605` | Show `groupColor(group)` in Settings. |
| L3 | Low | Leftovers | `Analysis` builds group colours from the first member (inactive included); every caller overrides it with `groupColor`, so it's a second helper that disagrees. | — | `ui/analysis.js:75` | Remove the colour from `Analysis` or pass `groupColor` in. |
| L4 | Low | Dates | `selectedYear` is set once at load and not updated by the midnight rollover, so on Jan 1 with the app open Month still shows last year. | Leave the app open over New Year. | `ui/app.js:305`, `ui/app.js:288-300` | Update `selectedYear` (and month) in `checkDayRollover` when the user hasn't picked one. |
| L5 | Low | Data safety | The Things sign-in file is written to a fixed `.dat.tmp` with `fs::write` (no fsync) before rename; a power cut can leave the sign-in unreadable (reconnect needed). | — | `src-tauri/src/things.rs:214-219` | Use `integrity::write_durable` with a unique temp name, as `gcal.rs` does. |
| L6 | Low | Data safety | Weekly Review PNG and CSV/HTML exports overwrite the chosen file in place (`fs::write`); a crash mid-write truncates an existing file. | — | `src-tauri/src/lib.rs:652`, `lib.rs:1144` | Write to a temp file and rename. |
| L7 | Low | Sync | Offline Drive errors show the raw reqwest text ("error sending request for url …") in Settings › Sync. | Sync with no network. | `src-tauri/src/drive.rs:52-58` | Map connect errors to "Can't reach Google Drive. Chronus will try again." |
| L8 | Low | Installer | The backup step omits `drive-sync.json` (Drive sign-in) and fails with an error on a first install where no tracker exists yet. | Run `install.ps1` on a clean profile. | `tauri/install.ps1:54-56` | Add `drive-sync.json`; skip the hash check when there's no tracker. |
| L9 | Low | Naming | User-visible "Chrono": large-edit dialog "Chrono will create a protected recovery point", the old-version warning titled "Chrono", export names `chrono-recovery-*.json` and `chrono-*.csv`. | Make a large edit; export. | `src-tauri/src/lib.rs:199`, `lib.rs:923`, `lib.rs:332`; `ui/extras.js:70` | Say "Chronus" in text and file names. |
| L10 | Low | Window | There is no close-to-tray: the title-bar close runs the save handshake and quits; only "Quit Chronus" exists in the tray. If close-to-tray is expected, it's missing. | Click the close button. | `src-tauri/src/lib.rs:1019-1032`, `src-tauri/src/tray.rs:57-62` | Decide; if wanted, hide on close and quit only from the tray. |
| L11 | Low | Keyboard | Timeline cells remove the focus outline; at the 7 px cell size a keyboard-focused cell shows only the small fill-handle dot. | Tab into the grid at 980 px. | `ui/styles/app.css:1166` | Give the focused cell a visible ring, at least at small sizes. |
| L12 | Low | Performance | Two 3-second timers repaint recurring blocks and away bands on the Timeline even when nothing changed. | Idle on Timeline. | `ui/beta-features.js:178`, `ui/recurring.js:77` | Repaint on data/date change only (the MutationObserver already covers renders). |

Known items from the earlier UI audit, seen again: the Calendar panel's round + button covers the
agenda's right-hand times (A5, visible in the 980×680 screenshot). A6 not re-checked.

## 3. Test results

| Run | Result |
|---|---|
| `node --test tauri/tests/*.test.cjs` | **51/51 pass** (7 files) |
| `node --check` on all 33 UI `.js` files | **all pass** |
| `node tauri/tests/ui-smoke.mjs` (sample data, temp browser profile) | **67/67 pass** |
| `cargo check` (`tauri/src-tauri`) | **pass, 0 warnings** |
| `cargo test` (`tauri/src-tauri`) | **43 pass, 1 ignored** (`reads_a_real_cache`, needs a real Things cache) |
| `cargo test` `things-cloud` / `things-sync` | **36 pass / 25 pass** |
| `tauri/tests/e2e.js` | **not run**: uses an isolated profile (safe for the live data) but needs a release exe and writes profiles into `tauri/tests/results/`, which would be a second write in the repo. |

Main features with no test at all:

- Renaming or removing an activity when history exists before the load window (C1, C2).
- CSV export/import across the load window (H2, H3); CSV import in general.
- Drive sync end to end (only state-file and helper tests exist); Calendar token expiry/401.
- Group colors (save, reset, where they are used).
- Goal progress, Weekly Review numbers, Insights and Overview totals against each other.
- Tray menu, close-before-save handshake, single-instance, startup recovery prompt.
- `install.ps1`.
- Reminders, focus timer, quick-log hotkey end to end (only the registration logic is tested).

## 4. Not tested

- **All of Part 3 on the installed app**: the request for access to the Chronus window was declined,
  and I didn't retry. Not checked as a result: title bar buttons, tray icon and menu, minimise/restore,
  close and reopen (do panels, widths and page come back), Windows display scaling, real half-screen
  snap, the Ctrl+Alt+L hotkey, real data in any page, signed-in Things/Calendar/MacroTrack panels.
- In the browser preview (sample data) I did **not** get to: dragging sidebar pages between sections,
  hiding/showing a page, the goals tile right-click menu, the note editor, context menus, tooltips,
  reminders, Sleep Wrapped, and the Upcoming page's hidden events with data.
- "Resizing one panel resizes all": my drag in the emulated viewport didn't move the handle, so this
  is unverified (the code shares `panels['chrono.calendar.width']`).
- Light theme: the overflow scan found nothing at 1456×819 / 140 %, but I didn't compare colours by eye.
- Two devices syncing, offline Drive, expired tokens, DST and midnight rollover: code review only.

What *was* checked in the preview: every page and Settings tab scanned for elements past the window
edge and clipped text at 1456×819 and 980×680, at 100 % and 140 % text, dark and light; the four side
panels open at the same width (340 px) and the grid stays 888 px wide when switching between them;
Quick Find and Quick Log close with Esc; Settings › Activities warns about unsaved changes when you
leave (Save / Don't Save / Cancel); a visible `:focus-visible` ring exists for controls.

## 5. Changes made while testing

| Change | How it was put back |
|---|---|
| Preview only (browser pane, sample data, not `%APPDATA%`): text size 120 % then 140 %, theme light. | Set back to 100 % and System. |
| Preview: typed " X" after "Sleep" in Settings › Activities. | Chose **Don't Save**; the name is "Sleep" again. |
| Preview: opened and closed the Calendar, Things, MacroTrack and Activities panels; focus timer button. | Closed again. |
| `cargo test` on the two Things crates created `tauri/crates/things-cloud/{Cargo.lock,target}` and `tauri/crates/things-sync/{Cargo.lock,target}` (created at 18:02–18:05, not there before). | Deleted all four; `git status` matches the start. |
| `cargo check` / `cargo test` in `tauri/src-tauri` updated the existing build cache in `src-tauri/target` (git-ignored). | Left as is (build cache only). |
| A small static server (script in my scratchpad) served `tauri/ui` on 127.0.0.1:5177. | Stopped. |

Nothing in `%APPDATA%\Chrono` or `%LOCALAPPDATA%` was opened or changed; no sign-in, sync, install,
commit or branch.
