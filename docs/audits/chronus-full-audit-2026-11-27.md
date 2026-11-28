# Chronus full audit, 2026-11-27

An audit of the code at `1ef8a45` (`main`, tagged `v1.1.2` plus one docs commit). The installed
build is the same code: `startup.log` reports `chrono=1.1.2 commit=c48bd022`, the `v1.1.2` merge.
Scope follows `chronus-full-audit-prompt.md`, raised to a release-review bar:

- every finding names its evidence (**Reproduced**, **Field** for the running app's own files, or **Code**);
- the toolchain ran in full, including `cargo audit` on all three crates and a restriction-lint clippy pass;
- the real data folder was read (never written) to check the code's claims against three days of real use.

**This is an audit, not a fix pass.** No code was changed while auditing. The fixes below came
afterwards, on the same branch.

### Status: B-01 to B-04 fixed on `audit/2026-11-27` (not released yet)

| ID | Fix | Test |
|---|---|---|
| B-01 | `flushDriveBeforeClose(limitMs)` is now the whole budget for the pushes before closing. The sync-extras.js wrapper takes it, and gives the folder push only the time Drive's push left. At sign-out the page answers within 3.5 s of being asked, pushes included. The save itself is never cut short. Quit gives both pushes one 8 s budget instead of 8 s each. | `session-end.test.cjs`: three tests run app.js's and sync-extras.js's real code on a fake clock. They fail on the old code. |
| B-02 | New recovery points are `revision-….json.gz`: gzip-compressed, with `checksum` and `fileSize` still describing the tracker bytes. At start, a background pass compresses the plain points older builds wrote, one per lock. A point is replaced only by a copy that decompresses to its checksum, and a pass cut short at any step is finished or started again next time. Points without a manifest, or that no longer match it, are left as they are. Older builds ignore `.json.gz`, so a downgrade neither lists nor deletes them. | Rust `new_recovery_points_are_stored_compressed_and_restore_as_before`, `plain_points_from_older_builds_are_compressed_in_place`, `a_compression_cut_short_is_finished_or_started_again`, plus every earlier recovery test, now on compressed points |
| B-03 | Each save drops the days after today that hold nothing (`drop_empty_days_after`). A plan, a mood of 0 or an unknown field keeps a day. The tracker, the folder-sync copy and the sync bases are written compact. Exports and conflict copies stay pretty-printed. | Rust `only_empty_days_after_today_are_dropped`, `dropping_the_padding_is_not_a_change` (the first save after updating doesn't ask or protect anything), `the_tracker_is_written_compact_and_exports_stay_readable` |
| B-04 | If the page doesn't answer, the session end logs `exit: windows ended the session before the page finished saving`, and RunEvent::Exit no longer adds `exit: clean` after it. The next launch logs that the previous run was ended by Windows before the page finished saving. | Rust `a_session_end_the_page_did_not_answer_is_not_clean` (the 2026-11-27 log as written) |

After these, `npm test` passes 126 / 126 and the Rust app passes 92 tests (1 ignored). Clippy,
rustfmt, ESLint and Prettier are clean. On the owner's PC, the first launch of a build with
these fixes compresses the 478 existing recovery points (about 863 MB) in the background, and
its first save drops the roughly 320 empty days after today. Not yet verified on a real build or a real
sign-out.

## 1. Summary

| Severity | Count |
|---|---|
| Critical | 0 |
| High | 1 |
| Medium | 1 |
| Low | 13 |

Worst first:

1. **High (B-01):** with folder sync on, the sign-out and shutdown save overruns Windows' 4.5 s wait. This morning's shutdown logged "page did not answer after 4509 ms". Reproduced at 8,014 ms.
2. **Medium (B-02):** the recovery folder is 863 MB (478 copies of a 2 MB file that gzips to 23 KB). It will still grow to about 1 GB a year after the A-03 protections lapse.
3. **Low (B-03):** the tracker is mostly padding. 429 of its 662 days are empty, 331 are in the future (up to 2027-10-24), and it is pretty-printed, 2.6× its compact size.
4. **Low (B-04):** that timed-out shutdown was still logged `exit: clean`, so the next launch didn't flag it.
5. **Low (B-05):** a save isn't durable across a power cut. The final rename isn't flushed, so the last saves can roll back. The file is never left half-written.

**For the owner (not bugs):**

- **Google Drive (API) sync** has been off since **Nov 7** (21 days). The app now says so (A-01 fixed). The off-PC copy is coming from **folder sync** instead: `G:\My Drive\Chronus\chronus-tracker.json`, last pushed Nov 28 04:37 UTC. Either reconnect Drive (after publishing the OAuth client, A-02) or disconnect it, so the warning stops.
- **Google Calendar** was last refreshed Nov 9–11 and still needs connecting again.

**Good news from the field:** the A-03 fix holds. No protected recovery points were created
Nov 26–28, against 2–7 a day before. 1.1.2 ran two days through sleep and wake and power
changes without a crash.

## 2. Issues

| ID | Sev | Area | What's wrong | Steps / evidence | Where | Fix (one line) |
|---|---|---|---|---|---|---|
| B-01 | High | Data safety, sync | At sign-out or shutdown, `saveBeforeSessionEnd` asks for a short push, `flushDriveBeforeClose(2500)`. But `sync-extras.js` replaces `flushDriveBeforeClose` with a wrapper that takes **no arguments**. It calls the Drive push with its 8 s default, then races the folder push against a second 8 s timer. Rust waits only 4.5 s (`SESSION_END_WAIT`), so a slow folder push leaves the page unanswered. A slow push is likely at shutdown, when Drive for desktop is closing too and `G:` is going away. The local save runs first, so the tracker itself is probably safe. What's lost is the push to the folder, the page's report and, through B-04, the record that it failed. With Drive also connected, the worst case is 16 s. | **Field:** `startup.prev.log`, 2026-11-27 08:58:47 → 08:58:52 UTC: "asking the page to save", "folder sync failed: … isn't available", "page did not answer after 4509 ms". The log fits this cause, but I couldn't confirm which step hung. **Reproduced:** app.js's real `saveBeforeSessionEnd` and `flushDriveBeforeClose` with sync-extras.js's real wrapper, folder push hanging: the page answers after **8,014 ms**. `session-end.test.cjs` doesn't load sync-extras.js, and the release checklist's session-end check ran without folder sync. | `tauri/ui/sync-extras.js:117-126`; `tauri/ui/app.js:6822`, `:6843`; `tauri/src-tauri/src/session_end.rs:18` | Make the wrapper take `limitMs` and split one budget (under 4.5 s) between Drive and folder. Load sync-extras.js in the session-end test. |
| B-02 | Medium | Disk | Recovery folder: **863 MB, 478 points**. Each point is a byte-for-byte copy of the 1.97 MB pretty-printed tracker. The 287 protected `bulk-edit` points made before the A-03 fix lapse by about Dec 24. Even without protection, retention keeps roughly one copy a day for a year, one an hour for a week and one per 15 minutes for a day. That is about 500 copies, so roughly 1 GB within a year, growing as the tracker grows. | **Field** (`%APPDATA%\Chrono\backups` manifests, read only): 325 protected (287 bulk-edit, 31 activity-definition-change, 6 confirmed-large-edit, 1 manual), 153 not. The live tracker gzipped in memory: 1,973,753 → **23,149 bytes (85×)**. | `tauri/src-tauri/src/repository.rs:212`; `integrity.rs:807-823` | Store recovery points gzip-compressed, checksumming the uncompressed bytes so verification and restore don't change. |
| B-03 | Low | Storage | The tracker is mostly padding: **662 days, 429 completely empty, 331 in the future** (up to 2027-10-24), holding 398 logged half-hours. Range adds empty days up to a year ahead whenever it renders (`ensureDaysThrough` caps at 12 months), and they're saved. Each day is four 48-item arrays, pretty-printed one value per line. So every edit writes and twice re-reads 2 MB, every push uploads 2 MB, and every recovery point copies it. Compact JSON of the same data is 755 KB. | **Field:** the live tracker, read into memory. | `tauri/ui/app.js:485-499`, `:4370-4373`, `:446-457`; `tauri/src-tauri/src/integrity.rs:933-937` | Don't save empty days after today (they're recreated on demand, and `compare_payloads` already treats a missing day as empty), and write compact JSON. |
| B-04 | Low | Diagnostics | When the session-end handshake times out, Chronus still logs `exit: clean (windows session ending)`. The next launch uses that marker to decide whether the last run ended cleanly, so this morning's timeout went unflagged. | **Field:** `startup.prev.log` as in B-01. Today's `startup.log` has no "did not exit cleanly" line. | `tauri/src-tauri/src/session_end.rs:140-149`; `lib.rs:307-308` | Log a separate marker when the page didn't answer, and count it as unclean. |
| B-05 | Low | Data safety | A save is reported as saved after `fs::rename`, which on Windows doesn't flush the rename. The temp file's data is flushed (`sync_all`), so the file is always whole. But after a power cut or a bugcheck seconds after a save, NTFS can come back with the previous tracker. The README's "every edit shown as saved was on disk" was tested with `taskkill /F`, which can't show this. | **Code**, not reproduced (it needs a real power cut). | `tauri/src-tauri/src/integrity.rs:972`; `README.md` ("Atomic, verified saves") | Rename with `MoveFileExW(MOVEFILE_REPLACE_EXISTING \| MOVEFILE_WRITE_THROUGH)`. |
| B-06 | Low | Robustness | The MacroTrack write lock still fails for good after a panic: `WRITE_LOCK.lock().map_err(\|_\| "Busy")`. One panic while it's held makes every later MacroTrack edit fail with "Busy" until restart. This is the A-05 class of bug, which was fixed for every other lock. | **Code** (grep for raw `.lock()`). | `tauri/src-tauri/src/macrotrack.rs:263` | Use `lock_ok()`. |
| B-07 | Low | Messages | Two messages name Google Drive for things done by folder sync or a restore. A save refused because the tracker was replaced always says "Chronus loaded newer data from Google Drive", though folder-sync pulls and restores replace it too. A folder-sync pull shows "Updated from Google Drive", because folder sync sends the same `drive:applied` event. With Drive off and folder sync on, as now, every such message names the wrong source. | **Code.** | `tauri/src-tauri/src/commands/store.rs:180`, `:242`; `folder_sync.rs:150-152`; `commands/sync.rs:156-158`; `tauri/ui/app.js:6896-6903` | Send the source with the event and the refusal, and name it in the text. |
| B-08 | Low | Sync | Folder sync writes its temp file (`chronus-tracker.json.tmp-<pid>-<uuid>`) inside the synced folder. Drive for desktop can start uploading the 2 MB temp file, and a crash between write and rename leaves one in the user's Google Drive. Nothing removes it: startup cleanup looks only for `.failed` files in the data folder. The folder is clean today. | **Code;** `G:\My Drive\Chronus` listed (read only). | `tauri/src-tauri/src/folder_sync.rs:132`; `integrity.rs:889-896`, `:907-931` | Before each push, remove stale `chronus-tracker.json.tmp-*` files from the sync folder. |
| B-09 | Low | Sync | If Drive holds two Chronus files and this PC has no `fileId` (it's cleared on every connect and client change), `find_remote` takes the most recently **modified** file. `settle_duplicates` makes devices agree on the oldest **created** one, so two PCs can end up syncing different files. | **Code**, not reproduced. | `tauri/src-tauri/src/drive.rs:647-649` vs `:787-813` | Order `find_remote`'s fallback by `createdTime`, like `settle_duplicates`. |
| B-10 | Low | Performance | If the tracker can't be read at start, the recovery prompt first verifies **every** recovery point (`list_revisions(usize::MAX)`). Today that means SHA-256 over 863 MB with no window on screen. | **Code.** | `tauri/src-tauri/src/lib.rs:232` | Verify newest first and stop at the first good point. |
| B-11 | Low | Install | Settings › Apps lists **Chronus 1.1.0**, but 1.1.2 is installed. `install.ps1` swaps the exe in place and never updates the uninstall entry, and `uninstall.exe` is still the Nov 11 one. | **Field:** the HKCU uninstall entry has `DisplayVersion 1.1.0`; `Chrono.exe` is 1.1.2 (Nov 24). | `tauri/install.ps1` | Update `DisplayVersion` in install.ps1, or install releases with the NSIS installer. |
| B-12 | Low | Dependencies | `chrono` 0.4.45 is flagged **unmaintained** (RUSTSEC-2026-0543, Sep 14) with no fixed version. It's a direct dependency of the app and of both Things crates, and does all the date math. CI's `cargo audit` fails only on vulnerabilities, so this warning never shows. | `cargo audit` on all three crates. | `tauri/src-tauri/Cargo.toml:40`; `tauri/crates/things-cloud/Cargo.toml:18`; `tauri/crates/things-sync/Cargo.toml:14`; `.github/workflows/ci.yml:58` | Plan a move to a maintained crate (`jiff` or `time`). Run `cargo audit --deny unmaintained` with an ignore list for the Linux-only crates. |
| B-13 | Low | CI | Two third-party actions use moving tags (`dtolnay/rust-toolchain@stable`, `Swatinem/rust-cache@v2`). `cargo install cargo-audit --locked` installs whatever release is newest on each run. A bad release of any of them runs in CI with the repository's token. | **Code.** | `.github/workflows/ci.yml:16`, `:19`, `:58` | Pin the actions to commit SHAs and cargo-audit to a version. |
| B-14 | Low | Security, docs | The DPAPI comment says the extra entropy stops "another program running as the same Windows user" from decrypting the sign-ins. It can't: the entropy is a constant in the source and the exe. Any program running as you can decrypt `things-account.dat`, which holds the **Things Cloud password** itself, not a token. That's how DPAPI works, and Chronus can't do better on its own, but the comment overstates it. | **Code.** | `tauri/src-tauri/src/platform.rs:15-16`, `:209`; `things.rs:8` | Correct the comment, and say under Privacy that the Things password is stored, encrypted for your Windows account. |
| B-15 | Low | Docs | The audit brief is out of date. It says the app is installed at `%LOCALAPPDATA%\Programs\Chrono2\Chrono.exe`, but it's at `%LOCALAPPDATA%\Chronus\Chrono.exe`. It lists `styles/app.css`, which doesn't exist (the CSS is 13 files). It says to write reports to `audits/`, but they're in `docs/audits/`. | — | `docs/audits/chronus-full-audit-prompt.md:19`, `:44`, `:150` | Update the three lines. |

Still open by choice from earlier audits, not counted: the installer and exe are unsigned (F-16;
`Get-AuthenticodeSignature` on the installed exe: NotSigned).

Checked and found sound in this pass:

- **The save path.** The generation is checked twice, before the large-change dialog and again under the write lock. A restore moves the generation under the same lock. A refused save is kept as a recovery point. Import is the only save that skips `fill_missing_days`, and renames, removals and CSV import wait for the full history (`requireFullHistory`).
- **Sync.** Drive and folder pulls both compare-and-swap on the local content hash under the tracker lock, and the losing copy is always kept. The three-way merge refuses to merge cells logged with an activity code the other side renamed or swapped.
- **HTML escaping.** 837 template interpolations without an escape helper were sorted by where their text comes from. All outside text is escaped: calendar titles, places, descriptions and organisers, Things titles, MacroTrack foods, app names. Calendar descriptions go through an inert `DOMParser` and are linked only after escaping, so a quote can't break out of `data-url`. Group colours are filtered to `#rrggbb` when loaded (`core.js:335-337`), so a crafted import can't reach a `style` attribute.
- **The shell.** The CSP blocks inline script. Only the app's own commands are allowed (app manifest), navigation is locked to the bundled page, and `open_external` takes only `https://`. Drive's OAuth uses PKCE S256, a state check, a `127.0.0.1` listener and timeouts. MacroTrack's fetch keeps its host allowlist through redirects. No log line contains a secret.
- **Dates.** The tracker has 48 wall-clock cells a day. The spring gap and the repeated autumn hour are handled and tested (`away-fill.test.cjs`, `calendar-dst.test.cjs`).
- **Locks.** Every mutex now recovers from a panic, except the MacroTrack one (B-06).

## 3. Test results

| Check | Result |
|---|---|
| `npm test` | 123 / 123 pass |
| `node --check` on the 49 `tauri/ui/*.js` files | all pass |
| ESLint, Prettier | clean |
| `npm audit` | 0 vulnerabilities |
| `npm run smoke` (headless Edge, throwaway profile, sample data) | 82 / 82 pass |
| `cargo test --lib` (src-tauri) | 85 pass, 1 ignored (needs a real Things cache) |
| `cargo test` things-cloud / things-sync | 36 / 36, 25 / 25 |
| `cargo fmt --check` (all three crates) | clean |
| `cargo clippy --all-targets --features parity-tool -D warnings` | clean |
| clippy restriction lints (for information, not gating) | 282 warnings across the library and `build.rs`: 122 unchecked arithmetic, 89 indexing, 21 `unwrap`, 10 `expect`, 7 slicing, 33 lossy casts. Each `unwrap` and indexing site reviewed in this pass (integrity, macrotrack, drive) is guarded by an earlier check. |
| `cargo audit` | 0 vulnerabilities. Warnings: `chrono` unmaintained (B-12), `proc-macro-error`, `zbus_names`, `zvariant` and `zvariant_derive` unmaintained, `glib` unsound. All but `chrono` are Linux-only and not built for Windows (`cargo tree --target x86_64-pc-windows-msvc`). |
| `cargo update --dry-run` | 11 patch updates waiting, including `wry` 0.57.4 |
| CI on `main` (`1ef8a45`) | green |
| Session-end repro (B-01) | **fails:** page answers after 8,014 ms; Windows waits 4,500 |

Features with no automated test: **`sync-extras.js`** (folder sync's page code, including the
close wrapper in B-01), Range adding future days (B-03), the mood popover, and the Weekly Review
PNG export.

## 4. Not tested

- **Hands-on with computer use on the installed app.** It holds the owner's real tracker and is in daily use. The UI has changed little since the 2026-11-21 hands-on pass, and the 82 smoke checks cover every page and Settings tab in both themes. Still untested in the real window: the title-bar buttons, the tray, minimise and restore, close to tray, reopening where you left off, and real display scaling.
- **A real sign-out or shutdown.** It would end the owner's session. B-01 rests on the field log and the repro instead.
- **`tauri/tests/e2e.js` and the reliability suite.** They need a debug or release build of the app.
- **Power-cut durability (B-05).** It needs a real power cut.
- **Drive, Calendar, Things and MacroTrack against their services.** No sign-ins were used.
- **The installer.** It hasn't changed since its last audit.

## 5. Changes made while testing

- **Real data folder: read only.** Read `startup.log`, `startup.prev.log`, `folder-sync.json` and `drive-sync.json` (token, secret, client and account fields hidden), and the recovery manifests, to count and date the points. Read `time-tracker.json` into memory to count days and measure gzip and compact sizes; nothing was written. Listed `G:\My Drive\Chronus`. Nothing in `%APPDATA%\Chrono`, `%LOCALAPPDATA%` or the sync folder was changed, and the running app wasn't touched.
- **Created branch `audit/2026-11-27`** from `1ef8a45` for this report, at the owner's choice. Nothing was committed or pushed.
- The B-01 repro script lives in the session scratchpad, outside the repository.
- `cargo test` and `clippy` rebuilt the ignored `target/` caches. No lockfiles were created, since they're committed now (A-16), and the smoke run removed its own temporary profile.
