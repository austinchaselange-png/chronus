# Audit of the installed Chronus, 2026-12-27

Brief: [chronus-installed-audit-prompt-2026-12-27.md](chronus-installed-audit-prompt-2026-12-27.md).
Target: the running copy, `Chrono.exe` 1.2.2 built 2026-12-14 (SHA-256 `11ce07e5…f93d1`).
**This repository is public, so personal activity, sleep and mood figures are left out of this file.**

Evidence labels: **Reproduced** (ran it) · **Field** (the app's own files show it) · **Code** (exact
code, checked that nothing else handles it). Paths are relative to `tauri/` in the installed source.

## 1. Verdict

Chronus is dependable: 29 runs since Dec 3 with no crash or unclean exit, a structurally clean
tracker, 143 of 143 recovery points intact, and totals that match an independent recount exactly.
The real risks are around it: a nearly full disk that Chronus never mentions, one sync path that
can overwrite the other PC's entries, and an installed build that isn't in git.

Do first:
1. Free disk space, then fix **I-01** (say why a save or sync failed, and warn before the disk is full).
2. Fix **I-02** (never overwrite a sync copy that couldn't be read).
3. Commit the redesign and get CI green (**I-04**, **I-05**).

## 2. Findings

### High

**I-01 · The disk is 97–98% full, and Chronus doesn't warn or say why things fail.** Field + Code.
Folder sync failed 43 times in December, 42 of them with "not enough space on the disk", in stretches
of up to 2 h 40 min. Nothing in Rust or the page checks free space. The sidebar stays quiet until
changes have been uncopied for a day. If the tracker itself can't be saved, the page discards the
error (`ui/app.js`, `persistPendingSave`) and says only "Could not save. Chronus will keep trying",
and `commands/store.rs` logs nothing, so failed saves can't be found afterwards either.
*Fix (S):* log every failed save with its error; put the reason in the notice; check free space at
start and hourly and warn under about 2 GB.

**I-02 · A sync copy that can't be read is treated as missing and overwritten.** Reproduced.
`folder_sync.rs`: `let read = std::fs::read(&file).ok()` turns any read error into "no file", and the
next lines push this PC's tracker. `push` guards against changes by reading again, which fails the
same way, so the guard passes. In the test, the other PC's entry was gone and sync reported "pushed".
The sync folder is a streamed cloud drive and two PCs were syncing through it on Dec 5–11, so an
offline placeholder or a scanner's lock is enough. The other PC then pulls the older version; its
entries survive only as a recovery point there.
*Fix (S):* only `ErrorKind::NotFound` means missing; any other error is a failed sync that retries.

### Medium

**I-03 · A recovery point that can't be written blocks the save itself.** Reproduced.
`repository.rs` `save`: `self.snapshot_bytes(…)?` runs before the tracker is written. With the
recovery folder blocked, the edit was refused though the tracker was writable. Refusing is right for
imports, restores and large edits, but not for a routine edit.
*Fix (S–M):* for routine saves, save anyway, log it, and show "recovery points aren't being made".

**I-04 · The installed build isn't in git and can't be told apart from the one that is.** Field.
It is 1.2.2 plus the desk redesign (5 changed UI files, 3 new ones, a test), built from a scratch
folder without git, so it logs `commit=unknown`. The repository's own build is also "1.2.2". Running
`install.ps1` from the repository would silently remove the redesign. Windows still lists 1.2.1,
because the redesign's installer skipped the step that updates it. The source is safe: a zip on Google
Drive matches the installed source file for file.
*Fix (S):* commit the redesign as 1.2.3, rebuild from that commit, install with `install.ps1`.

**I-05 · CI has been red since Dec 5, so no test has run on GitHub since.** Reproduced.
Prettier fails on `tests/assistant-link.test.cjs`, and that step comes before every test. The redesign
adds three more unformatted files. Once that passes, the advisory step will fail too (I-06; the `zbus`
advisory is Linux-only and needs adding to the ignore list). Also, GitHub's `chronus-1.2` holds one
snapshot commit where this PC has 14, with identical content, so the next push will be rejected.
*Fix (S):* `npm run format`, update the lockfiles, then choose one history (keep the 14 commits).

**I-06 · A crafted JSON file can crash Chronus (RUSTSEC-2026-0650).** Reproduced on the library.
`serde_json` 1.0.154 with `raw_value`, which Tauri turns on, overflows the stack on a 9 KB payload in
a release build. Chronus parses JSON from the sync folder, Google Calendar and Things Cloud, and a
crash there would repeat at each sync. It needs someone able to write to one of those, so it is
unlikely. Two related advisories (0649, 0659) don't match how Chronus uses the library.
*Fix (S):* `cargo update -p serde_json` (1.0.157 or later) in all three crates.

**I-07 · A "Google Drive sync is off" dialog opens at every launch, and it's misleading.** Field + Code.
The saved Drive state (sign-in lost Nov 7) makes `needsReconnect` true each start, and
`setDriveStatus` shows the dialog once per launch. It says the tracker "hasn't synced since November
7", though folder sync is current. The only choices are Later and Open Sync Settings.
*Workaround now:* Settings › Sync › disconnect Google Drive. *Fix (S):* stay quiet while folder sync
is healthy, and add "Don't use Google Drive".

**I-08 · Google Calendar on the Timeline goes stale without a word.** Field (inferred) + Code.
The calendar cache was last written Dec 21, and its account file changed five minutes later. Later
launches should have refreshed it, so the sign-in was most likely lost then (Google ends sign-ins
after 7 days for an app in "Testing"). Drive has a notice for this; Calendar only says so inside its
own panel and Settings. Separately, with the panel closed `timeline-events.js` loads each month once
per launch, so new events don't appear in a session that stays open for days.
*Fix (S):* the same notice as Drive, a refresh every 15 minutes while the Timeline shows events, and
publish the Google OAuth client so sign-ins stop expiring weekly.

**I-09 · Open Desk hides every warning.** Reproduced. No sign that this layout is in use on this PC.
The layout sets `.sidebar { display: none }`. "Save failed — retrying", the "only on this PC" warning,
the unlogged-time prompt and the day summary all live there. Only a brief first notice remains, and
screen readers get no status at all.
*Fix (S):* move the save and sync status into the title bar, or remove the layout.

### Low

| ID | Evidence | What | Fix |
|---|---|---|---|
| I-10 | Reproduced | The new dial replaced the hours logged today, which are now only read by screen readers. Hiding the Today tile leaves the dial on screen. | Show the hours; hide the dial with its tile (`shell.js` `renderGlance`) |
| I-11 | Reproduced | In Open Desk, pages are cut off behind a thin scroll bar in narrower windows or at 130% text (61–343 px hidden). | An overflow menu |
| I-12 | Field | 636 of 959 log lines are power and sleep notices, while failed saves log nothing. | One line per sleep; drop battery changes |
| I-13 | Code | A recovery point cut short by a full disk leaves a partial file with no manifest, which retention never removes. | Delete it when the write fails (`snapshot_bytes`) |
| I-14 | Field | `summary.md` counts the half-hour in progress: at 11:05 PM it said 23.5 h logged. | Say "through 11:30 PM", or leave the current one out |
| I-15 | Code | Prototype numbers show in the app: "23 Signature Desk", "31 Open Desk". | Drop the numbers |
| I-16 | Field | About 2.8 GB of build output can go: `beta-target` 2.2 GB, `things-sync/target` 359 MB, `upgrade-test` 220 MB. Commit the redesign first (I-04). | Delete after I-04 |
| I-17 | Field | Seven install backups hold readable trackers, and another local account group (`CodexSandboxUsers`) can read them and the live data folder. Sign-ins in them are encrypted. | Remove old backups; review that group's access |
| I-18 | Field | One start (Dec 13) took about a minute to show a window, and Chronus was launched twice more meanwhile. | Show a window sooner when the page is slow |

## 3. Outcome in 1.2.3

| Issue | Status |
|---|---|
| I-01 | Fixed. Warning under 2 GB free (checked at start, hourly and after a failure), the reason in the save notice, failed saves in the log |
| I-02 | Fixed. A copy that can't be read is a failed sync that retries, never "missing" |
| I-03 | Fixed. Everyday edits are saved and a notice says recovery points aren't being made; imports, pulls and large edits still need one first |
| I-04 | Fixed. The redesign is committed, and 1.2.3 was built from commit `d0c4bdbe` and installed on 2026-12-31. (Correction: Windows does not list 1.2.1. That entry was in the audit tool's private view of the registry; the real one has no Chronus entry, so Settings › Apps can't uninstall it) |
| I-05 | Fixed. Formatting, lockfiles and the ignore list; every check passes on GitHub again, and both histories are joined |
| I-06 | Fixed. `serde_json` 1.0.158 in all three crates (and `serde` 1.0.230; 1.0.229 was withdrawn) |
| I-07 | Fixed. No dialog while folder sync has a current copy; "Don't Use Google Drive" added. (The workaround in I-07 above was wrong: a signed-out Drive had no Disconnect button) |
| I-08 | Fixed in the app: a notice, and a refresh every 15 minutes. Publishing the Google OAuth client is the owner's step |
| I-09 | Fixed. Save state, the most urgent warning and the unlogged-time prompt are in Open Desk's title bar |
| I-10 | Fixed. Hours are shown under the dial, and the dial goes with its tile |
| I-11 | Fixed. A More menu holds the pages that don't fit |
| I-12 | Fixed. One line per sleep, none for the battery |
| I-13 | Fixed. A recovery point that fails part-way is removed |
| I-14 | Fixed. The summary says when the half-hour in progress is counted |
| I-15 | Fixed |
| I-16 | Done. Old build output removed |
| I-17 | Open: deleting backups and changing folder access need the owner's word |
| I-18 | Eased. Windows itself took 46 s to create the web view, which Chronus can't shorten; after 4 s a notification says it is starting |

## 4. Known issues from Dec 5, re-checked

The code behind all 17 is unchanged in the installed build. What real use changes:

- **SY-1, SY-2, SY-4** (Drive reconnect, passphrase change): dormant. Drive is disconnected and
  encryption is off. Fix SY-2 before turning encryption on.
- **SY-3** (two PCs with different encryption settings): matters more than rated, as two PCs are used.
- **DT-01** (month and year goal targets): dormant; the goals in use are weekly.
- **IU-01** (update replays a command): still latent; no releases are published.
- **IU-03, IU-04** (installer backup gaps, outdated installer notes): still there.
- **IS3** (no backoff for Things): not seen in the field; Things was in sync at the time of the audit.

## 5. Improvements, best value first

| # | Improvement | Effort | Covers |
|---|---|---|---|
| 1 | Disk-space warning, reasons in notices, failed saves in the log | S | I-01, I-12 |
| 2 | Tell unreadable from missing in folder sync | S | I-02 |
| 3 | Release 1.2.3 from git: redesign in, CI green, build visible in About | S | I-04, I-05, I-06 |
| 4 | Quiet Drive dialog; honest Calendar notice and refresh | S | I-07, I-08 |
| 5 | Routine saves survive a broken recovery folder | S–M | I-03, I-13 |
| 6 | Encrypt the Google Drive copy (it is plain JSON with notes and moods today) | M, after SY-2 | privacy |
| 7 | A test that syncs two profiles through one folder, with read and write failures | M | I-02, SY-3 |
| 8 | Retire one desk layout, then merge the desk sheets into the main ones (17 sheets, 16,900 lines) | M | I-09, I-11 |
| 9 | Split `app.js` (7,300 lines) by page as each page is next changed | L, gradual | upkeep |

Size is not a problem yet: with five years of history the tracker is 2.8 MB and the slowest step,
loading, takes about half a second.

## 6. New features

1. **Goals that add groups together** (M). Each goal covers one group, so related work filed under two
   groups can never count toward one target. Let a goal hold a list of groups. Touches `core.js`,
   `shell.js`, `goal-history.js`, `review-view.js`, `settings-view.js`, `assistant-link.js`, and the
   goal key in `merge.rs`.
2. **Catch-up mode** (M). One key steps through today's gaps, oldest first, with five ranked choices on
   1–5. Entries are usually made hours later, and more than half of all blocks are one half-hour. Tested
   on real history: the right activity is in the top five 70% of the time, and first only 30%.
3. **Restore chosen days** (M). Bring back a date range from a recovery point without touching newer
   days. Today a restore replaces the whole tracker. `merge.rs` and the compare view do most of it.
4. **Exam preparation view** (M). Link an exam in Upcoming to activities and
   show hours logged toward it, days left and the pace needed.
5. **"From your other PC" receipt** (S). After a pull, list what arrived ("5 entries, 2.5 h") with a
   link to the days. It makes two-PC use easy to trust.

Not worth building: automatic logging (first guess right only 30% of the time), 15-minute cells (the
48-slot day is built into every file, and second activities already cover it), more layouts, more
assistant commands (none used since Dec 5), and more Google Drive API work while folder sync does the job.

## 7. What passed

| Check, on the installed source | Result |
|---|---|
| JavaScript unit tests | 188 of 188 |
| Page smoke test, Signature Desk (repository version as baseline) | 93 of 93 (93 of 93) |
| New Year, both 2027 clock changes, 90 days open | 6 of 6 |
| Rust tests: app, Things Cloud, Things sync | 119 (1 ignored), 36, 25 |
| ESLint | clean |
| Recovery points: open, parse, match checksum | 143 of 143 |
| Tracker: dates, gaps, lengths, unknown codes, orphans | clean |
| Tracker, sync base and Google Drive copy | identical |
| This week's totals against a recount from raw cells | identical |
| Median start-up; memory after a day and a half | 1.2 s; 50 MB private (main process) |

**Disproved:** a leaked Google secret (placeholder text) · 14 commits only on this PC (GitHub has the
same content) · the redesign existing in one place (the Drive zip matches) · sync pulls losing entries
(9 pulls, none lost) · unclean exits (a mistake in my first log parse) · a stale clock on the dial (it
redraws every 30 s).

**Not tested:** clicking through the live app, a real shutdown or power cut, live Google and Things
accounts, the installer, the other PC, Clippy, and the native end-to-end tests. The two layouts were
checked in headless Edge with sample data. The app, its data and both source trees were only read.
