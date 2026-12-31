# Prompt: final deep audit and polish of Chronus (before a long stretch with no developer)

Paste everything below the line into a **new** Claude Code session opened in
`C:\Users\Win 11\Downloads\projects\chronus`, at the highest effort you can, with computer use
allowed and Remote Control on.

Decisions baked in below, so change them before pasting if you want something else:

- Fixes are made, not just reported, and each one is committed on `chronus-1.2`.
- Nothing is pushed or installed without a yes from you (through Remote Control is fine).
- The release is **1.2.2**: a bug-fix release, no new features, apart from what the ChatGPT dot
  link needs to be dependable.

---

Chronus has to run for months with **no developer and no AI help**. Your job is a final, deep
audit of the whole app, fixing what you find, and leaving it in a state its owner can live
with alone: a tested release, installed, with a known-good copy to fall back to and a guide
that answers the questions they'd otherwise ask you. Stability beats features. A fix that
might break something else is worse than a documented known issue.

This is a long, unattended run. The owner follows it through Remote Control on their phone.

## 0. Before anything else

1. **Resume if you can.** If `docs/audits/final-polish-progress.md` exists, an earlier session
   started this. Read it, and carry on from where it stops. Otherwise create it. After each
   phase below, update it: what's done, what's found, what's fixed (commit hashes), what's next.
   A fresh session must be able to continue from that file alone.
2. **Uncommitted work.** On 2026-12-04 the tree had 15 changed files that weren't committed (day
   tags: `core.js`, `day-tags.js`, `pages.css`, their tests and others). Don't throw them away.
   Look at `git status` and `git diff`, work out what that change does, check that it's finished
   and its tests pass, and commit it on its own with a message that says what it does. If it's
   half done, finish it, or list exactly what's missing in the progress file and ask the owner.
3. Read `README.md`, `CONTRIBUTING.md`, `tauri/INSTALLER-README.md`,
   `docs/audits/V1-RELEASE-CHECKLIST.md` and the last three audits
   (`chronus-full-audit-2026-12-01.md`, `chronus-audit-2-2026-12-01.md`,
   `chronus-audit-3-2026-12-03.md`). Don't re-report what they fixed. Do check that their fixes
   still hold.

## What Chronus is

- A Windows desktop time tracker: Tauri 2, a Rust backend (`tauri/src-tauri/src`, with the
  commands in `src/commands/`), and a plain-JavaScript page with no build step (`tauri/ui`,
  about 60 scripts; `app.js` alone is over 7,000 lines). The page is baked into the exe at build.
- It logs each day in 48 half-hour cells. Pages: Timeline, Month, Range, Overview, Weekly Review,
  Insights, Upcoming, Notes, Sleep Wrapped, Settings. Side panels: Things (Things Cloud, through
  `tauri/crates/things-*`), Google Calendar, MacroTrack, Activities. Google Drive and folder sync
  with a three-way merge (`merge.rs`) and optional encryption, recovery points, focus timer,
  quick log (Ctrl+Alt+L), Ctrl+K, reminders, recurring blocks, goals, day tags, phone inbox,
  `Chrono.exe --log` and `--things`, in-app updates.
- 13 Beta switches in Settings › Beta › New features (`tauri/ui/features.js`).
- Installed copy: `%LOCALAPPDATA%\Chronus\Chrono.exe` (1.2.1). Live data:
  `%APPDATA%\Chrono\time-tracker.json`. The exe and folders keep the old name "Chrono".

## Hard rules

1. **The live data is the owner's real life.** Never write, move, rename or delete anything in
   `%APPDATA%\Chrono` or `%LOCALAPPDATA%\Chronus`. Reading is fine. You may copy
   `time-tracker.json` (and nothing else from there: no sign-ins) into a throwaway test profile
   under `tauri/tests/results/` for realistic testing, after checking with `git check-ignore`
   that the folder is ignored. Never commit it. Delete those copies at the end.
2. **This session can't write to AppData anyway.** You're running inside the Claude desktop app,
   a packaged app, so Windows redirects its AppData writes into a private copy (see the note at
   the top of `tauri/install.ps1`). That's why installing is the owner's step, in a normal
   PowerShell.
3. **All hands-on testing uses a test profile**: a release build started with
   `CHRONO_TEST_USER_DATA` set to an empty (or copied-into) folder. The real running copy is for
   looking only. Never end its process, never `--quit` it, never change its entries or settings.
4. **No accounts.** Don't sign in or out of Google, Things or Drive, don't start a sync and don't
   change real to-dos. Things is tested with the fake engine (`things-cloud/src/fake.rs`) and in a
   profile with no Things account.
