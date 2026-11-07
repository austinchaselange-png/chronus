# Chronus 1.0.2 — Windows UI audit (2026-11-06)

A hands-on pass over the installed app on Windows 11 (1456×819 laptop display, dark
theme), driving the real window. Every sidebar page, every Settings tab, the Things,
Calendar and Activities panels, the focus timer, and a half-screen window were checked.

## Requested fixes

| # | Issue | Cause | Fix |
|---|-------|-------|-----|
| 1 | Pages can't be dragged back into **Track** in the sidebar | `applyHiddenPages` hid a section label whenever no visible page sat under it, so once every page had been dragged out of Track its label vanished on the next refresh and there was nowhere to drop. Hidden pages (zero height) also skewed the drag maths. | A label is hidden only when it has pages and all of them are switched off in Settings › Sidebar; an emptied section keeps its label. Drag geometry uses visible items only, pages can't land above the first label, and only the dragged page moves in the DOM (`shell.js`, `settings-view.js`). |
| 2 | Activities pane width differs from Things/Calendar, so the Timeline resizes on every switch | Activities used its own width (`activityRailWidth`, default 240 px); the other panels share `panels['chrono.calendar.width']` (default 340 px, 280–560). | In the side-panel mode (default) Activities uses the shared width and the same narrow-window give-way rule; dragging its edge resizes all four panels together. The separate-column mode keeps its own width (`app.js`). |
| 3 | No way to colour a group ("category"); Unplanned always red | A group's colour was just its first activity's colour, so a group led by a red activity was always red. | Settings › Activities › **Group colors**: a colour well and Reset per group, saved in `preferences.groupColors`. Used by Overview, goals, charts and the sidebar goals tile (`core.js`, `app.js`, `settings-view.js`, `shell.js`). |

## Found in the audit

| # | Where | What was wrong | Status |
|---|-------|----------------|--------|
| A1 | Timeline / Month / Range, half-screen window | Cells had a 13 px minimum, so below ~1,000 px the grid ran off the right edge: the Mood column was cut off ("Mo") and codes overlapped inside cells. | **Fixed**: minimum is now 7 px so the whole day fits; below 14 px cells show colour only (`data-zoom-tiny`). |
| A2 | Insights, wide window | One-line rows ellipsised the hours figure as well as the name ("Wasted Ti… 0.5 h 0…", "Chess / Online OO… 1."). | **Fixed**: the hours always show in full, the name gives way, and the secondary figure stays in the row tooltip. |
| A3 | Calendar panel header | The calendar chooser shrank to "P…" because the window controls share the header at the default width. | **Fixed**: the chooser keeps its label; the "Calendar" title text gives way first. |
| A4 | Timeline and Range headers | Showed "62 hours logged" while the footer, Month and sidebar said 61.5 h (the header rounded to a whole hour). | **Fixed**: shown to the half hour everywhere. |
| A5 | Calendar panel | The round + button floats over the agenda's right-hand times while scrolling. | Left as is: the list has 80 px of bottom padding so the last event clears it; same pattern as Things. |
| A6 | Settings | Content is centred in the space right of the tab list, leaving a wide empty band on large windows. | Design choice, not changed. |

Pages with no problems found: Overview, Weekly Review, Upcoming, and Settings tabs
General, Timeline, Goals, Sidebar, Accounts, Backups, Sync, Recurring, Beta, About,
plus the focus-timer popover.

Tests: `tauri/tests/*.test.cjs` (7 files) pass after the changes.
