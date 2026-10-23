# Chrono — project handoff

_Update 2026-10-22 (UI polish, built to `tauri\src-tauri\target-2.1\release\Chrono.exe`, not yet installed over `target\release`): timeline cells now auto-fit the window width (`fitCells` in `ui/app.js`, `--slot-w` in CSS; the toolbar zoom/Fit controls are gone, Settings "Row height" caps row height). Range opens on today and loads forward as you scroll (presets Next 2/3/6 months, Last 2/6 months, Custom; pref `rangePreset`, default `next-2m`; it can add empty future days up to a year ahead via `ensureDaysThrough`). Notes: the editor offers Whole block / This note / Just this half-hour, or One note for all / Separate per block, lists existing notes, never clears untouched mixed notes, and noted cells show a hover card. Removed the grey border under the window lights (`shell.css`). New styles live in `ui/styles/polish.css`. Pre-change UI copy: `backup-2026-10-22-pre-polish\ui`. e2e: integration 40/40 (Range checks rewritten inside `tests/e2e.js`), mouse passed._

_Update 2026-10-20 (Tauri 2.0.0 in `tauri\`, run from `tauri\src-tauri\target\release\Chrono.exe` via the taskbar pin): added the Google Calendar side panel from the Things 3 client (`ui/calendar-panel.js`, `ui/styles/calendar.css`, `src-tauri/src/gcal.rs`; read-only `calendar.readonly`, its own DPAPI-encrypted `calendar-account.dat` and `calendar-cache.json` in the data folder, never touches the tracker; toggle with the title-bar calendar button or Ctrl+Alt+C). Matched sidebar sizes, colours and window lights to Things 3 (end of `ui/styles/things3.css`), fixed pinned Upcoming events so they always list first in the sidebar (`events.js`), and replaced the logo (source and renderer in `build\icon-2026-10-20\`). Pre-change copies of `ui`, `src-tauri` sources and the old exe are in `backup-2026-10-20-pre-calendar\`. Launch Chrono from a normal shell, not a sandboxed one, or its data writes can be redirected._

_Update 2026-10-17: `src` and the installed app are now **1.4.6**. `build/Chrono-1.4.6.asar` passed 26 unit/sync tests and 37 isolated desktop checks. Timeline initially paints 30 days, Range initially paints 20 days, and older days load on demand. The sidebar avoids rebuilding the full history on save-state changes. An isolated 365-day benchmark is in `build/perf-runner.js`, with results in `build/perf-1.4.5.json` and `build/perf-1.4.6.json`. The older details below describe the 1.3.0 baseline; verify them against current source before using them as build instructions._

_Installation verification: Chrono was closed through its normal window close and relaunched successfully. The full pre-install profile and previous app archive are in `build/install-backup-20261017-164553/` (1,264 profile files). The installed archive's SHA-256 matches the tested 1.4.6 build. The live tracker and backup have identical file and `contentHash` hashes, and both validate._

_Original handoff from 2026-10-16; the installed version at that time was **1.3.0**._

Chrono is a private desktop time tracker built with Electron. It logs your day in half-hour cells on a yearly grid and adds Month, Range, Overview (dashboard) and Insights views, activity goals, notes, moods, recovery points and, as of 1.3.0, Google Drive sync. It runs on Windows. The owner, Austin, uses it every day, so the live tracker is real personal data.

## Start here (for the next session)
This project folder (`C:\Users\Win 11\Downloads\projects\chrono-app\`) is the home for Chrono from now on:
- `src\` holds the app source.
- `build\` holds the packer, icon renderer, test harnesses, screenshots and an Electron 43.3.0 runtime.

The old `projects\chrono\` folder is history only.

1. Run the tests (see **Verify**) before changing anything.
2. Read **Owner preferences** and **Open items**.

## Where things are
| What | Path |
| --- | --- |
| Current source (1.4.6) | `chrono-app\src\` |
| Build and test kit | `chrono-app\build\` (`runtime\`, `build-asar.js`, `render-icons.js`, `integration-runner.js`, capture scripts, `screenshots\`). `build\source` is a junction to `..\src`. |
| Built archive | `build\Chrono-1.4.6.asar` (SHA-256 `bfe685b21419b1fdecc77d325a715b0f66a30a23f96d42a858055914095ee43b`; installed) |
| Installed app | `%LOCALAPPDATA%\Programs\Chrono\` (`Chrono.exe`, `Chrono.ico`, `resources\app.asar`) |
| Live data | `%APPDATA%\Chrono\time-tracker.json` (about 1 MB; 365 days, 1,698 logged half-hours as of 1.3.0 install) |
| Recovery points | `%APPDATA%\Chrono\backups\` (about 1,280 revision files plus `.manifest.json`) |
| Drive sync state | `%APPDATA%\Chrono\drive-sync.json` (created on first use) and `drive-conflicts\` |
| Startup log | `%APPDATA%\Chrono\startup.log` (reset on every launch) |
| Pre-1.3.0 backup | `...\projects\chrono\backup-2026-10-15-pre-1.3.0\` (1.2.0 asar, original `Chrono.exe`, all three shortcuts, full profile copy) |
| Older history | `...\projects\chrono\`: `Chrono` (0.8–0.9), `source-v0.12.0`, `Chrono-1.0.3-src`, `Chrono-1.1.0`, `Chrono-1.2.0\app.asar`, `audit-2026-10-15` (the 1.2.1 audit handoff), `Chrono-1.3.0-src` / `-build` (the original 1.3.0 working copies) |

Install-folder backups in `%LOCALAPPDATA%\Programs\Chrono\resources\`:
- `app.asar.20261015-pre-1.3.0.bak` is 1.2.0.
- `app.asar.20261015-1.3.0-first.bak` is 1.3.0 before the taskbar-icon fix.
- There are many older `.bak`, `.zip` and `app-*` leftovers.

## Architecture
Plain Electron with no npm dependencies, no bundler and no framework. Scripts load in order from `index.html`.

- **`main.js`** is the main process. It sets up the window (frameless on Windows, with page-drawn macOS-style traffic lights), a single-instance lock, IPC, and a save-before-close handshake (`app:prepare-close` → `app:close-ready`).
  - It refuses invalid saves and asks before unusually large edits. A store **generation** counter stops stale saves after a Drive pull.
  - It sets `setAppDetails` so taskbar pins use `Chrono.ico` next to the exe.
- **`data-integrity.js`** handles validation (`validatePayload`), `summarize`, `contentHash` (ignores `updatedAt` and `_chrono`), atomic verified writes, and the repository: load, save, recovery snapshots, retention pruning and restore. Every save stamps `_chrono` with the revision, app version and reason.
- **`drive-sync.js`** (new in 1.3.0) syncs with Google Drive. See **Drive sync**.
- **`preload.js`** exposes `window.desktop` (store, recovery, clipboard, window controls, and `drive.*`).
- **Renderer files:**
  - `core.js`: model, normalization and defaults. The default accent is `#0a84ff`, and the old `#10a37f` is migrated to it.
  - `storage.js`: wraps `desktop`, tracks the store generation and adds it to every save.
  - `app.js`: about 165 KB of views, editing, settings and the Drive UI.
  - `shell.js` (sidebar and title bar), `analysis.js`, `editor-state.js`, `layout.js`, `note-editor.js`, `theme-boot.js` (applies the theme before first paint).
- **Data model** (schema 7): `{ schemaVersion, year, categories[{code,name,group,color,active}], days[{date, slots[48], secondarySlots[48], notes[48], planned[48], mood…}], goals, preferences, updatedAt, _chrono }`. `X` is the reserved "not tracked" code.

## Design system (owner-approved: match MacroTrack)
`styles/` loads in this order: `chrono.css` → `shell.css` → `design.css` → **`macrotrack.css`**. The last one re-points every token at MacroTrack's look:

- **Font:** `'SF Pro Text', 'Inter', 'Segoe UI Variable Text', 'Segoe UI', system-ui`, one face for titles and text. Inter is bundled.
- **Size:** 13 px base.
- **Dark:** window `#1e1e1e`, sidebar `#282828`, boxes `#2a2a2c` / `#323234`, text `rgba(255,255,255,.9)`, muted `rgba(235,235,245,.6)`, hairlines `rgba(255,255,255,.1)`.
- **Light:** window `#f5f5f7`, sidebar `#e8e8ea`, boxes `#fff`, text `#1d1d1f`.
- **Accent:** system blue `#0a84ff`. Presets use Apple system colors (blue, indigo, pink, red, orange, yellow, green, graphite).
- **Metrics:** 10 px box corners, 6 px controls, 28 px sidebar rows with accent-colored icons, 26/700 page titles, 13/600 card titles.
- **Logo:** `assets/chrono-mark.svg`, a `#17181e` rounded tile with a four-part ring in MacroTrack's palette (`#4c9bff`, `#ff5d73`, `#ffb547`, `#3ecf8e`) and white clock hands. `chrono-mark-glyph.svg` is the same file. `chrono-mark.png` and `chrono.ico` (16–256 px) are rendered by `build\render-icons.js`. Run it through the runtime with `CHRONO_RUNNER` set to that script.
- The installed `Chrono.exe` has `chrono.ico` embedded with rcedit (`%LOCALAPPDATA%\electron-builder\Cache\winCodeSign\winCodeSign-2.6.0\rcedit-x64.exe`). Replacing the exe would bring back the old icon.

## Drive sync (1.3.0)
- **Where the data goes:** scope `drive.appdata`. There is one hidden file, `chrono-tracker.json`, in the account's app folder.
- **Sign-in:** OAuth loopback (`127.0.0.1`, random port) with PKCE. The refresh token and client secret are encrypted with `safeStorage`.
- **Change detection:** compares `contentHash` against `lastSyncedHash`.
  - Only this computer changed → upload. Only Drive changed → download, with a protected recovery point taken first.
  - Both changed → a native dialog asks which copy to keep. The other copy is kept as a recovery point, or in `drive-conflicts\`. "Decide later" pauses auto-sync until the person resolves it.
- **When it runs:** the renderer triggers it 20 s after edits settle, every 5 min, on focus, and push-only on close (8 s cap). It only runs when nothing is mid-edit.
- **Credentials:** the owner's own Google Cloud **Desktop app** OAuth client, pasted into Settings > Sync, or bundled as `google-oauth.json` next to `main.js`.

## Verify
From `src`:
```
node --test tests/regressions.test.js tests/drive-sync.test.js
```
Expect **26/26** unit and sync tests against a fake Drive. (`node --test tests/` fails on Node 24; list the files.)

Desktop integration (Electron 43.3.0, isolated profile). From `build`, in PowerShell:
```
$env:CHRONO_RUNNER="$PWD\integration-runner.js"; $env:CHRONO_AUDIT_SOURCE="$PWD\Chrono-1.4.6.asar"; Start-Process .\runtime\Chrono.exe -Wait
```
Then read `integration-results.json`; expect **37/37**. Leave out `CHRONO_AUDIT_SOURCE` to test `source\` (a junction to `..\src`). The test profile folders contain synthetic data and can be removed when deletion is permitted.

Screenshots: `node capture.js` (views in both themes) and `node capture-sync.js` (each Sync state) write to `screenshots\`.

**Runtime gotcha:** the test runtime needs `runtime\locales\*.pak`. Without them, any `<input type=number>` crashes the renderer (exit `0xC0000005`), and that looks like an app bug. They are copied from the installed app. The runtime's files are hardlinks: they take no extra disk space and are safe to keep, but if you move `build\runtime` to another drive, re-copy it from `%LOCALAPPDATA%\Programs\Chrono` (without `resources\`) and add `resources\app\bootstrap.js` and `package.json` back.

## Build and install
1. Bump `src\package.json` `version`. Then, from `build`, run `node build-asar.js`. It packs `..\src` into `Chrono-<version>.asar`, leaving out tests and logs.
2. **Ask the owner before installing.** Then:
   - Close Chrono with a normal window close (`CloseMainWindow()`), which runs its save handshake. Never kill it.
   - Back up `resources\app.asar` and `%APPDATA%\Chrono` (at least `time-tracker.json` and `backups\`).
   - Copy the new archive to `app.asar.new`, check its hash, then move it over `app.asar`.
   - Relaunch, check `startup.log`, and confirm that `contentHash` of the live tracker matches the backup.
3. Electron loads `resources\app.asar`. The stale `resources\app` folder (0.14.0) is not what runs; the live tracker's `_chrono.applicationVersion` confirms this. Don't delete it without a fresh check.

## Owner preferences
- Austin wants Chrono to look and feel like **MacroTrack**. That replaces the earlier "don't change the graphic design" rule.
- Back up before any install, close through the save handshake, and verify the real profile afterwards.
- Treat `%APPDATA%\Chrono` as precious. Never point tests at it; use `CHRONO_TEST_USER_DATA`.

## Open items
1. **Drive sync is not set up yet.** It needs the owner's Google OAuth client, and a real sign-in and Drive round-trip have not been tested.
   - **Worth considering:** MacroTrack syncs through the Google Drive for desktop folder (`G:\My Drive\MacroTrack\`) with no Google Cloud setup. A folder mode for Chrono (`G:\My Drive\Chrono\`) using the same `contentHash` / conflict logic would remove the OAuth step. The owner already has Drive for desktop at `G:\My Drive`.
2. The taskbar pin is still named "Chrono offline time tracker" (an old pin); its icon now points to `Chrono.ico`. If it ever reverts, clear Explorer's icon cache.
3. Install-folder clutter (`resources\app`, `app-off`, old zips and `.bak` files). Clean up only with the owner's OK.
4. `app.js` is one very large file with long minified-style lines. Use exact-match edits, and note the CRLF line endings in `main.js`.