5. **Git.** One fix per commit on `chronus-1.2`, each message saying what was wrong and how it's
   fixed, ending with the co-author line. Don't push, merge, tag, rewrite history or touch other
   branches until the owner says yes (Phase 8 asks).
6. **Questions.** The owner answers from a phone. Ask rarely, in a batch, as yes/no or
   pick-one, with your recommendation first. Never sit waiting: carry on with work that doesn't
   depend on the answer.
7. **No guesses in the report.** A finding counts only if you reproduced it or can point at the
   exact code that causes it, and you checked it isn't already handled elsewhere. Subagents'
   findings get verified by you before they're fixed or reported.

## Phase 1: code review, in depth

Split the review across parallel subagents by area (each gets these rules and returns findings
with `file:line`, a concrete failing scenario and a confidence level), then verify every finding
yourself. Areas:

- **Data safety:** `repository.rs`, `integrity.rs`, `jsjson.rs`, `storage.js`, `save-retry.js`,
  `session_end.rs`, recovery points and restore, the generation counter, migrations and
  `normalize`, `fillDayGaps`, note drafts. Crash or power loss at every step of a save. Two
  windows, two PCs, a sync arriving mid-edit. A tracker the code doesn't expect (huge, damaged,
  from an older or newer version, gaps, duplicate dates).
- **Sync:** `drive.rs`, `folder_sync.rs`, `merge.rs`, `sync_crypto.rs`, `sync-health.js`.
  Conflicts, partial uploads, offline for weeks, revoked or expired tokens, a wrong passphrase,
  clock skew between PCs.
- **Integrations:** `gcal.rs`, `things.rs` and both crates, `macrotrack.rs`, the panels. Errors,
  slow replies, rate limits, an account that's gone, a changed protocol (Things Cloud is
  unofficial: what does the owner see if Cultured Code changes or blocks it?).
- **Dates and time:** every place that does date arithmetic, in Rust and JS. DST (2026-11-01
  fell back; **2027-03-14 springs forward**, which will happen while the owner is alone), the
  year boundary, week 53, week start, midnight while the app is open, a PC that sleeps across
  midnight, time-zone changes, 12/24-hour clock, the 49th label (audit 3, E-07).
- **Correctness:** totals that disagree between Timeline header and footer, Month, Range,
  sidebar, Overview, Weekly Review, Insights, Sleep Wrapped and the dot's `summary.md`. Goals and
  streaks, day-tag rules ("off" days, left out of averages), recurring blocks, away fill,
  "planned" vs happened, hidden activities.
- **Settings and Beta switches:** every setting saves, loads, resets and takes effect without a
  restart. Every Beta switch: on and off both work, off really turns the feature off (timers,
  listeners, files), and switching it doesn't damage data.
- **Security:** the capability file and command list, CSP, `innerHTML` from user or remote text
  (to-do titles, notes, event titles, activity names, inbox lines, CLI text), tokens in logs or
  files, path handling in every file command, the updater.
- **Performance and leaks:** five years of data at start-up, re-renders on typing or resize,
  timers and listeners that pile up over **days** of uptime (the owner leaves it in the tray),
  memory growth.
- **UI and CSS:** every sheet in `tauri/ui/styles` in load order, `forced-colors.css`, focus
  rings, text that can be cut off.
- **Installer and update:** `install.ps1`, `build-installer.ps1`, `installer/hooks.nsh`, the
  update check when there's no public releases repository (it must fail quietly, not nag).

## Phase 2: the ChatGPT dot link, made bulletproof

This is the part the owner will lean on most while there's no developer, so it gets its own
phase. Files: `tauri/ui/assistant-link.js`, `tauri/ui/things-link.js`, `tauri/ui/automation.js`,
`nl-log.js`, the `assistant_*` and `cli_*` commands (`src/commands/app.rs`, `src/lib.rs`), the
single-instance hand-over, and the guide and instructions the app writes (`readmeMarkdown`,
`instructionsText`). The dot is an assistant that can read files and run programs on this PC.
Assume it runs commands through PowerShell, and check cmd too.

**Leads to check first** (seen while writing this prompt, not yet confirmed):

- `instructionsText` tells the dot to run `"C:\...\Chrono.exe" --log "2-4pm study"`. In
  PowerShell a quoted path followed by arguments is a parse error unless it starts with `&`. The
  path has a space in it (`Win 11`). Does the command the dot is given actually run in
  PowerShell, in cmd, and through `Start-Process`?
- The dot is told to "wait about 5 seconds, read the last line of receipts.md". There's no way
  to tell which receipt belongs to which command. Two commands close together, a slow cold
  start (Chronus closed, or still loading older history), or a retry can each give the dot the
  wrong receipt, or none, and it will tell the owner something false.
