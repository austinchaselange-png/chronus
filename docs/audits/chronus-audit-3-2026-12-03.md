# Chronus audit 3, 2026-12-03

A third pass over 1.2.1 (`e8754cb`, PR #7), started from a screenshot of Range with days
missing (Dec 3 → 7, 10 → 14, 14 → 16), and the fixes, on `chronus-1.2`. The earlier passes
are [chronus-full-audit-2026-12-01.md](chronus-full-audit-2026-12-01.md) and
[chronus-audit-2-2026-12-01.md](chronus-audit-2-2026-12-01.md).

## Findings and fixes

| ID | Sev | Finding | Fix |
|---|---|---|---|
| E-01 | High | Saves leave out the empty days after today (B-03), so a tracker came back with only the future days that hold plans (Dec 3, 7–10, 14, 16). Loading added days only after the last one, never between, so Range and the Timeline skipped those dates. When one became today, Today had no row, and the quick log, phone inbox, command line, recurring blocks and calendar rules couldn't write into it. | `normalize` adds a blank day for every missing date between the first day and the last (`fillDayGaps`), at most forty years of them. On the real tracker: 343 days became 350, with no gaps. |
| E-02 | Medium | At a real shutdown the page never ran: the 1.2.1 shutdown (Dec 3, 07:44) logged no page step, not even "asked", which the page logs as soon as the request arrives. So the 4.5 s wait achieved nothing, and every shutdown was logged as unanswered and reported at the next start. What was really at risk: an edit in its 180 ms before saving, and a note open in the editor. | The page tells Rust whenever it has something unsaved (`page_unsaved`, in order). With nothing unsaved, a shutdown logs "nothing unsaved, so the page isn't asked" and exits clean. An open note is written to `note-draft.json` a moment after each pause in typing and removed when the editor closes. The next start puts it in, as the shutdown save would have, unless its half-hours changed since; then it waits in the note editor for them. If the page is asked, it writes the draft at once rather than taking the note in. |
| E-03 | Low | The phone inbox removed every logged line, even one naming a day the tracker doesn't have (before it starts, more than a year ahead, or older history not loaded yet), though nothing was logged for that day. | It waits for older history, and removes only lines whose every day is in the tracker; the rest stay in `inbox.txt`, and the message says so. |
| E-04 | Low | "Sleep from PC sleep" offered any 3–16 h gap ending in the morning: quitting Chronus at 9 AM and opening it at 1 PM was "Your PC was off… Log as Sleep". | The gap must take in at least two hours between midnight and 7 AM. A gap measured from the previous run's log says "Chronus was closed", since the PC may have stayed on. |
| E-05 | Low | The reliability panel gave each log line to the latest launch line. Opening the shortcut while Chronus is in the tray, or `--quit`, logs a launch line of its own, so the running copy's "exit: clean" went to that copy and the run showed as a crash (as on Dec 3, 15:36). | Lines go to the last copy that got the instance lock. |
| E-06 | Low | `startup.prev.log` held only the run before, so the panel's "last runs" were at most two, and the Dec 3 07:44 shutdown was already gone by the afternoon. | Each start adds the run before to the end of `startup.prev.log`, which keeps the last 256 KB. How the last run ended is still read from that run only. |
| E-07 | Medium | Found 2026-12-04, with the build installed. Since 1.2.0 (the 24-hour clock), the list of half-hour labels has a 49th entry, the midnight that ends the day, used for end times. The Timeline, Month and Range header and the Insights "When activities happen" header drew a column for each of the 49. In Insights, which is one grid, every row moved one cell right: the activity names disappeared, the hours sat on the 12 AM dots, and each row's 11:30 PM dot wrapped into the label column of the row below. On the Timeline, the header ran one slot past the grid and pushed "Mood" out of view. | Grids draw from `slotHeads()`, the first 48 labels; the 49th stays for end times. |
| E-08 | Medium | Found 2026-12-04. The 1.2.0 day-tags rule `.grid-row .date { position: relative }` (pages.css) overrode the date cell's `position: sticky`, so its `left: var(--day-col)` became a 50 px shift: on the Timeline, Month and Range the date sat over the 12:30 AM cell, with the 12 AM cell showing to its left like a colored tag. | The rule is gone; the sticky date cell already places the tag dots. |
| E-09 | Low | Found 2026-12-04, checking day tags on the installed build. A tagged day's dots were added to the date cell as a `<span>`, so the date number's span styles (a 22×18 pill, centered; on today the accent background) applied to them too: the dots sat over the number, and on today they hid it. No day had been tagged yet, so it hadn't shown. | The dots are a `<div>` and stand in a column of 4 px dots in the space left of the right-aligned number (4.5 px beside a two-digit date). |

Found while fixing: the first build of the E-02 fix did nothing, because `storage.js` lists
what the page can call and the three new calls weren't in it, so they were quietly skipped.
The e2e test below caught it; `audit-3.test.cjs` now checks the whole path from the page to
the Rust commands.

## Checks

- JS: `npm test` (161, with `audit-3.test.cjs` and `day-gaps.test.cjs`), ESLint, Prettier, and
  the UI smoke test (91, including a tracker saved with gaps, and for E-07 and E-08 the header
  having 48 half-hours, the date column ending where 12 AM starts, and Insights rows starting in
  the label column; that step fails without the fixes, with `49|false|49|49|false`). For E-09,
  today and a two-digit date are tagged and their dots must stay clear of the number, which
  fails without the fix (`false|false|2`).
- Rust: `cargo test --release -p chrono-app` (111) and clippy, with new tests for E-02 (the
  page is asked only when it has something unsaved), E-05 (the Dec 3 `--quit` log) and E-06.
- `node tests/e2e.js sessionend` on the release build, sending the shutdown messages Windows
  sends: an edit that couldn't be saved yet is saved when the page is asked (30 ms); with
  nothing unsaved the page isn't asked and the messages return in 18 ms; a note typed in the
  editor is in `note-draft.json` a moment later, survives the process being ended by force,
  and is in the tracker after the next start, with the draft file gone.
- Not checked here: a real Windows shutdown. The next one should log "windows session ending:
  nothing unsaved, so the page isn't asked" and `exit: clean (windows session ending)`, and the
  next start should not report it.
