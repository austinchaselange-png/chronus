# Chronus — version 1 audit

Date: 2026-11-10. Auditor: Claude (lead engineer / release engineer role for this pass).

This is the baseline technical audit. It was completed before any change to the application
or its packaging. The installer work that followed is described separately in
[`tauri/INSTALLER-README.md`](../../tauri/INSTALLER-README.md) and
[`V1-RELEASE-CHECKLIST.md`](V1-RELEASE-CHECKLIST.md).

## 0. Remediation status (2026-11-11, Chronus 1.1.0)

Sections 1 to 11 below are the baseline audit of 2026-11-10 and are left as written. This
table records what changed in 1.1.0 and the test that proves each fix. Each finding's
**Status** line below carries the same note.

| Finding | Status in 1.1.0 | Proof |
|---|---|---|
| F-01 failed save not retried | **Fixed.** Retries after about 2 s, 5 s, 15 s, then every 30 s while an edit is unsaved; toast on the first failure; label goes back to "Saved"; `.failed` copies older than a day are removed at startup | `tauri/tests/save-retry.test.cjs` (5 tests); Rust `integrity::failed_temp_tests`; `runtime.cjs --only lockedsave`: `blockedEditOnDiskWithoutAnotherEdit: true`, toast shown |
| F-02 nothing runs at session end | **Fixed.** `WM_QUERYENDSESSION` / `WM_ENDSESSION` (main window subclass, `session_end.rs`) and `RunEvent::ExitRequested` run the save handshake; at session end without dialogs and with a 4.5 s wait | `tauri/tests/session-end.test.cjs`; Rust `session_end::tests`; `node tauri/tests/e2e.js sessionend` (a save blocked by a file lock is on disk when `WM_ENDSESSION` returns, page answered in 83 ms). A real Windows sign-out was **not** performed |
| F-03 All Time diluted | **Fixed.** All Time starts at the first day with a logged cell, mood or energy | `tauri/tests/all-time.test.cjs` (checks 7a and 7b moved here); `invariants.cjs` 7a passes |
| F-04 "slept 10-6" | **Fixed.** Bare ranges read as overnight for the Sleep group or the verbs sleep/slept/nap | `v103.test.cjs` "quick log reads bare sleep ranges as overnight"; `invariants.cjs` 6s ×3 pass; "9-5 work", "6-8 dinner" unchanged |
| F-05 clock-change days | Open (design limit, documented) | `invariants.cjs` 4e |
| F-06 undefined codes in no group | Open | `invariants.cjs` 2b |
| F-07 Overview chart overflow | **Fixed.** End labels align with the chart edges; the smoke step now draws fixed synthetic ranges (7 to 1,826 days) so it no longer depends on today's date | `ui-smoke.mjs` "overview all time fits" (it caught a 5 px overflow at 730 days, now fixed) |
| F-09 history load failure silent | Open | |
| F-10 e2e not runnable | **Fixed.** The `integration` phase that needed the missing `build/integration-runner.js` is removed; new `firstrun` and `sessionend` phases; README runs `tauri/tests/*.test.cjs`; CI runs the smoke test and `cargo audit` | `e2e.js firstrun`, `sessionend`, `mouse` all pass; `.github/workflows/ci.yml` |
| F-11 global script | Open | |
| F-12 owner's activity list, no introduction | **Fixed.** Neutral starter (10 activities in 5 groups plus `X`); one-time welcome card for a brand-new tracker only, dismissal saved | `starter-data.test.cjs` (6 tests); `e2e.js firstrun`; installed test build: card on first launch, gone after "Got it" and a relaunch |
| F-13 accessibility gaps | Open (the welcome card's button has a focus ring) | |
| F-14 owner-only panels | **Fixed for Things and MacroTrack.** Off for a new tracker, kept on for a tracker that existed before; Settings → General → Panels. Google Drive and Calendar unchanged (still need the user's own OAuth client) | `panels.test.cjs` (6 tests); `ui-smoke.mjs` two new steps; `e2e.js firstrun` |
| F-15 dependency advisories | **Fixed.** `rustls-webpki` 0.103.16, `webpki-roots` 1.0.12, `rusqlite` 0.41.1 → `libsqlite3-sys` 0.39.1 (minimum Rust raised to 1.89 for it). `cargo audit`: 0 vulnerabilities; 8 warnings remain (below) | `cargo audit`; CI step |
| F-16 unsigned, unlicensed | **Partly.** Publisher "Chase Coyne" and copyright set. Still unsigned and without a licence | Add/Remove Programs shows publisher "Chase Coyne" |
| F-17 earlier findings | Not re-verified | |
| F-18 build not from a commit | **Fixed** for this release: committed locally, release installer built with `-RequireClean`. Not pushed or tagged (by instruction) | `build-installer.ps1 -RequireClean` |

`cargo audit` warnings that remain (none is a vulnerability): `proc-macro-error` (build
time), `zbus_names`, `zvariant`, `zvariant_derive`, `glib` (Linux only, not in the Windows
build), `rustix` (unsound in xattr functions Chronus does not call), and two yanked crates,
`async-executor 1.14.0` and `clipboard-win 5.4.1`, which are pinned by Tauri's dependencies.

## 1. Executive assessment

Chronus's core job, recording half-hour cells and never losing them, is in good shape.
Every arithmetic invariant I tested holds, the save path survived being killed mid-write
eight times out of eight, a damaged tracker file is refused instead of overwritten, and
hostile text is shown as text everywhere I looked.

It is not yet a product a stranger could download and use. The reasons are mostly not bugs
in the tracker. They are release matters: there was no installer, the code is unsigned,
there is no licence, the first run shows the owner's personal activity list, and three of
the four integrations only work for the owner. Two defects in the app itself should also be
fixed before a public 1.0: a save that fails once is never retried, and "All Time"
statistics are diluted by empty days.

| Severity | Count | Confirmed | Supported risk | Unverified |
|---|---|---|---|---|
| Critical | 0 | | | |
| High | 0 | | | |
| Medium | 9 | 8 | 1 | |
| Low | 8 | 6 | 1 | 1 |

No finding damages saved data. The worst case I could demonstrate is losing the edits made
after a failed save, and only if the app is then ended without its normal close.

## 2. What was audited

| Item | Value |
|---|---|
| Authoritative source | `C:\Users\Win 11\Downloads\projects\chronus` (git, branch `main`). Chosen over `projects\chrono-app` (last change Oct 29, no git) and `projects\chrono` (Electron, mid-October) because it has the newest commits (Nov 7) and newest files (Nov 8), and its README names the other two as history. |
| Commit | `3054119` "Chronus 1.0.3", one commit ahead of `origin/main`, plus uncommitted changes to 5 files (`merge.rs`, `activity-safety.js`, `app.js`, `nl-log.js`, `app.css`) that fix findings H1, H2, H3 and L5 of the Nov 8 audit. The audit covers the working tree as found. |
| Version | 1.0.3 in `tauri/src-tauri/tauri.conf.json` and `Cargo.toml` |
| Binary used for runtime tests | `tauri/src-tauri/target-release-2.4/release/Chrono.exe`, SHA-256 `3d6c1334…ef95`, 18.4 MB. Byte-identical to the installed app in `%LOCALAPPDATA%\Programs\Chrono2`. It was built on Nov 7, before the uncommitted changes, so runtime results apply to everything except those five files. The runtime checks were run again on the installed release-candidate build (`v1-evidence/runtime-results-installed-rc.json`). |
| Instructions file | `tauri/AGENTS.md` is a stale read-only-audit brief for another tool (it names the `chrono-app` folder and forbids builds and tests). It conflicts with this assignment, so I followed the assignment and kept its safety rules: the live profile was never opened, and nothing contacted Google, Things or any other service. |

Never read or written during this audit: `%APPDATA%\Chrono` (the live tracker) and
`install-backups/`. Every runtime test used a throwaway profile through
`CHRONO_TEST_USER_DATA`. The owner's Chronus kept running untouched throughout.

## 3. Architecture summary

- **Shape.** A Windows desktop app: Tauri 2.12 (Rust) hosting a plain-JavaScript page in
  WebView2. No bundler, no framework, no npm dependencies. 41 UI scripts load in order from
  `tauri/ui/index.html` and share one global scope. `src/` is the retired Electron version.
- **Data model.** One JSON file, schema 7:
  `{ schemaVersion, year, categories[], days[{date, slots[48], secondarySlots[48], notes[48], planned[48], mood, energy, plan?, projects?}], goals, preferences, events, recurring, calendarRules, projects, _chrono }`.
  A day is a local calendar date with 48 half-hour cells. A cell holds one activity code and
  optionally a second ("split cell"). `X` means not tracked.
- **Storage.** `%APPDATA%\Chrono\time-tracker.json`, with recovery points in `backups\`.
  `repository.rs` writes through a temp file, fsync, rename and read-back check
  (`integrity.rs`), stamps every save with a revision id, and snapshots the previous
  version before bulk, import, restore and activity-definition changes.
- **Save flow.** Every edit calls `save()` in `app.js`, which waits 180 ms, serialises the
  whole tracker once and sends it to Rust. Rust validates it, fills in days the page has not
  loaded, asks before unusually large edits, and refuses saves based on a stale generation.
- **Load flow.** The page opens with days from the first of last month, then loads older
  days in the background (`store_load_history`). Renames, CSV and removals wait for the full
  history (`requireFullHistory`).
- **Close.** Closing the window hides it to the tray. Quit runs a handshake: the page
  drains pending saves, pushes to Drive, and only then lets the window close.
- **Optional parts.** Google Drive sync and a read-only Google Calendar panel (the user
  supplies their own Google OAuth client), folder sync, a Things 3 panel built on an
  unofficial Things Cloud client (`tauri/crates/`), a MacroTrack panel that reads the
  owner's other app, and Beta features (quick log, app sense, limits, time-blocking, merge).
- **Distribution before this work.** None for other people. `tauri/install.ps1` copies a
  locally built exe to `%LOCALAPPDATA%\Programs\Chrono2`, with backups and a launch check.
  `bundle.active` was `false`. There is no update mechanism.

## 4. Tests executed

All commands run from the repository root unless noted. Scripts written for this audit are
in [`docs/audits/v1-evidence/`](v1-evidence/); they use synthetic data only.

| Run | Result |
|---|---|
| `node --check` on all 41 UI scripts | all parse |
| `node --test tauri/tests/*.test.cjs` | 59 / 59 pass |
| `cargo test --manifest-path tauri/src-tauri/Cargo.toml --lib` | 56 pass, 1 ignored (needs a real Things cache) |
| `node tauri/tests/ui-smoke.mjs` (headless Edge, sample data) | **66 / 67**. "overview all time fits" fails, twice in a row (F-07) |
| `node tauri/tests/e2e.js integration` | **cannot run**: needs `build/integration-runner.js`, which is not in this repository (F-10) |
| `node tauri/tests/e2e.js mouse` | passes (real mouse and keyboard input, relaunch, edits persisted). It timed out once while the PC was compiling: its 15-second launch limit is tight |
| `node docs/audits/v1-evidence/invariants.cjs America/New_York` and `Europe/London` | 52 checks: 48 pass, 4 fail (F-03 once, F-04 three times), 6 notes, same in both zones |
| `node docs/audits/v1-evidence/runtime.cjs` (built exe, isolated profiles) | first run, quit, kill ×8, blocked save, damaged file, hostile text (18 places), accessibility probe, 5-year dataset. Raw output: `v1-evidence/runtime-results.json` |
| `cargo audit` | **3 vulnerabilities**, 5 unmaintained/unsound warnings, 2 yanked crates (F-15) |
| `cargo clippy` | not re-run (clean on Nov 8; no Rust change since except `merge.rs`, which the lib tests cover) |

Not executed, and why: anything against the real Google, Things or MacroTrack services;
Windows sign-out or shutdown with Chronus in the tray (would end the owner's session);
Windows display scaling; a screen reader.

## 5. Confirmed strengths worth preserving

1. **Atomic, verified saves.** Killed with `taskkill /F` at 0, 40, 90, 150, 200, 260, 400
   and 900 ms after an edit: the tracker file was whole, valid JSON every time, every edit
   the page had reported as saved was on disk, and no temp files were left
   (`runtime-results.json` → `kill`).
2. **A damaged tracker is never overwritten.** With a truncated file, Chronus showed
   "Chronus could not safely open your tracker", opened no main window, and left the file
   byte-for-byte unchanged (`corrupt`).
3. **Quit drains pending edits.** A cell and a note typed immediately before Quit were both
   on disk after the process exited with code 0 (`quit`).
4. **The arithmetic is exact.** Over 365 synthetic days: total hours equal a hand count;
   per-activity, per-group and per-week sums add up to the total; every figure is a whole
   number of half-hours; no day exceeds 24 h; weeks, 7-day windows, day stepping and
   streaks are right across both clock changes in US and UK time zones (`invariants.cjs`
   sections 1, 3, 4, 5).
5. **Hostile text is escaped.** Activity names, groups, notes, events, projects, goals and
   calendar rules containing `<img onerror>` and `"><i>` produced no injected element in
   8 pages, 9 Settings tabs and Quick Find (`hostile`).
6. **Tight shell.** Strict CSP (`script-src 'self'`), three Tauri permissions, navigation
   locked to the bundled page, `open_external` limited to `https://`, sign-ins encrypted
   with DPAPI, no telemetry, no network traffic unless an integration is connected.
7. **Recovery design.** Protected snapshots before risky saves, checksummed manifests,
   retention that never deletes the last good copy, generation counter against stale saves.
8. **The uncommitted activity-code fix works.** A W↔G swap now carries recurring blocks,
   calendar rules, app rules, goals, limits and day plans with it (`invariants.cjs` 8a–8d).
9. **Accessibility basics.** `lang` set, landmarks present, grid and gridcell roles, every
   visible button on the main pages has a name, text contrast 12:1 or better where measured.

## 6. Findings

Severity reflects impact on a user of a public release. "Confirmed" means reproduced with a
controlled input; "Supported risk" means the code path was read and a neighbouring test
supports it, but the failure itself was not produced; "Unverified" means reported earlier
and not re-checked.

### Medium

#### F-01 — A save that fails once is not tried again
- **Status:** Confirmed. **Fixed in 1.1.0** (see section 0).
- **Where:** `tauri/ui/app.js:537-577` (`persistPendingSave`, the `catch` at 573);
  `tauri/src-tauri/src/integrity.rs:804-809` (failed temp file kept as `.failed`).
- **What happens:** when a write fails, the page sets the sidebar label to "Save failed" and
  stops. No timer retries it, no toast or dialog appears, and the edit lives only in memory
  until the next edit or a normal Quit. Each failure also leaves two full copies of the
  tracker named `time-tracker.json.tmp-…​.failed` in the data folder; nothing removes them.
- **Evidence:** `runtime.cjs --only lockedsave`. Another process held the tracker file open
  for 7 s. During the lock: label "Save failed", `savePending` true, no toast, no dialog.
  Six seconds after the lock was released, with no new edit: still "Save failed", edit still
  not on disk. After one more edit: both edits saved. Two `.failed` files remained.
- **User impact:** a backup tool, sync client or virus scanner that briefly locks the file
  can leave the last edits of the day unsaved. A normal Quit catches this (it offers "Keep
  Chronus open"). A power cut, crash, or Windows restart while Chronus sits in the tray
  (see F-02) does not, and those edits are lost without notice.
- **Fix:** retry with backoff (for example 2 s, 5 s, 15 s, then every 30 s) while
  `savePending` is true; show a toast on the first failure; delete `.failed` files older
  than a day at startup.
- **Regression test:** extend `storage-generation.test.cjs` with a `Storage.save` that
  rejects twice then succeeds, asserting the edit is saved without a further edit.

#### F-02 — Nothing runs when Windows ends the session
- **Status:** Supported risk (code read; not executed, it needs a sign-out). **Fixed in 1.1.0**; tested with simulated session-end messages, not a real sign-out.
- **Where:** `tauri/src-tauri/src/lib.rs:1194-1230`. Only `WindowEvent::CloseRequested` is
  handled; there is no `RunEvent::ExitRequested` or session-end handler. Reported as L8 on
  Nov 8 and L4 on Nov 7; still open.
- **What happens:** Chronus normally lives in the tray. At sign-out, restart or shutdown the
  process is ended without the close handshake, so the final Drive or folder push does not
  run and any edit still pending (F-01) is dropped.
- **Evidence:** the kill test shows saved edits survive an abrupt end; the handshake that
  would save pending ones is only reachable from the window-close path.
- **User impact:** the other device misses the day's last sync until Chronus is opened
  again; combined with F-01, edits can be lost.
- **Fix:** on `RunEvent::ExitRequested` (and `WM_QUERYENDSESSION`), emit the same
  `app:prepare-close` and wait briefly for `app_close_ready`.
- **Regression test:** an e2e phase that posts `WM_QUERYENDSESSION` to an isolated instance
  after an edit and checks the file.

#### F-03 — "All Time" statistics count empty days before the first entry
- **Status:** Confirmed. **Fixed in 1.1.0**.
- **Where:** `tauri/ui/core.js:64` (`periodDays`: All Time starts at the first day in
  `s.days`, not the first day with anything logged); consumed by
  `tauri/ui/analysis.js:89` (coverage), `:16-24` (goal scaling) and the Overview page.
- **What happens:** the app creates empty days around today (a new profile starts on the
  first of last month). All Time treats them as tracked days.
- **Evidence:** `invariants.cjs` 7a/7b: 40 empty days then 5 fully logged days gives
  coverage 11.1 % (should be 100 %) and a 40 h/week goal scaled to 257.1 h (should be
  28.6 h). The smoke-test screenshot of a new tracker shows "0 days complete of 314" and a
  Productive goal of 672.9 h after one hour of use.
- **User impact:** coverage, complete-day counts, per-day averages and goal progress on
  All Time are understated, most of all for new users. Stored data is unaffected.
- **Fix:** start All Time at the first day that has a logged cell, mood or energy value
  (the mirror of `latestDate`).
- **Regression test:** the 7a check, moved into `tauri/tests/`.

#### F-10 — The end-to-end suites are not runnable or not run
- **Status:** Confirmed. **Fixed in 1.1.0** (e2e still runs locally only; CI runs unit, smoke and audit).
- **Where:** `tauri/tests/e2e.js:115` reads `../build/integration-runner.js`, a file that
  exists only in the old `chrono-app` folder; `.github/workflows/ci.yml` runs neither
  `ui-smoke.mjs` nor `e2e.js`; `ui-smoke.mjs:86` fails as the calendar year fills up (F-07);
  `README.md:30` lists the JS tests by name and omits `v103.test.cjs`.
- **Evidence:** section 4 above.
- **User impact:** none directly. For a release it means the only automated checks are unit
  tests; nothing exercises the built app, the save handshake, or the installer.
- **Fix:** copy the 37 integration checks into the repository or delete that phase; run
  `ui-smoke.mjs` in CI; fix F-07; change the README to `tauri/tests/*.test.cjs`.
- **Regression test:** CI itself.

#### F-12 — A new user starts with the owner's personal activity list and no introduction
- **Status:** Confirmed. **Fixed in 1.1.0**.
- **Where:** `tauri/ui/data/initial-data.json` (embedded by `lib.rs:32`); first-run path
  `app.js:3385-3387`.
- **What happens:** the first launch opens straight onto the Timeline with 31 activities
  including "Court / Legal", "Therapy / Doctors Appointments", "Politics / Election
  Coverage", "Golf", "Range / Practice Green / Chipping", with codes such as `9p`, `T/D`,
  `🏌️`. There is no explanation of what a cell is, where data is kept, or how to back up.
  The only guidance is one line at the bottom of the Activities panel.
- **Evidence:** `runtime-results.json` → `firstrun` (activity list, `dialog: null`,
  `toast: null`) and the first-run screenshot.
- **User impact:** a stranger sees someone else's life categories and must reverse-engineer
  the model. It also publishes the owner's personal taxonomy.
- **Fix:** ship a neutral starter set (about 10 activities in 5 groups) and a one-time,
  dismissible first-run card: what a cell is, drag then type or click, where the data lives,
  how to export. Existing users are unaffected because the starter file is only read when
  no tracker exists.
- **Regression test:** `starter-data.test.cjs` asserts the starter list has no personal
  entries and at most N activities; an e2e first-run check that the card shows once.

#### F-14 — Integrations in the title bar work only for the owner
- **Status:** Confirmed (presence and requirements); Supported risk (terms of service). **Things and MacroTrack gated in 1.1.0**; Google panels unchanged; whether the Things client should ship publicly is still undecided.
- **Where:** title-bar buttons "Toggle Things", "Toggle MacroTrack", "Toggle calendar"
  (`tauri/ui/index.html:29-31`); `tauri/crates/things-cloud` (an unofficial client
  for Cultured Code's sync service); `tauri/src-tauri/src/macrotrack.rs:25-29, 273` (reads
  `%APPDATA%\MacroTrack` and launches `%LOCALAPPDATA%\Programs\macrotrack\MacroTrack.exe`);
  `drive.rs:486-491` and `gcal.rs:567-569` (the user must paste their own Google OAuth
  client id and secret).
- **What happens:** every user sees three panel buttons. Things needs a Things Cloud
  account and talks to an undocumented API. MacroTrack is the owner's private app. Drive
  and Calendar need a Google Cloud project created by the user.
- **User impact:** ordinary users cannot use any of them, and an unofficial Things client
  can break without warning or conflict with that service's terms.
- **Fix:** for a public build, hide the Things and MacroTrack panels unless switched on in
  Settings, and either ship a verified Google OAuth client or label Drive and Calendar as
  advanced. Decide deliberately whether the Things client ships at all.
- **Regression test:** first-run e2e asserts which title-bar buttons are visible.

#### F-15 — Three dependencies have published security advisories
- **Status:** Confirmed (`cargo audit`, advisory database of 2026-11-10). **Fixed in 1.1.0**: 0 vulnerabilities.
- **Where:** `tauri/src-tauri/Cargo.lock` (534 packages).
  - `rustls-webpki 0.103.15`, RUSTSEC-2026-0382: certificate verification may accept
    distrusted intermediates. Used by every HTTPS call (`reqwest` → `rustls`): Google
    Drive, Google Calendar, Things Cloud. Fixed in 0.103.16.
  - `webpki-roots 1.0.9`, RUSTSEC-2026-0381: bundled roots allow trust in distrusted
    emSign intermediates. Same call paths. Fixed in 1.0.10.
  - `libsqlite3-sys 0.30.1`, RUSTSEC-2026-0459 (CVSS 6.8): a CVE in the bundled SQLite.
    Reached through `rusqlite 0.32.1` in `tauri/crates/things-sync` (the Things cache).
    Fixed in `libsqlite3-sys 0.39`.
  - Warnings: `glib`, `zbus_names`, `zvariant*` (Linux only, not in the Windows build),
    `proc-macro-error` (build time), `clipboard-win 5.4.1` and `async-executor 1.14.0`
    (yanked). Also still two `reqwest` versions.
- **User impact:** only when an integration is connected. The first two weaken the check
  that the app is really talking to Google or Things. The tracker itself makes no network
  calls.
- **Fix:** `cargo update -p rustls-webpki -p webpki-roots` (lock file only), raise
  `rusqlite` in `things-sync` to a release that pulls `libsqlite3-sys >= 0.39`, then run
  the tests. Add `cargo audit` to CI.
- **Regression test:** the CI `cargo audit` step.
- **Related, Low:** `platform.rs:13-14, 149`: the DPAPI "entropy" is a constant inside the
  exe, so it is obfuscation; the comment overstates it.

#### F-16 — Not ready to be published: unsigned, unlicensed, publisher undefined
- **Status:** Confirmed. **Partly fixed in 1.1.0**: publisher and copyright set; still unsigned and unlicensed.
- **Where:** `tauri/src-tauri/tauri.conf.json` (no publisher, copyright, licence or signing
  settings; `bundle.active: false`); `Cargo.toml:2-4` (package `chrono-app`, description
  "Chrono, a private half-hour time tracker…"); no `LICENSE` file; `README.md:44` ("The
  repository and downloads are private").
- **User impact:** an unsigned installer triggers Windows SmartScreen ("Windows protected
  your PC") and some antivirus warnings. Without a licence nobody else has the right to use
  the software. Add/Remove Programs would show a publisher derived from the bundle
  identifier.
- **Fix:** see the release checklist. Obtain a code-signing certificate (or Azure Trusted
  Signing), choose a licence and add it, set the real publisher name, write a short privacy
  statement (all data is local; integrations are opt-in).
- **Regression test:** the installer build script fails a "public" build when signing is
  not configured.

#### F-18 — What runs matches no commit
- **Status:** Confirmed. **Fixed for 1.1.0** (local commit, clean-tree build); not pushed or tagged.
- **Where:** `git status` (5 modified files, uncommitted); `git log origin/main..main`
  (commit `3054119` not pushed); `tauri/install.ps1:14` defaults to
  `target-release-2.4\release\Chrono.exe` while the README builds into `target\release`.
- **What happens:** the installed binary was built from a tree that is in no commit, the
  fixes for three High findings exist only as uncommitted edits with no JavaScript tests,
  and the install script can silently install a stale build.
- **User impact:** a release cannot be reproduced or traced to source.
- **Fix:** commit the fixes with tests for the two JS ones (the 8a–8d checks and the
  "6-8 dinner" cases), push, tag the release, and build releases only from a tag with one
  build command.
- **Regression test:** the release script refuses to build from a dirty tree.

### Low

#### F-04 — Quick log reads "slept 10-6" as 10 AM to 6 PM
- **Status:** Confirmed. Beta feature. **Fixed in 1.1.0**.
- **Where:** `tauri/ui/nl-log.js:95-97` (the "9-5, 11-1: morning to afternoon" branch does
  not look at the activity).
- **Evidence:** `invariants.cjs` 6s: "slept 10-6" → 10:00–18:00, "slept 10:30-6" →
  10:30–18:00, "sleep 9-5" → 09:00–17:00. "slept 11-7" is read correctly as overnight.
- **User impact:** eight hours of sleep land on the day's waking cells and overwrite them.
  The preview shows the times and Ctrl+Z undoes it.
- **Fix:** when the matched activity is in the Sleep group (or the verb is slept/nap),
  prefer the overnight reading. **Test:** add the three phrases to `v103.test.cjs`.

#### F-05 — Clock-change days are always 24 hours
- **Status:** Confirmed (design limit).
- **Where:** the 48-cell day (`core.js:2`, `integrity.rs:13`).
- **What happens:** the 23-hour day in spring has two cells for an hour that did not exist;
  the 25-hour day in autumn has one hour's cells standing for two hours.
- **User impact:** at most one hour a year over- or under-counted, twice. Totals stay
  consistent with each other.
- **Fix:** none recommended; document it. **Test:** `invariants.cjs` 4e records it.

#### F-06 — Cells with an undefined code count in the total but in no group
- **Status:** Confirmed.
- **Where:** `tauri/ui/analysis.js:65-80`; `integrity.rs:276-278` (unknown primary codes
  only warn).
- **Evidence:** `invariants.cjs` 2a/2b: total 2 h, groups add up to 1 h.
- **User impact:** Overview totals and the group breakdown disagree when history contains a
  code that is no longer an activity (possible after importing an older file or choosing
  "Keep past cells" in an earlier version). `orphanCodes` in `activity-safety.js` can find
  them, but nothing surfaces it on the Overview.
- **Fix:** show an "Unassigned" group for such cells. **Test:** the 2b check.

#### F-07 — The Overview "Every day" chart overflows on long ranges
- **Status:** Confirmed. **Fixed in 1.1.0**.
- **Where:** `.ovd-bars` in the Overview (`tauri/ui/app.js`, `styles/app.css`);
  `tauri/tests/ui-smoke.mjs:86`.
- **Evidence:** smoke test "overview all time fits" fails at 314 days in a 1440-px window;
  with five years of data the chart switches to 61 monthly bars and fits, so the overflow is limited to ranges just under that switch.
- **User impact:** cosmetic; the chart needs sideways scrolling for long histories.
- **Fix:** group bars by week or month above a day count. **Test:** the existing smoke
  step, run with a fixed "today".

#### F-09 — If the older history fails to load, statistics are silently partial
- **Status:** Supported risk.
- **Where:** `tauri/ui/app.js:290-332` (`loadOlderHistory`; the `catch` at 322 returns
  false and nothing retries or tells the user).
- **What happens:** the page keeps only days from the first of last month. Month, Insights
  and All Time then describe a fraction of the history with no sign that anything is
  missing. Renames, removals and CSV are protected (`requireFullHistory` asks again and
  refuses if it cannot load). Saves are safe: Rust fills in the days the page lacks.
- **Fix:** retry once after a few seconds and show "Older days could not be loaded" on
  pages that need them. **Test:** unit test with a `loadHistory` that rejects.

#### F-11 — One 274 KB global script couples everything
- **Status:** Confirmed. Reported as M3 on Nov 7 and Nov 8.
- **Where:** `tauri/ui/app.js` (3,388 lines, lines up to 3,500 characters); add-on modules
  reach into it through `typeof x === 'function'` checks.
- **Consequence already seen:** the activity-rename bug (Nov 8 H1) existed because six
  modules each kept their own references to activity codes.
- **Fix:** no rewrite. Add one "activity codes changed" hook, one shared `util.js`, and
  format `app.js` once so diffs are reviewable. **Test:** existing suites.

#### F-13 — Small accessibility gaps
- **Status:** Confirmed.
- **Where:** grid cells (`role="gridcell"`, `tabindex="-1"`, no `aria-label`); Settings
  switches `#compact-nav`, `#quick-log-hotkey`, `#gap-nudge` have no programmatic label;
  the Minimize, Zoom and Close buttons show no focus ring.
- **Evidence:** `runtime-results.json` → `a11y`.
- **User impact:** a screen reader announces cells without their time or activity.
- **Fix:** give each cell a label such as "Tue 10 Nov, 9:30 AM, Reading"; associate the
  three switches with their text; add `:focus-visible` to the window buttons.

#### F-17 — Earlier findings not re-verified here
- **Status:** Unverified in this pass (they need the owner's live profile, a second
  device, or specific window sizes). From the Nov 8 audit: H4 (no visible warning when
  Drive is signed out), M6 (away banner covers the footer), M7 (mood 0 on old days),
  L1–L4, L6, L7, L13–L15. One was re-checked by reading the code and is still present:
  M1, the folder-sync conflict dialog is titled "Google Drive sync" with the button "Use
  Google Drive version" (`lib.rs:922`).

## 7. Performance (measured)

One PC (Windows 11 Pro, the owner's machine), release build, isolated profiles, machine
otherwise idle. Reproduce with `node docs/audits/v1-evidence/runtime.cjs --only large,firstrun`.

| Measure | New profile | 5 years, every day full (1,826 days, 2.06 MB file) |
|---|---|---|
| Process start to "page ready" (startup.log) | 1.44 s | 1.58 s |
| Switch to Timeline / Month / Range / Overview | not measured | 6 / 47 / 70 / 77 ms |
| Switch to Insights | not measured | 553 ms |
| Overview with All Time | not measured | 253 ms |
| `JSON.stringify` of the whole tracker | not measured | 11 ms |
| Edit until the label says "Saved" | not measured | 0.8 – 1.3 s |
| Rust save (validate, snapshot, write, fsync, read back) | not measured | 363 – 568 ms |
| Longest main-thread stall while saving | not measured | 61 ms |
| Memory, Chronus + its WebView2 processes | not measured | 669 MB working set, 7 processes |
| Program size | 18.4 MB exe | same |

What this says:
- **Startup and navigation are fast** and stay fast with five years of data. The page
  opens on recent days and loads the rest afterwards, which is why startup barely moves.
- **Saving scales with the whole history.** Every edit rewrites the full file. At five
  years that is about 0.4 s of background work per edit and about a second before "Saved"
  shows. Typing is not blocked (stalls stay near 60 ms). It is acceptable for 1.0; a
  per-year or per-month file layout would remove the growth if it ever matters.
- **Insights is the slowest page** at half a second on five years. Not a problem today.
- **Memory** is dominated by WebView2. The figure is a single reading, not a profile.
- Under heavy CPU load (two Rust compiles running) first-run window creation took 10.6 s,
  and the e2e launcher's 15-second limit was exceeded once. That is a property of the
  load, not of Chronus, but the fallback that shows the window after 4 s
  (`lib.rs:1046-1052`) is worth keeping.

Hypothetical optimisations I did not measure a need for: incremental saves, virtualised
grids, moving statistics off the main thread.

## 8. Release-blocking problems

For a **public** 1.0 these must be resolved first:

1. **F-16** Code signing, licence, publisher name, privacy statement.
2. **F-12** Neutral starter activities and a first-run introduction.
3. **F-14** Decide what happens to the Things, MacroTrack and Google panels for other people.
4. **F-01** Retry failed saves (with **F-02** as its companion).
5. **F-15** Update the three dependencies with advisories.
6. **F-18** Commit, push and tag; build the release from the tag.

Not blocking a private or friends-and-family release candidate: everything else.

## 9. Recommended improvements

F-03 (All Time), F-10 (tests in CI), F-04 (sleep phrases), F-07 (chart), F-09 (history load
notice), F-13 (cell labels), F-06 (Unassigned group), plus the open Nov 8 items H4, M1, M6.

## 10. Remediation roadmap

**Before any public release**
1. Commit the working tree with tests; push; tag (F-18).
2. Retry failed saves and handle session end (F-01, F-02).
2a. `cargo update -p rustls-webpki -p webpki-roots`; raise `rusqlite`; add `cargo audit` to CI (F-15).
3. Replace the starter data and add the first-run card (F-12).
4. Gate the owner-only integrations (F-14).
5. Choose a licence, set the publisher, get a signing certificate, sign installer and exe (F-16).
6. Run the installer test plan again on a clean Windows 10 and Windows 11 machine.

**Meaningful improvements (next minor version)**
7. All Time starts at the first logged day (F-03).
8. `ui-smoke.mjs` and a first-run e2e in CI; repair or remove the integration phase (F-10).
9. Drive signed-out warning and folder-sync dialog wording (Nov 8 H4, M1).
10. Sleep phrases in quick log (F-04); history-load notice (F-09); cell labels (F-13).
11. Signed auto-update (see the installer README, "Updates").

**Optional**
12. Unassigned group on the Overview (F-06); weekly bars on long ranges (F-07).
13. One code-change hook and a shared util module; format `app.js` (F-11).
14. Remove the retired Electron tree from the default branch; replace `tauri/AGENTS.md`.

## 11. Limitations of this audit

- The live profile was not inspected, so nothing here speaks to the owner's actual data.
- Google Drive, Calendar, Things and MacroTrack were not exercised against real services.
- `app.js` was read in the save, load, close, history and settings-save paths and searched
  elsewhere; it was not read line by line.
- Windows 10, high-DPI scaling, a screen reader and a clean machine were not available.
- Timing figures come from one PC and were taken while it was otherwise idle; they are
  indicative, not benchmarks.