- `assistant_receipt` reads, appends and rewrites `receipts.md`. Two receipts at the same moment
  may lose one.
- `RECEIPTS_HEAD` only mentions `--log`, though `--things` writes receipts too.
- `write_file_atomic` replaces `summary.md` and `things.md` by renaming over them. On Windows that
  can fail while another program has the file open. What happens when the dot is reading one
  at the moment Chronus rewrites it: an error, a retry, a stale file forever?
- A test profile skips the single-instance plugin (`app.isolated`), so the path that matters
  most, a second `Chrono.exe --log` handed to the running copy, has never run in a test. Find a
  safe way to test it (for example a separate instance identifier for test profiles) without
  touching the real copy.
- A to-do title or note in `things.md`, or a note in `summary.md`, is text the dot reads as
  context. Say in the guide that it's data, not instructions to the dot.

**Then test it like the dot would**, on a test-profile build with copied data:

- A subagent plays the dot. It gets only the text "Copy Instructions" produces and the files in
  the assistant folder, and no access to the source. Give it 20+ owner requests ("log 2 to 4 as
  study", "what did I do yesterday", "how am I doing on my goals", "move my dentist to-do to
  Friday", "I slept 11 to 7", something ambiguous, something impossible) and record where it
  goes wrong. Every failure is a bug in the instructions, the guide, the receipts or the CLI.
- Chronus in each state: open, minimized, in the tray, closed (does `--log` start it, and does
  the log still land?), starting up, older history still loading, mid-save, the PC just woke, the
  Beta switch off (what does the dot see, and what does `--log` do?).
- Text: quotes, apostrophes, `&`, `%`, `$`, backticks, emoji, other languages, 600+ characters,
  empty, only spaces, times past midnight, "yesterday", a date before the tracker starts, a year
  ahead, overlapping existing entries.
- Volume: 10 `--log` commands in two seconds, the same command twice (is it logged twice?),
  `--log` and `--things` mixed.
- Things: not connected, connected but offline, a to-do changed on the phone in between (the
  revision check), an id prefix that matches two to-dos, a deleted to-do, every verb.
- Files: is `summary.md` correct against the app's own totals for the same days? Is it fresh?
  How long does an old one stay around after Chronus closes, and does it say clearly that it's
  stale? Is anything private in there that shouldn't be?

**What "robust" means here:** the dot always learns what happened to its command, or clearly
that it doesn't know; nothing is logged twice or lost; nothing is ever logged on the wrong day;
the instructions work when pasted as they are. If receipts can't be made reliable as they are,
you may change the interface (a request id the dot passes and the receipt repeats, a result the
exe can wait for and print, an exit code), as long as the current instruction text keeps working
and Copy Instructions and the guide are updated to the better form. Keep the change small and
fully tested.

## Phase 3: the clock, run forward

The owner will be alone through dates the app hasn't lived through yet. Using the headless page
harness with a fixed clock (as `readme-shots.mjs` and `ui-smoke.mjs` do) and Rust tests with
injected times, run every page and the dot's files across:

- 2026-12-31 23:59 → 2027-01-01 00:01, with the app open (new year row, Sleep Wrapped, yearly
  goals, Weekly Review and "same period last year" across the boundary, week 53/week 1).
- 2027-03-14 01:59 → 03:01 (spring forward) and 2027-11-07 (fall back).
- Months of uptime: the app open in the tray for 90 simulated days. Check every file Chronus
  writes stays bounded (logs, `startup.prev.log`, `backups/`, `receipts.md`, note drafts,
  caches, the WebView profile) and that timers don't drift or pile up.
- A Google sign-in that expires every 7 days (the OAuth client is in "Testing", per the
  README), and Things Cloud refusing the password. The owner must see a clear, calm message
  that says what to do, and nothing else may break.

## Phase 4: tests and tooling

Run everything in `CONTRIBUTING.md` › Before you commit, plus `npm run smoke`,
`npm audit --audit-level=high`, `cargo audit` as CI runs it, and a release build. Run the
end-to-end checks (`node tauri/tests/e2e.js firstrun|sessionend|mouse|snap|crash`) on the
release build; each uses its own profile, but read each one first to confirm that. List the
features that no test covers, and add tests for the risky ones.

## Phase 5: hands-on, with computer use

On the test-profile release build with a copy of the real tracker (computer use can drive the
Chronus window; leave the real copy alone). Screenshot what you check. Do it at four sizes
(maximized, snapped half, the smallest window allowed, and with text size or display scaling
up), in light and dark, and once in Windows High Contrast.

- Every page, every Settings tab and control, every side panel, every pop-up (focus timer, quick
  log and its hotkey, Ctrl+K, note editor, reminders, context menus, tooltips), every dialog.
  Nothing cut off, overlapping, off screen, or unclosable with Esc.
- Logging: drag, type a code, split a cell, notes, undo and redo, copy and paste cells, the range
  picker, zoom and scroll on the Timeline, Month and Range.
- Tab order, focus rings, every keyboard shortcut.
- Title bar buttons, Snap Layouts, the tray icon and menu, close to tray, quit and reopen (the
  page, panels and widths come back).
- Compare the numbers on each page with each other for the same week.

Then look at the **real** running copy, without changing anything: its Settings › About ›
Diagnostics, its startup log, its last shutdowns. Anything wrong there is a finding.

## Phase 6: fix

- Fix everything Critical, High and Medium. Fix Low when the fix is small and safe; otherwise
  list it as a known issue.
- For each fix: a test that fails without it, the smallest change that works, the full check
  suite, then a commit. For a CSS change, run `npm run style-diff` and look at what moved.
- No refactors, renames or tidying that a finding doesn't need. No new features beyond Phase 2.
- If a Beta feature is still unreliable after fixing, don't rewrite it: recommend switching it
  off by default, and ask the owner.
- After all fixes: the whole suite again, the e2e checks again, the dot run from Phase 2 again
  with a fresh subagent, and Phase 5 again on the pages you touched.

## Phase 7: release candidate

1. Bump to 1.2.2 in `tauri/src-tauri/tauri.conf.json` and `tauri/src-tauri/Cargo.toml`. Update
   the README's Status and test counts.
2. Commit, then build from the clean tree:
   `powershell -ExecutionPolicy Bypass -File tauri\build-installer.ps1 -RequireClean`.
3. Soak test: run the release build on a test profile with copied data for at least an hour while
   you do other work, sending `--log` and `--things` commands now and then. Check its log, its
   memory use at the start and end, and that the data is whole.
4. Record the results in `docs/audits/V1-RELEASE-CHECKLIST.md` under a new 1.2.2 section.

## Phase 8: hand-over (ask the owner here)

Ask in one message, through Remote Control:

- Install now? If yes, give the exact one-line command to run in a **normal** PowerShell
  (`tauri\install.ps1`, which backs up the tracker and the old exe to
  `Documents\Chronus install-backups` first). After they say it's done, check the installed copy
  read-only: version 1.2.2 in its exe, its startup log clean, its tracker the same days as before
  plus any new entries, the dot's folder rewritten.
- Push `chronus-1.2`, tag `v1.2.2`, and merge into `main`? Push gives an off-PC copy of the code.

## Phase 9: the guide for living without a developer

Write `docs/OWNER-GUIDE.md`, in plain words, for someone who won't have AI help. Test every
step in it on a test profile. It covers:

- **Daily:** what normal looks like, and which warnings matter.
- **If something goes wrong:** Chronus won't start; it says the tracker can't be read; it
  crashed (where the logs are, Settings › About › Diagnostics); data looks wrong (how to restore
  a recovery point, step by step); a sync conflict.
- **Going back to the previous version:** where `install.ps1` keeps the old exe and the
  tracker copy, and the exact commands to put them back.
- **Sign-ins:** the 7-day Google sign-in and how to redo it; what to do if Things stops working
  (turn off the panel; nothing else depends on it).
- **The ChatGPT dot:** how to set it up again from Copy Instructions, what to tell the dot when it
  gets something wrong, how to switch the link off.
- **Beta switches:** what each one does and which to turn off first if something misbehaves.
- **Known issues** left in 1.2.2, each with its workaround.
- **Backups the owner should make themself:** which file to copy, where, how often.

## Report

Write `docs/audits/chronus-final-audit-<today's date>.md`:

1. **Summary:** counts by severity, found and fixed, and the five most important fixes in a line
   each.
2. **Findings:** ID, severity (Critical = can lose data or break the app · High = wrong numbers or
   a broken feature · Medium = something visibly wrong · Low = polish), area, what was wrong, how
   to reproduce it, `file:line` or screenshot, and the fix with its commit, or why it was left.
3. **The dot link:** what the dot subagent got wrong before and after, and the final instruction
   text.
4. **Tests:** what ran and passed, what was added, what still has no test.
5. **Not tested,** and why.
6. **Changes outside the code** (test profiles, copies, anything you started), and confirmation
   that each was cleaned up.

Commit the report, the guide and the final progress file. Then reply with the summary, links to
the report and the guide, and whatever the owner still has to do themself.
