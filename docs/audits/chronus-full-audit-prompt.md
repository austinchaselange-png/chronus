# Prompt: full audit of Chronus

Paste everything below the line into a new Claude Code session opened in
`C:\Users\Win 11\Downloads\projects\chronus`.

---

Do a full audit of Chronus and report every issue you can find. **This is an audit, not a
fix pass**: don't change any code. The only file you write is the report.

## What Chronus is

- A Windows desktop time tracker. Tauri 2 with a Rust backend (`tauri/src-tauri/src`) and a
  plain-JavaScript UI (`tauri/ui`). The UI is baked into the exe when it's built.
- It logs the day in half-hour cells on a yearly grid. It has these side panels: Things
  (to-dos), Google Calendar, MacroTrack (food), and Activities. It also syncs to Google Drive,
  keeps backups, and has a focus timer, quick log, reminders, recurring entries, notes,
  Weekly Review, Insights and Sleep Wrapped.
- The installed copy is `%LOCALAPPDATA%\Chronus\Chrono.exe`. The exe and folders
  still use the old name "Chrono"; the product is called Chronus.
- The live data is `%APPDATA%\Chrono\time-tracker.json`. It is the owner's **real personal data**.

## Hard rules

1. Never edit, move, copy or delete anything in `%APPDATA%\Chrono` or `%LOCALAPPDATA%`.
   Don't uninstall the app or reinstall it.
2. In the running app, look but don't change real entries. If a check needs a change
   (dragging a cell, adding a to-do, changing a setting), undo it straight away and say in
   the report what you changed and how you put it back. If you can't put something back,
   skip that check and list it as untested.
3. Don't sign in or out of Google, Things or Drive. Don't send anything and don't start a sync
   by hand.
4. Don't commit, push or make a branch.
5. `tauri/AGENTS.md` is an older read-only audit brief with a narrower scope. Follow its
   safety rules, but this prompt sets the scope.

## Part 1: code review (read the code)

Go through every file in this list. For each problem, name the `file:line`.

- Rust: `tauri/src-tauri/src/*.rs` (lib, repository, integrity, jsjson, platform, drive, gcal,
  things, macrotrack, tray), `tauri/crates/things-cloud`, `tauri/crates/things-sync`,
  `tauri.conf.json`, `capabilities/*.json`, `Cargo.toml`.
- UI: every `.js` file in `tauri/ui`, plus `index.html` and every sheet in `tauri/ui/styles`
  (13 files, in the order `index.html` loads them).
- Installer: `tauri/install.ps1`.

Look for:

- **Data safety**
  - Any path that can lose, duplicate or corrupt entries. Check saving, the storage
    generation counter, backups and restore, starter data, migrations, and the integrity checks.
  - What happens if the app crashes or loses power in the middle of a write?
  - Can two windows or two devices overwrite each other?
- **Sync and integrations**
  - Conflicts in Drive sync.
  - Expired or revoked tokens for Google, Things and MacroTrack.
  - What happens while offline, and when an API sends back an error or a slow reply.
- **Dates and time**
  - Daylight saving changes, the first and last day of the year, leap years and time zones.
  - Midnight rollover while the app is open.
  - Week start, half-hour rounding, and the "away fill".
- **Correctness**
  - Totals that disagree between pages (Timeline header, footer, Month, Range, sidebar,
    Insights, Overview, Weekly Review).
  - Goals and recurring rules that are calculated wrong.
  - Hidden events or activities that still show up, or that get counted.
- **Settings**
  - Settings that don't save, don't load, or don't take effect until a restart.
  - Defaults that don't match what the UI shows.
  - The new Group colors setting: does it save, reset, and get used everywhere a group colour is shown?
- **Security**
  - Tauri permissions that are wider than needed.
  - `innerHTML` built from user text (to-do titles, notes, activity names, calendar events).
  - Tokens stored in plain text or written to the logs.
- **Performance**
  - Full re-renders on every keystroke or on resize.
  - Timers or event listeners that pile up and are never removed.
  - A big tracker file (several years of data) making the app slow to start.
- **Leftovers**
  - Dead code, duplicate helpers that disagree, and TODOs that point to a real bug.
  - Leftover "Chrono" vs "Chronus" naming that the user can see.

## Part 2: tests

Run all the existing tests and report the results:

```
node --test tauri/tests/*.test.cjs
```

Also run `node --check` on every UI `.js` file. Don't run `tauri/tests/e2e.js` or
`tauri/tests/ui-smoke.mjs` if they would touch the live data folder. Read them first, and
only run them if they use a separate test profile.

Run `cargo check --manifest-path tauri/src-tauri/Cargo.toml`. If it hangs on a file lock,
end any stray cargo/rustc processes first. Don't run a release build or install.

List the main features that have no test at all.

## Part 3: hands-on Windows test (computer use)

Use computer use on the installed app, which is already running or in the Start menu.
Take a screenshot of each thing you check. Test it at four window sizes:

- maximised
- half-screen, snapped left
- the smallest size the window allows
- once with Windows display scaling or the app's text size turned up

Also try both the light and dark themes.

Check every one of these:

- **Sidebar**
  - Every page opens.
  - Drag a page into each section and back, including the empty Track section. Put the
    order back afterwards.
  - Hide a page in Settings, then show it again.
  - The goals tile and the right-click menu work.
- **Timeline / Month / Range**
  - At every window size, look for cells that overlap or get cut off and columns that get
    hidden (Mood, totals).
  - Scrolling, zooming and the range picker work.
  - Header totals match the footer.
- **Side panels** (Things, Calendar, MacroTrack, Activities)
  - Each one opens at the same width, and the grid doesn't jump when you switch between them.
  - Resizing one panel resizes them all.
  - Nothing is covered: + buttons, headers, the calendar chooser.
  - They close cleanly.
- **Settings**
  - Every tab, every control.
  - Text and controls that are clipped or overlapping, or that don't line up.
  - Scrolling.
  - The Save and dirty state: does it warn you about unsaved changes?
- **Pop-ups and overlays**
  - The focus timer, quick log and its hotkey, quick find, the note editor, reminders,
    context menus and tooltips.
  - Each one should stay on screen at every window size and close with Esc.
- **Insights, Overview, Weekly Review, Upcoming, Sleep Wrapped**
  - Labels that are cut off, charts that overflow, and colours that don't match the
    group colours.
- **Keyboard**
  - Tab order, a visible focus ring, and that the shortcuts work.
- **Window**
  - The title bar buttons, the tray icon and its menu, minimise and restore, and closing to the tray.
  - Close the app and open it again: the panels, widths and page you left on should come back.

## Report

Write `docs/audits/chronus-full-audit-<today's date>.md` with these sections:

1. **Summary**: how many issues of each severity, and the 5 worst in one line each.
2. **Issues table**: ID, severity (Critical = can lose data or break the app · High =
   wrong numbers or a feature is broken · Medium = layout or overlap you can see · Low =
   polish), area, what's wrong, steps to reproduce, where it is (`file:line` or the
   screenshot and window size), and a suggested fix in one line.
3. **Test results**: what passed and what failed, and the features with no tests.
4. **Not tested**: everything you skipped and why.
5. **Changes you made while testing**, and how you put each one back.

Only report problems you saw or can point to in the code. No general best-practice filler.
When you're done, reply with the summary and a link to the report. Then ask which issues to
fix first.
