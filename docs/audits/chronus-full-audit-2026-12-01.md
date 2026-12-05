# Chronus full audit, 2026-12-01

An audit of 1.1.3 (`d0628b4`, branch `audit/2026-11-27`), with the running app's own files
read (never written) to check the code against the field, and the fixes and features that
followed on `chronus-1.2`.

## 1. Summary

The code was in good shape: every check passed (126 JavaScript tests, 92 Rust tests,
clippy, rustfmt, ESLint, Prettier). B-02 and B-03 held in the field: 472 recovery points
compressed (863 MB → 13 MB) and the tracker went from 1.97 MB to 397 KB. B-04 worked too,
which is how C-01 was found: **the B-01 fix didn't hold on 1.1.3.**

| ID | Sev | Finding | Fixed |
|---|---|---|---|
| C-01 | High | Session end: on 2026-11-30 the page saved and its folder push failed within 171 ms, yet Rust logged "page did not answer after 4509 ms". The time budget wasn't the cause. | The page now only saves at a session end (no pushes; sync catches up at the next start). The save is marked `sessionEnd` and Rust counts it as the answer once it is on disk, even if the page's reply never arrives, and skips the large-edit question then. Each step is logged (`page: session end: … after N ms`). |
| C-02 | Medium | Plain-English quick log: "tomorrow 9-11 gym" logged today; "next monday" went to last Monday; "sat exam" jumped to Saturday; "drove" didn't meet "Driving". | Tomorrow, next/this/last weekday and written dates (Dec 3, 12/3, 2026-12-03, 3rd of December); "sat"/"sun" are days only before a time; stems meet across "-ing" and irregular verbs. |
| C-03 | Medium | Sync merge: every Beta setting (app rules, limits, reminders) was one preference, and both changed kept this PC's without saying so. Projects, recurring blocks, calendar rules and goals merged as one block each. | Settings merge per key all the way down: rule lists as sets, goal targets one by one. Projects, recurring blocks and day tags merge per item like activities. A setting changed differently on both sides keeps this PC's and is logged. |
| C-04 | Low | 65 `typeof fn === 'function'` hooks into app.js, and one module replaced an app.js function (how B-01 hid): a rename silently turned a feature off. | `hooks.test.cjs` fails if any guarded name isn't declared, or if a module replaces an app.js function. The folder push registers through `addBeforeQuitPush`. |
| C-05 | Low | Overview's long-range weeks always started on Monday; four separate week-start calculations. | One `weekdayOffset` for Overview, the year heatmap and Weekly Review. |
| C-06 | Low | The Things client presents itself as Things for Mac on an undocumented API. | Said in the README's Privacy section and in the code. |
| C-07 | Low | The sample calendar used a real first name and school. | Neutral names. |
| C-08 | Low | README said 1.1.2; the 1.1.3 fixes existed only on the audit branch. | README updated. Merging and tagging are the owner's step. |

All eleven still open from 2026-11-27 are fixed:

| ID | Fix |
|---|---|
| B-05 | Saves, state files and manifests rename with `MoveFileExW(MOVEFILE_REPLACE_EXISTING \| MOVEFILE_WRITE_THROUGH)`. |
| B-06 | The MacroTrack lock recovers from a panic (`lock_ok`). |
| B-07 | A refused save names what replaced the tracker (Google Drive, the sync folder, a restore), and so does a pull. |
| B-08 | Folder sync removes its own temp files older than ten minutes from the sync folder. |
| B-09 | Drive's fallback search takes the oldest-created file, as duplicate settling does. |
| B-10 | The recovery prompt verifies points newest first and stops at the first good one. |
| B-11 | `install.ps1` updates the uninstall entry's `DisplayVersion`. |
| B-12 | chrono is replaced by jiff in all three crates (`src/time.rs`, `things_cloud::dates`). It stays in Cargo.lock only as serde_with's optional dependency, never compiled; CI fails if it is compiled again, and `cargo audit` now denies warnings. |
| B-13 | CI actions are pinned to commits and cargo-audit to 0.23.0. |
| B-14 | The DPAPI comment says what it protects; the README says the Things password is stored, encrypted for the Windows account. |
| B-15 | The audit brief's install path, stylesheet list and report folder are current. |

## 2. Features added (1.2.0)

- **Sync health.** Settings › Sync › Off-PC copy says whether the latest changes are in
  Google Drive or the sync folder, and since when. Over a day behind: a sidebar note and a
  daily notification.
- **Encrypted sync copies.** A passphrase seals the copy in Drive and in the sync folder
  (Argon2id key, XChaCha20-Poly1305). Kept DPAPI-encrypted on each PC; a new passphrase must
  open the copy already in the folder; turning it on or off rewrites the copy.
- **Day tags.** Sick, Travel, Vacation or your own, from the cell menu; dots on the
  Timeline. Tags set to leave days out keep them out of averages, goals (targets shrink to
  the days that count) and streaks (which step over them). Insights tests tagged days for
  mood and energy like any other factor.
- **Goals per day, week, month or year**, everywhere goals show, and **comparisons with the
  same period last year** in Weekly Review (week, month, year).
- **24-hour clock** (Settings › General › Time format: System, 12-hour, 24-hour).
- **Ctrl+K actions**: quick log, log an activity now, go to a date, focus timer, export,
  CSV, sync, recovery point, appearance, panels, check for updates, data folder.
- **Reminder buttons**: the unlogged-time notification offers the three most recent
  activities; a click logs the empty hours without opening Chronus.
- **In-app updates**: Tauri's updater with a signed, version-bound `latest.json`
  (`build-installer.ps1` writes it). See INSTALLER-README › Updates.

## 3. Test results

| Check | Result |
|---|---|
| `npm test` | 143 / 143 |
| ESLint, Prettier, `node --check` on every UI script | clean |
| `npm run smoke` (headless Edge) | 85 / 85, with new checks for day tags, Ctrl+K actions and the 24-hour clock |
| `cargo test --lib` (app) | 104 pass, 1 ignored (needs a real Things cache) |
| `cargo test` things-cloud / things-sync | 36 / 36, 25 / 25 |
| `cargo clippy --all-targets --features parity-tool -D warnings`, `cargo fmt --check` | clean |
| `cargo audit --deny warnings` as CI runs it | clean on all three crates |

## 4. Not tested

- **A real sign-out or shutdown** for C-01: it needs a real session end. The next one is
  logged step by step, so `startup.log` will show whether the page's final save answered.
- **Encryption, sync health and the merge against real Google Drive**: tested with folder
  sync and unit tests; no Google sign-in was used.
- **Reminder buttons and in-app updates on the installed app**: they need an installed
  build (the toast app id) and a public update address. The update signing was checked
  with the CLI (`--app-version` binds the version).
- **Hands-on use of the new UI in the real window.** The smoke test covers it in Edge.

## 5. Changes made while testing

- The running app's `startup.log`, `startup.prev.log` and recovery folder were read, never
  written.
- The update signing key pair was made in `%USERPROFILE%\.tauri\` (outside the repository).
- The Rust build cache this session created (`tauri/src-tauri/target`, ignored by git) was
  cleared once when the disk filled up.
