# Chronus full audit, 2026-11-24

An audit of the code at `d7f224c` (branch `audit/1.1.1-release`, open as PR #4). That is
also the build installed and running today: `startup.log` reports `chrono=1.1.1 commit=d7f224cd`.
Scope follows `chronus-full-audit-prompt.md`. Three things got the most attention: the changes
since the last full audit (the 1.1.1 clipboard fix, notes in the Activities pane, the Timeline
running 40 days ahead), the items the release audit left open, and what the running app's own
files say about the last three days of real use.

**This is an audit, not a fix pass.** No code was changed. The real data folder was only read
(see [§5](#5-changes-made-while-testing)).

### Status: every item fixed in 1.1.2

| ID | Fix | Test |
|---|---|---|
| A-01 | Drive keeps a `needsReconnect` state (an older state counts too). The status line, the sidebar's sync icon and its tooltip show it, and a dialog says so once per launch. | Rust `lost_google_access_is_reported_until_connected_again`, smoke check |
| A-02 | Calendar's status has `needsReconnect`, so the panel explains itself after a restart. Both setup guides say to publish the OAuth app. **Still for the owner:** publish the Google Cloud client and connect Drive and Calendar again. | — |
| A-03 | A bulk edit is protected only above the confirmation's thresholds, and at most once an hour. | Rust `only_large_bulk_edits_are_protected_and_at_most_hourly` |
| A-04 | Released as 1.1.2: merged into `main`, tagged, built with `-RequireClean`. | CI |
| A-05 | `LockExt::lock_ok` and `lock_repo` recover from a poisoned lock; `lock_repo` also drops the cached tracker. | Rust `a_panic_holding_the_tracker_lock_does_not_stop_later_saves` |
| A-06 | `cargo update`: clipboard-win 5.4.3, async-executor 1.14.1, tauri 2.12.7, wry 0.57.3, tao 0.37.3. | full suite, `e2e.js crash` |
| A-07 | Edit › Paste Cells calls `pasteFromSystem`. | `v112.test.cjs` |
| A-08 | A read keeps its text only if no copy happened since it began. | `v112.test.cjs` (fails on 1.1.1) |
| A-09 | A repeat of the same power event within 1 s isn't logged. | Rust `a_repeated_power_event_is_logged_once` |
| A-10 | Plain title in `aria-label`. | `v112.test.cjs` |
| A-11 | Only wheel, touch, the scrollbar and keys close the mood popover. | — |
| A-12 | Clearing 48+ secondary half-hours, or changing more than 96, asks first. | three Rust tests |
| A-13 | The tray menu is swapped only once Windows has closed it (`GetGUIThreadInfo`). | `e2e.js` |
| A-14 | App manifest: `build.rs` reads the command list from `generate_handler!`; the capability allows exactly those. | `e2e.js` on the release build |
| A-15 | README updated; 1.1.2 recorded in the release checklist. | — |
| A-16 | The Things crates' `Cargo.lock` files are committed. | — |

## 1. Summary

| Severity | Count |
|---|---|
| Critical | 0 |
| High | 1 |
| Medium | 5 |
| Low | 10 |

Worst first:

1. **High:** Google Drive sync stopped on **Nov 7** and has been off for 17 days. Google's access expired, and the app only says "Not connected" in Settings. No notice, no title-bar sign.
2. **Medium:** Google Calendar's access seems to have expired the same way around Nov 11. Both lapsing within a week of connecting points to the OAuth client being in Google's "Testing" mode, where sign-ins last 7 days.
3. **Medium:** the recovery folder is now **879 MB, 509 points**, for a 2 MB tracker. Still open from the release audit (M-01).
4. **Medium:** 1.1.1 isn't released yet. PR #4 is green but not merged into `main` and not tagged, though it's the build in daily use.
5. **Medium:** 64 `lock().unwrap()` calls (26 on the tracker) and the yanked `clipboard-win 5.4.1` are both still there (M-02, M-03).

**Good news from the field:** 1.1.1 ran for 2½ days (Nov 22 12:35 → Nov 24 23:29 UTC)
through about 30 sleep/wake cycles and many power-source changes, then closed cleanly at
sign-out (`exit: clean`, page saved in 591 ms). The 1.1.0 build died within 2½ minutes of a
wake three times. The C-01 fix holds up in real use so far. The 7-day gate in the release
plan isn't finished yet.

**One question for the owner (O-1, not a bug):** the tracker lost most of its logged time
twice, each time through 3–4 **confirmed** "large change" dialogs within one minute:

| When (UTC) | Logged half-hours | Notes |
|---|---|---|
| Nov 6, 00:04–00:05 | 2,596 → 221 | 539 → 38 |
| Nov 21, 05:45 | 866 → 91 | 328 → 87 |

If you meant to do this, nothing needs doing. If you didn't, the data from before each clear
is still there. The recovery points from Nov 5 23:58 UTC (2,597 half-hours) and Nov 20 20:52
UTC (847) are each the newest copy of their day, so retention keeps them for a year. Under
today's rules, after that a newer copy from the same 30 days would replace them.

## 2. Issues

| ID | Sev | Area | What's wrong | Steps / evidence | Where | Fix (one line) |
|---|---|---|---|---|---|---|
| A-01 | High | Sync | When Google refuses the refresh token (`invalid_grant`), the token is deleted and `lastError` is set. From then on `connected` is false. `driveStatusLine` checks `connected` first, so it shows "Not connected" and never shows the error. The title-bar sync dot is removed (`delete indicator.dataset.sync`), and nothing tells you when it goes from connected to disconnected. The error only shows as a "Last attempt" row deep in Settings › Sync. Real case: `drive-sync.json` has had `lastSyncAt` 2026-11-07 and this error ever since. The machine's only copy away from this PC is 17 days old. | Revoke Chronus's access at myaccount.google.com, then wait for the next sync. | `tauri/src-tauri/src/drive.rs:429-432`; `tauri/ui/app.js:6642` (`driveStatusLine`), `:6693` (`refreshDriveIndicator`), `:6713` (`setDriveStatus`) | Keep "needs reconnecting" as its own state. Show the error in the status line and title bar, and toast once when the connection is lost. |
| A-02 | Medium | Sync, Calendar | Calendar handles `invalid_grant` the same way (deletes the token, says "Connect again"). Real case: `calendar-cache.json` was last written Nov 9 and `calendar-account.dat` was rewritten Nov 11, though the app runs daily. Drive and Calendar each lost access about a week after connecting. That is what happens to a Google OAuth client left in **Testing** publishing status: Google expires its refresh tokens after 7 days. *Inferred, not checked: I can't see the Cloud console.* | Google Cloud console › Google Auth Platform › Audience | `tauri/src-tauri/src/gcal.rs:768-770` | Set the client to "In production" (an unverified app is fine for your own account). Say so in the Drive setup help (`app.js` `driveSectionMarkup`). |
| A-03 | Medium | Disk | Recovery folder: 879 MB, 509 points (1,018 files), on a disk with 28 GB free. Any save that changes more than one value or more than one day counts as a `bulk-edit` and gets protected for 30 days, so retention can't thin it. Since the release audit: 26 points on Nov 21, 14 on Nov 22, 16 on Nov 23. | `%APPDATA%\Chrono\backups` manifests (read only) | `tauri/src-tauri/src/commands/store.rs:203-207` | As planned in M-01: protect only edits over the confirmation thresholds, at most one per hour, and show the folder size in Settings › Backups. |
| A-04 | Medium | Release | 1.1.1 is installed and used daily, but it's on `audit/1.1.1-release`. PR #4 is open with green CI and not merged into `main`, and there's no `v1.1.1` tag. Steps 1 and 5 of the release plan aren't done. | `gh pr list`, `git tag` | — | Merge PR #4, tag `v1.1.1` on the merge commit, and build from it with `-RequireClean`. |
| A-05 | Medium | Robustness | Still 64 `lock().unwrap()` calls, 26 of them on the tracker repository (M-02). One panic while the lock is held makes every later save fail until restart. | grep | `tauri/src-tauri/src/commands/store.rs:30,43,58,105,144,221`, `commands/recovery.rs`, `drive.rs`, `folder_sync.rs` | Recover from a poisoned lock with one helper, as `gcal.rs` and `with_clipboard` already do. |
| A-06 | Medium | Dependencies | `Cargo.lock` still has **`clipboard-win 5.4.1`, which is yanked** (an out-of-bounds read in `get_html`; 5.4.3 is out). This is the crate behind C-01. `cargo update --dry-run` lists 39 patch updates, including `async-executor` 1.14.0, which is also yanked. | `cargo update --dry-run` | `tauri/src-tauri/Cargo.lock` | `cargo update`, then the full suite and `e2e.js crash` (M-03). |
| A-07 | Low | Clipboard | **Edit › Paste Cells** in the title-bar menu calls `pasteSelection` directly. Ctrl+V and the cell menu call `pasteFromSystem`, which reads the clipboard first. Since 1.1.1 nothing reads the clipboard in the background, so the menu pastes from a cache that was never filled. After a restart, with cells still on the system clipboard, Ctrl+V pastes them and the menu says "Nothing compatible to paste". | Copy cells, quit, reopen, select a cell, then Edit › Paste Cells. | `tauri/ui/titlebar.js:68` | Use `call('pasteFromSystem')`. |
| A-08 | Low | Clipboard | A paste reuses a read that's already in flight (`pendingRead ||=`). If you copy while that read is still waiting and then paste, the paste joins the older read. That read was queued before the write, so it puts the old clipboard text back into the cache over what `clipboardWriteText` just set. That only matters if the old text was also Chronus cells: you'd paste the earlier copy. | Paste, copy and paste again within a few ms. | `tauri/ui/desktop-bridge.js:36-44` | Clear `pendingRead` in `clipboardWriteText`, so the next paste queues a fresh read behind the write. |
| A-09 | Low | Diagnostics | Suspend and resume are often logged twice (`power: suspending` ×2 within 100 ms, `resumed` ×2). Windows sends `WM_POWERBROADCAST` both because of the registration and as its usual broadcast to top-level windows. This makes the crash-evidence log noisier. | `startup.prev.log`: Nov 23 11:41:35, Nov 24 10:33–10:36 | `tauri/src-tauri/src/session_end.rs:66` | Skip a repeat of the same event within 1 s. |
| A-10 | Low | Accessibility | Still open (L-01): calendar blocks pass `esc(title)` to `setAttribute('aria-label', …)`, so "Tom & Jerry" is read out as "Tom &amp;amp; Jerry". | — | `tauri/ui/timeline-events.js:74` | Drop `esc()` there. |
| A-11 | Low | Timeline | Still open (L-02 / R-05): any scroll of the Timeline, including the app's own scroll at launch, closes the mood popover. | — | `tauri/ui/app.js:4949` | Close only on scrolls the user makes. |
| A-12 | Low | Data safety | Still open (L-03 / R-06): changing secondary activities across many cells is counted but never asks first. | — | `tauri/src-tauri/src/integrity.rs:576-579`, `:610-624` | Add a threshold like the ones for notes and plans. |
| A-13 | Low | Stability | Still open (M-04, rated Low here because it survived 51k swaps): `tray_set_recent` swaps the tray menu while it may be showing. | — | `tauri/src-tauri/src/tray.rs:88` | Wait until the menu closes before swapping it. |
| A-14 | Low | Security, defence in depth | Still open (L-04): custom commands aren't listed in an app manifest. Today the CSP and escaping are what protect them. The HTML escaping sweep found no unescaped user text going into `innerHTML`; every hit was a toast, `textContent`, a title attribute already escaped, or a fixed label. | — | `tauri/src-tauri/build.rs`, `capabilities/main.json` | Add `tauri_build::AppManifest::commands(...)`. |
| A-15 | Low | Docs | README still says 1.1.0 is current and lists "108 JavaScript unit tests and 130 Rust tests". The counts are now 119 JS and 139 Rust. `V1-RELEASE-CHECKLIST.md` is still the 1.1.0 checklist. | — | `README.md:78`, `README.md:116` | Update both when 1.1.1 is tagged. |
| A-16 | Low | Build | `cargo test` in `crates/things-cloud` and `crates/things-sync` creates a `Cargo.lock` in each crate. Neither is tracked or ignored, so every test run leaves two untracked files. The last audit had to delete them as well. | `git status` after `cargo test` | `.gitignore`, `tauri/crates/*/` | Commit the two lockfiles, or ignore them. |

Checked and found sound in this pass:

- **The save path.** Saves are queued one at a time on the page (`saveQueue`) and checked against the generation twice, once before and once under the write lock. A refused save is kept as a recovery point. The 40 empty days the Timeline now adds ahead of today don't count as changes (`compare_payloads` compares slot by slot, and an empty day matches a missing one), and they don't skew totals: `latestDate` and All Time skip days with nothing logged.
- **The 1.1.1 clipboard fix.** One process-wide lock, poison-safe. The page reads only when pasting, through one ordered queue. Nothing reads on focus, on key presses or on right-click any more.
- **Startup log retention.** The previous run's log is kept, capped at 256 KB from a line start and safe for multi-byte text. A crash, a clean quit and a sign-out are each told apart correctly, and the real logs confirm it.
- **Notes in the Activities pane.** The pane-follow observer and its resize listener remove themselves the next time either fires after the note closes. Activity codes and titles are escaped.
- **Dates.** There is no `toISOString().slice(0, 10)` and no parsing of a bare date string as UTC anywhere in the UI. The one `toISOString` use (`core.js:310`) checks a date at noon UTC on purpose. Day rollover is checked every minute, on focus and when the window becomes visible again, and waits while a dialog or a drag is open.
- **Tokens.** No log line contains a token, a secret or a reply body. The Drive client secret and the calendar cache are stored DPAPI-encrypted. `open_external` accepts only `https://`.

## 3. Test results

| Check | Result |
|---|---|
| `npm test` | 119 / 119 pass |
| `node --check` on every `tauri/ui/*.js` | all pass |
| ESLint, Prettier | clean |
| `npm audit` | 0 vulnerabilities |
| `npm run smoke` (headless Edge, throwaway profile, sample data) | 81 / 81 pass |
| `cargo test --lib` (src-tauri) | 78 pass, 1 ignored (needs a real Things cache) |
| `cargo test` things-cloud / things-sync | 36 / 36, 25 / 25 |
| `cargo fmt --check` (all three crates) | clean |
| `cargo clippy --all-targets -D warnings` (src-tauri) | clean |
| `cargo update --dry-run` | 39 updates waiting, including the yanked `clipboard-win` (A-06) |
| CI on PR #4 | green (run 44992451315) |
| Field evidence, 1.1.1 in daily use | 2½ days, about 30 sleep/wake cycles, no crash, clean exit at sign-out |

Features still without an automated test: the mood popover, the focus timer (start, finish,
log), Quick Find results, the Weekly Review PNG export, **Drive and Calendar losing their
sign-in and how that shows in the UI** (A-01), and the title-bar Edit menu's actions (A-07).

## 4. Not tested

- **Hands-on with computer use on the installed app.** The installed app holds the owner's real tracker, and the brief only allows looking at it. The 2026-11-21 re-audit already ran every page, Settings tab and pop-up at four sizes, in both themes, on code that differs from today's only in the clipboard and note-editor changes, and the 81 smoke checks cover those. So this pass skipped it. Still untested in the real window: title-bar buttons, tray, minimise and restore, close to tray, reopening where you left off, and real display scaling.
- **`tauri/tests/e2e.js` and the reliability suite (`runtime.cjs`).** They need a debug or release build. They passed on this code in the release audit (`crash`, `mouse`, `firstrun`, `sessionend`, `snap`, 8/8 reliability).
- **`cargo audit`.** It isn't installed locally. CI runs it, and it passed on PR #4.
- **Drive, Calendar, Things and MacroTrack against their services.** No sign-ins were used. A-01 and A-02 come from the code and from the state files' dates.
- **The Google Cloud console**, so A-02's cause is inferred, not confirmed.
- **The installer.** Unchanged since its last audit.

Note: `%TEMP%` holds 21 `chrono-smoke-*` profiles (about 11 MB each), all from one moment at
18:29 today, before this audit started. This pass's smoke run removed its own profile. A run
ended with `taskkill /F` skips the cleanup handlers, which may be how they were left. I didn't
delete them because they aren't mine.

## 5. Changes made while testing

- **Real data folder: read only.** `startup.log`, `startup.prev.log` and `drive-sync.json` were read, the last with its token fields hidden. The recovery manifests were read to count and date the points. Nothing in `%APPDATA%\Chrono` or `%LOCALAPPDATA%` was changed, and the running app wasn't touched.
- **Created branch `audit/2026-11-24`** from `d7f224c` for this report, at the owner's choice. Nothing was committed or pushed.
- **Deleted** the two `Cargo.lock` files that this pass's `cargo test` created in `tauri/crates/things-cloud` and `tauri/crates/things-sync` (A-16).
- The Rust debug and test build caches in `target/` were rebuilt by `cargo test` and `clippy`. They are ignored by git, so I left them.
