# Chronus re-audit, 2026-11-21

A re-audit after the work since the last audit closed (`da8d262`, 2026-11-15): the "with
someone" company feature (`16eaf43`, `e9e11d3`), design passes 1–6, the company split on the
Timeline (`9593c42`) and the Settings round with the focus timer switch (`b087906`). It
started from a reported bug: clicking a "with" chip in a note did nothing.

Scope follows `chronus-full-audit-prompt.md`, scaled to a re-audit: the code changed since the
last audit, a sweep for the same class of bug across the whole page, every test, and a
hands-on pass of every page, Settings tab and pop-up at four window sizes. The hands-on pass
ran on the current code in headless Edge with made-up data (see [Not tested](#4-not-tested)).

## 1. Summary

| Severity | Found | Fixed in this pass |
|---|---|---|
| Critical | 0 | – |
| High | 1 | 1 |
| Medium | 2 | 2 |
| Low | 3 | 1 |

Worst first:

1. **High:** clicking a "with" chip in a note closed the note and chose nobody.
2. **Medium:** clearing company from a lot of time saved with no confirmation and no recovery point, and Backups › What changed didn't count it.
3. **Medium:** the cell right-click menu ran off the bottom of the window in the lower half of the Timeline.
4. **Low:** `merge.rs` failed `cargo fmt --check`, which CI runs.
5. **Low:** a mood popover opened in the first moment after launch can close by itself.

## 2. Issues

| ID | Severity | Area | What's wrong | Steps | Where | Fix |
|---|---|---|---|---|---|---|
| R-01 | High | Notes / company | Clicking a "with" chip (Family, Friends…) under a note's With field closed the whole note instead of choosing that person. | Select time › Add note… › click a chip under "With". | `tauri/ui/app.js`, page-wide click handler (was `e.target.closest(...)`). The chip redraws the chip list when clicked, so by the time the page-wide handler ran the clicked button was no longer in the page; `closest('#note-sheet')` found nothing and the note closed as if clicked outside. | **Fixed.** The handler now judges where a click landed by the path it took (`e.composedPath()`), via `clickWithin`. Smoke check added; it fails on the old code. |
| R-02 | Medium | Data safety | The large-change guard (confirmation plus protected recovery point) and Backups › What changed ignored `withSlots`. Clearing company across months saved silently, with no recovery point, and a recovery point's comparison showed no change. | Select a month of time with company › Remove “with”. | `tauri/src-tauri/src/integrity.rs` `compare_payloads`, `describe_changes`. | **Fixed.** Company changes are counted (`withChanges`, `withRemoved`); clearing it from 48+ half-hours asks first ("Company would be removed from N half-hours."); What changed counts those days. Two Rust tests added. Backups' summary line names "with" changes. |
| R-03 | Medium | Timeline | The cell right-click menu was clamped to the window once, before Beta (Tag with project…) and Recurring (Repeat this…) add their items. It then grew past the bottom: at 1440×900 a right-click at y≈460 put Fill down half off-screen and Clear below the window. | Right-click a cell in the lower half of the Timeline. | `tauri/ui/app.js` `openCellContextMenu`. | **Fixed.** A ResizeObserver keeps the menu inside the window whenever its size changes; the menu also scrolls if a window is ever shorter than it (`base.css`). Smoke check added; it fails on the old code. |
| R-04 | Low | Build | `cargo fmt --check` failed on a long condition in `merge.rs` (from `e9e11d3`). CI runs it. | `cargo fmt --manifest-path tauri/src-tauri/Cargo.toml -- --check` | `tauri/src-tauri/src/merge.rs:117` | **Fixed** (formatting only). |
| R-05 | Low | Timeline | Any scroll of the Timeline closes the mood popover, including the scroll the app makes itself just after launch. A popover opened in that first moment closes on its own. Seen only in the headless run; after the page settled it stayed open every time. | Open Chronus and click a mood dot at once. | `tauri/ui/app.js`, `#tracker-scroll` `scroll` → `closeMoodEditor`. | Not fixed. Close it only on scrolls the user makes (wheel, drag, keys), not on the app's own. |
| R-06 | Low | Data safety | Changing the secondary activity of many cells is counted but never asks for confirmation; only primary activities, notes, plans and now company do. Pre-existing. | Swap or clear secondary activities across a month. | `tauri/src-tauri/src/integrity.rs` `compare_payloads`. | Not fixed. Add a threshold like notes and plans if wanted. |

Checked and found sound:

- **Company data survives everything that writes the tracker.** The sync merge carries `withSlots` cell by cell (`merge.rs` `CELL_FIELDS`); load keeps unknown day fields; renaming or removing an activity updates or clears it as company (`app.js` rename/remove paths).
- **No other pop-up has R-01's weakness.** Every other page-wide click handler only delegates (`closest('[data-…]')` on the thing clicked). The close-on-outside handlers in Things, Calendar, MacroTrack, Beta and the desktop bridge run on `mousedown`, before anything inside can redraw.
- **The focus timer switch (`b087906`)** hides the title-bar button, saves, comes back on, and keeps a running timer visible. It was checked in the running page.
- **The company colour cleanup bug** (stale colour after changing company, `/^wd+$/`) was fixed in `9593c42`. The live edit path was checked there.

## 3. Test results

| Check | Result |
|---|---|
| `node --test tauri/tests/*.test.cjs` | 119 / 119 pass |
| `node --check` on every `tauri/ui/*.js` | all pass |
| `npm run smoke` (headless, separate browser profile) | 77 / 77 pass, including the two new checks for R-01 and R-03 |
| `cargo test --lib` (src-tauri) | 72 pass, 1 ignored, including two new tests for R-02 |
| `cargo fmt --check` | pass after R-04 |
| ESLint, Prettier | clean |
| Hands-on pass: 8 pages, 9 Settings tabs, 7 pop-ups | at 1440×900 (dark and light), 720×900 half-screen, 720×600 minimum (dark and light), 1440×900 with text at 130%. No page errors, nothing scrolls sideways, nothing past the right edge. Every pop-up opens on screen and closes with Esc once R-03 is fixed. The only "cut-off text" flags were the Notes page's screen-reader-only labels, which are meant to be hidden. |

Features still without an automated test: the mood popover, the focus timer (start, finish, log), quick find results, and the Weekly Review PNG export.

## 4. Not tested

- **The installed app with computer use.** The installed copy is an older build than this code, and the brief forbids changing the owner's real tracker. Everything was run on the current code with made-up data instead. This leaves the real window untested: title bar buttons, tray, minimise and restore, close to tray, and reopening where you left off.
- **Real Windows display scaling.** It was approximated with the app's own text size (130%).
- **Things, Google Calendar, Drive sync and MacroTrack against their services.** No sign-ins were used.
- **`tauri/tests/e2e.js` and `cargo clippy`.** Both need a debug build, and the C: drive had under 1 GB free during this pass. The debug build cache that `cargo test` recreated was deleted again afterwards.
- **The `things-cloud` and `things-sync` crates.** Unchanged since the last audit.

## 5. Changes made while testing

- **No real data was opened or changed.** Every run used a throwaway browser profile with made-up data.
- **Remote Control was turned on for the session,** at the owner's request.
- **The Rust debug build cache was deleted again.** `cargo test` rebuilt `tauri/src-tauri/target/debug` while the disk was nearly full, so it was deleted afterwards. The next test run rebuilds it.
