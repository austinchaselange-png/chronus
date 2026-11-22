# Chronus release audit and 1.1.1 plan, 2026-11-21

A ship/no-ship review of the build the owner runs every day, written as the last review
before it goes to `main`. It started from one report: **Chronus has been crashing.**

- **Build under review:** `241d17f` (branch `design-proposal`), installed at
  `%LOCALAPPDATA%\Chronus\Chrono.exe`. That file is byte-identical to
  `tauri/src-tauri/target/release/Chrono.exe` (SHA-256 match), so every runtime test below ran
  the exact binary in use.
- **Rules followed:** the real tracker was never opened by the app or changed. Every run used a
  throwaway `CHRONO_TEST_USER_DATA` profile. The crash logs, the recovery folder's file list and
  the running process's resource counts were read, not changed.

## 1. Verdict

**No ship as 1.1.0. Ship 1.1.1 once the items in [§5](#5-the-111-plan) marked "Release blocker" are done.**

The crash is found, reproduced on demand and fixed in a test build (C-01). The data-safety core
is excellent: killed mid-save at eight moments, a locked file, a damaged file, hostile text and
five years of data all passed. Every suite is green. What stops this build:

1. **C-01, Critical:** the app corrupts its own heap and dies when two clipboard reads overlap,
   which the page triggers on every focus, every Ctrl key and every right-click.
2. **H-01, High:** when it dies, nothing is left to say why: no dump, and the log is wiped on
   the next launch.
3. **H-02, High:** the build people run isn't the one that was tested or tagged. "1.1.0" is
   51 commits past `v1.1.0`, built from a branch CI has never seen, and two different builds
   both report `1.1.0.0`.

### Status after the first fix pass (branch `audit/1.1.1-release`, not yet committed)

| Item | State | Evidence on the 1.1.1 release build |
|---|---|---|
| C-01 clipboard lock | done | `e2e.js crash`: tc, ce and mixed survive 60 s each (37,570 invokes on `tc`, which killed 1.1.0 in round 1). Rust tests: turns never overlap; a panic inside a turn doesn't block the next. |
| H-03 read only on paste | done | `e2e.js crash`: focus, Ctrl ×5 and right-click made 0 reads; one Ctrl+V made 1. `e2e.js mouse` copy/paste, split paste and undo still pass. The cell menu's Paste is always enabled and says when there's nothing compatible. |
| H-01 evidence | done | After a forced kill, the relaunch logs "the previous run did not exit cleanly" and `startup.prev.log` keeps the killed run. A clean quit writes `exit: clean` and no warning follows. Suspend and resume are logged. Drive syncs log their result and duration. About › Diagnostics includes the previous log. `install.ps1` keeps the build's PDB. CONTRIBUTING has "If Chronus crashes". |
| H-02 build identity | done in code | Version 1.1.1. The commit is in About, Diagnostics and every `launch` line. **Still to do:** push, CI, merge to `main`, `-RequireClean` build, tag. |
| Note editor flash (reported during the pass) | fixed | Choosing what a note covers rebuilt the editor and replayed its fade-in over the Activities pane. It now replaces in place without the animation. New smoke check; it fails on the old CSS. |
| M-01 to M-04, low items | open | |

Suites on that build: JS 119/119, Rust 78 (+6 new), smoke 81/81, ESLint, Prettier, rustfmt and
clippy clean; e2e firstrun, sessionend, mouse, snap and crash pass; reliability suite 8/8.

## 2. The crash (C-01)

### What Windows recorded

Three crashes in five days, all `0xc0000374` (STATUS_HEAP_CORRUPTION) in `ntdll.dll` at the
same offset (`0x118095`), in the Chrono.exe process itself. WebView2's own Crashpad folder is
empty, so the page's processes did not die.

| Crash | Build (PE timestamp) | Uptime | What happened just before |
|---|---|---|---|
| 2026-11-17 12:06 | 1.1.0.0 (`6afb2007`, Nov 16) | 1 d 1 h | Power source change at 12:03:40, 2½ min earlier |
| 2026-11-19 23:37 | 1.1.0.0 (`6afb2007`) | 2 d 11 h | Nothing in the System log |
| 2026-11-21 17:07 | 1.1.0.0 (`6b01a80f`, Nov 21) | 7 h 49 m | **Woke from Modern Standby** at 17:04:52, 2½ min earlier |

The crash report's module list shows Winsock and DNS loaded: sync was running. Waking the PC
brings a window focus, Ctrl presses as the owner types, and Drive, folder, Things and
Calendar refreshes, all within seconds.

### Cause

[`clipboard_read`](../../tauri/src-tauri/src/commands/app.rs) runs `arboard` on whichever
thread in Tokio's blocking pool is free. When several reads are in flight, several threads
open, read and close the Windows clipboard at once in one process. Windows keeps per-process
copies of clipboard data in user mode, and that bookkeeping isn't safe to drive from several
threads at the same time while the main thread is also busy. The process heap is corrupted
and ntdll ends the process.

The page asks for those reads in bursts. [`desktop-bridge.js`](../../tauri/ui/desktop-bridge.js)
calls `clipboard_read` on **every** window `focus`, **every** `keydown` with Ctrl held
(including key repeat) and **every** right-click. This is how it keeps a cache for a
synchronous paste.

### Reproduction

[`v1-evidence/crash-repro/stress.mjs`](v1-evidence/crash-repro/stress.mjs) drives the shipping
exe over DevTools on a throwaway profile. Every phase ran against `241d17f`:

| Workload | Result on 1.1.0 (`241d17f`) |
|---|---|
| Tray menu rebuilt 17,225 times (90 s) | survived |
| Tray menu swapped 51,350 times **while open on screen**, 133 opens (180 s) | survived |
| 37,480 clipboard reads, 40 at a time, nothing else running (75 s) | survived |
| 1,692 resume, display, setting, theme and TaskbarCreated messages, plus theme switching (60 s) | survived |
| Window maximize, keep-on-top, minimize | survived |
| **Tray rebuilds + concurrent clipboard reads** | **crashed 3/3, round 1, `0xc0000374`** |
| **Focus/resume events + concurrent clipboard reads** | **crashed, round 1, `0xc0000374`** |
| **Everything at once** | **crashed 3/3, round 2, `0xc0000374`** |
| Tray rebuilds + clipboard reads **one at a time** (36k reads) | survived |
| Tray rebuilds + concurrent **non-clipboard** commands (56k) | survived |

So the trigger is overlapping clipboard reads while the main thread is working. Overlap alone
or main-thread load alone doesn't do it.

### Fix, verified

A test build of `241d17f` with one change: a process-wide `Mutex` held around every `arboard`
call in `clipboard_read` and `clipboard_write`. It ran the crashing workloads clean: tray +
clipboard 3/3 (22–25k invokes each), focus/resume + clipboard 1/1, everything at once 2/2
(60 s each), plus a 10-minute soak of everything at once (see [§3](#3-test-results)).

The lock is the minimum fix. 1.1.1 should also stop reading the clipboard speculatively
(H-03): it is a privacy problem in its own right, and it would remove almost all clipboard
traffic.

## 3. Test results

| Check | Result |
|---|---|
| `npm test` | 119 / 119 pass |
| ESLint, Prettier, `node --check` on every `tauri/ui/*.js` | clean |
| `npm audit` | 0 vulnerabilities |
| `npm run smoke` (headless Edge, every page and Settings tab, both themes, High Contrast) | 80 / 80 pass |
| `cargo test --lib` (src-tauri) | 72 pass, 1 ignored (needs a real Things cache) |
| `cargo test` things-cloud / things-sync | 36 / 36, 25 / 25 |
| `cargo fmt --check` (three crates) | clean |
| `cargo clippy --all-targets --features parity-tool -D warnings` | clean |
| `cargo audit` | 0 vulnerabilities; 8 warnings: 6 unmaintained, `glib` unsound (Linux-only, not built), **`clipboard-win 5.4.1` yanked**, `async-executor 1.14.0` yanked |
| `e2e.js firstrun` | pass: welcome card once, optional panels hidden, neutral starter set |
| `e2e.js sessionend` | pass: a save held by a locked file was flushed on sign-out in 105 ms |
| `e2e.js mouse` | pass: typing, split cells, copy/paste, undo/redo, notes, rail resize, relaunch keeps edits |
| `e2e.js snap` | pass: Snap Layouts flyout opens from Maximize, Esc returns |
| Reliability suite (`runtime.cjs`): firstrun, quit, kill, lockedsave, corrupt, hostile, a11y, large | 8 / 8 pass. Killed at 0–900 ms into a save: the file was valid every time, every edit on disk. Five years (1,886 days, 2 MB): page ready in 2.4 s, slowest view switch 445 ms (Insights). 0 unnamed controls. |
| Crash reproduction | see [§2](#reproduction). The saved harness, run from `docs/audits/v1-evidence/crash-repro`, crashed `241d17f` 2/2 again. |
| Patched build, 10-minute soak of everything at once | survived: 307 rounds, 20,262 invokes, 11,052 resume and display messages. `241d17f` dies in round 2 of this workload. (The 307 "errors" are the page being refused `unminimize` by the permission set, once per round, as intended.) |
| Real instance after 1.7 h (read-only) | 30 MB private, 347 handles, 19 GDI / 68 USER objects, one WebView2 child at 111 MB. No leak at that age. |

## 4. Findings

Severity: **Critical**, crashes or loses data · **High**, ships wrong or can't be diagnosed ·
**Medium**, real cost to the user · **Low**, polish.

| ID | Sev | Area | Finding | Evidence | Fix |
|---|---|---|---|---|---|
| C-01 | Critical | Stability | Overlapping clipboard reads corrupt the heap; the app dies (3 crashes in 5 days). | §2 | Serialise every clipboard call through one lock, or one dedicated thread. **Verified.** Add `crash-repro` phases `tc`, `ce` and `mixed` to the e2e checks. |
| H-01 | High | Diagnostics | A crash leaves nothing behind. `startup.log` is cut to the current launch ([`trim_log_to_launch`](../../tauri/src-tauri/src/lib.rs)), so the run that crashed is erased by the next start. No minidump is written, and the panic hook only writes to that same file. | 3 crashes, 0 logs, 0 dumps | Keep the previous launch's log (`startup.prev.log`) or the last 5 launches. Log resume and suspend, session lock and unlock, and sync start and finish. Document turning on WER LocalDumps for `Chrono.exe` (an admin step, see §6). Ship the PDB with each release build, kept out of the installer. |
| H-02 | High | Release | The installed "1.1.0" is `241d17f`: 51 commits past the `v1.1.0` tag, on `design-proposal`, which was never pushed, so CI never ran on it. The last green CI run was `main`, Nov 16. Two different builds report `1.1.0.0`. | `git log v1.1.0..HEAD`, `gh run list`, WER timestamps | Release 1.1.1 from `main` only, after a green CI run. Use `build-installer.ps1 -RequireClean` and a tag. Show the commit in Settings › About (`app_info`) and the exe's file version, so every crash report names its build. |
| H-03 | High | Privacy | The page reads the system clipboard on every focus, Ctrl key and right-click, so whatever was last copied anywhere (passwords from a password manager included) is pulled into Chronus's page memory, though nothing is pasted. For an app whose pitch is privacy, that's a defect. | [`desktop-bridge.js`](../../tauri/ui/desktop-bridge.js) | Read only when pasting. Ctrl+V: use the DOM `paste` event's `clipboardData`, with no native call. The context menu's Paste: one `clipboard_read` at that moment. Ctrl+C: the `copy` event's `setData`. |
| M-01 | Medium | Disk | The recovery folder holds **516 points, 870 MB** for a 2 MB tracker, on a disk 97 % full. 359 are `bulk-edit` points, auto-protected for 30 days, so retention can't thin them. Any save touching more than one cell or more than one day counts as a bulk edit ([`store.rs`](../../tauri/src-tauri/src/commands/store.rs): `changed_values > 1 \|\| affected_dates > 1`). Dragging across two half-hours qualifies. | `backups\` manifests (read-only) | Protect only edits that are actually large (the same thresholds as the confirmation: more than 2 days and more than 48 half-hours), and at most one auto-protected point per hour. Show the folder's size in Settings › Backups. |
| M-02 | Medium | Robustness | 64 `lock().unwrap()`, 22 of them on the tracker repository. One panic while that lock is held poisons it, and **every later save fails** until restart. `gcal.rs` and `things.rs` already recover with `unwrap_or_else(\|p\| p.into_inner())`. | grep | Use the same recovery for the repository, App and WindowState locks, through one helper. |
| M-03 | Medium | Dependencies | Patch releases are waiting for the crates that own the native window and WebView2 code: tauri 2.12.4→2.12.7, wry 0.57.0→0.57.3, tao 0.37.1→0.37.3, tauri-runtime-wry →2.12.5, plugin-notification 2.8.1, single-instance 2.5.5, tokio 1.54.1. **`clipboard-win` 5.4.1 is yanked**: 5.2.0–5.4.1 were pulled for an out-of-bounds copy in `get_html` (fixed in 5.4.2). Chronus only reads text, but the yanked range is the crate behind C-01. | `cargo update --dry-run`, `cargo audit` | `cargo update`, then the full suite plus the crash repro. None of the changelogs names a Windows heap fix, so this is hygiene, not the C-01 fix. |
| M-04 | Medium | Stability | `tray_set_recent` is a synchronous command, so it runs on the main thread, also while the tray menu is open (inside `TrackPopupMenu`'s modal loop). The swap drops the old menu while Windows may still be showing it. It survived 51,350 swaps with the menu open, so the risk is low, but it relies on muda's internals being right. | §2, tray-icon/muda source | Hold a new recent list while the menu is open and apply it after it closes, or only rebuild when the tray is next opened. |
| L-01 | Low | Accessibility | Calendar blocks on the Timeline pass `esc(title)` to `setAttribute('aria-label', …)`, so "Tom & Jerry" is read as "Tom &amp;amp; Jerry". | [`timeline-events.js`](../../tauri/ui/timeline-events.js) | Drop `esc()` there; `setAttribute` doesn't parse HTML. |
| L-02 | Low | Timeline | Still open from the last audit (R-05): the app's own scroll at launch can close a mood popover just opened. | previous audit | Close only on scrolls the user makes. |
| L-03 | Low | Data safety | Still open from the last audit (R-06): changing secondary activities across many cells never asks first. | previous audit | Use the same threshold as notes and plans. |
| L-04 | Low | Security, defence in depth | The app's ~80 custom commands aren't covered by capabilities (Tauri only gates plugin and core commands without an app manifest), so any script that ran in the page could call them all. Today the strict CSP (`script-src 'self'`, `connect-src` IPC only) and the escaping of outside text (checked: Calendar, Things, toasts, banners) are what stop that. | `tauri.conf.json`, `capabilities/main.json` | Add an app manifest in `build.rs` listing the commands, so a command that's removed from the page is refused too. |
| L-05 | Low | Shutdown | Tauri's menu `Drop` ignores `run_on_main_thread`'s error (`let _ =`), so a menu dropped after the event loop ends is freed off the main thread. It's upstream and only at exit. | tauri 2.12.4 `menu/mod.rs` | Note it; recheck after M-03. |
| L-06 | Low | Docs | README says 108 JS and 130 Rust tests; now 119 JS and 133 Rust (72 + 36 + 25). The last audit says 77 smoke checks; now 80. README says 1.1.0 is current. | README | Update with the 1.1.1 numbers. |
| L-07 | Low | CI | CI never builds a release binary or runs `e2e.js`, the reliability suite or the crash repro. It also installs `cargo-audit` from source on every run. | `ci.yml` | Add a release-build job running `runtime.cjs` and `crash-repro` (GitHub's Windows runners have a desktop), and use a prebuilt `cargo-audit`. |

Checked and sound: atomic verified saves, the generation check against stale overwrites, the
retention rule that never deletes the last good copy, the DPAPI wrapper (blob freed with
`LocalFree`, entropy applied), registry reads (sized buffers), `SendInput` for Snap Layouts, the
`WM_QUERYENDSESSION`/`WM_ENDSESSION` subclass, single-instance handling, HTTP timeouts on every
client (Drive, Calendar, Things, MacroTrack), and escaping of outside text before it reaches
`innerHTML`.

## 5. The 1.1.1 plan

In order. Each item lands as its own commit (CONTRIBUTING: one change per commit).

### Release blockers

1. **Land `design-proposal` on `main` through CI.** Push the branch, open a PR, get Checks
   green, merge. *Done when:* `main` contains `241d17f` and its CI run passed.
2. **C-01: one clipboard at a time.** Add a process-wide lock, or a single clipboard thread,
   in `commands/app.rs` for `clipboard_read` and `clipboard_write`. Add phases `tc`, `ce`
   and `mixed` from `docs/audits/v1-evidence/crash-repro` to `e2e.js` as a `crash` phase.
   *Done when:* `crash` passes 3 runs × 60 s on the release build, and fails on `241d17f`.
3. **H-03: read the clipboard only when pasting.** In `desktop-bridge.js`, remove the reads on
   focus, keydown and pointerdown. Ctrl+V reads `event.clipboardData`. The context menu's Paste
   awaits one `clipboard_read`. *Done when:* `e2e.js mouse` passes (copy/paste, split paste,
   undo), and focusing the window or holding Ctrl makes no `clipboard_read` call (count them in
   the smoke test).
4. **H-01: leave evidence behind.** Keep the previous launch's `startup.log` as
   `startup.prev.log`. Log power resume and suspend, session lock and unlock, and sync start
   and end with durations. Keep `Chrono.pdb` with each build in `install-backups`, never in the
   installer. Add "If Chronus crashes" to CONTRIBUTING with the LocalDumps steps.
   *Done when:* after a forced kill and relaunch, the previous run's log is still there.
5. **H-02: one build, one name.** Bump to **1.1.1** in `tauri.conf.json` and `Cargo.toml`.
   Embed the commit hash at build time (`build.rs`) and show it in Settings › About
   (`app_info`). Build with `-RequireClean` and tag `v1.1.1` on that commit. *Done when:*
   About shows `1.1.1 (<hash>)` and the tag points at it.

### Should ship in 1.1.1

6. **M-03: dependency patches.** Run `cargo update` (clipboard-win 5.4.3, tauri 2.12.7,
   wry 0.57.3, tao 0.37.3, …), then the full suite and the crash phase.
   `cargo audit` should show no yanked crates.
7. **M-01: recovery points that fit on disk.** Auto-protect only edits that are really large
   (the confirmation thresholds), at most one per hour. Show the folder's size in Settings ›
   Backups. Add a Rust test with 200 two-cell saves in a day: at most 24 are protected.
   Existing points expire on their own within 30 days; nothing is deleted early.
8. **M-02: poisoned locks don't stop saving.** Recover from poisoned locks as `gcal.rs` does, in
   `lib.rs` and the `commands/*` modules. Add a Rust test where a thread panics while holding
   the repository lock, and a save afterwards still works.
9. **M-04: no menu swap while the tray menu is open.** Defer `set_menu` until the menu closes.

### Polish (if time allows; otherwise 1.1.2)

10. L-01 aria-label, L-02 mood popover scroll, L-03 secondary-activity guard.
11. L-04 app manifest for custom commands.
12. L-06 README and CONTRIBUTING numbers; L-07 CI release-build job.

### Release gate for 1.1.1

- Every check in [§3](#3-test-results) green on the release build of the tagged commit,
  including the new `crash` phase.
- `docs/audits/V1-RELEASE-CHECKLIST.md` updated with these results.
- Installed with `install.ps1`, then **seven days of daily use with sleep, wake and
  plugging/unplugging, with WER LocalDumps on**. Zero `Chrono.exe` entries in Event Viewer ›
  Application (Event ID 1000) for that week. 1.1.0 crashed three times in five days, so a quiet
  week is the evidence that C-01 was the only crash.

## 6. Not tested, and how to get the rest

- **No minidump exists for the three real crashes.** The reproduction gives the same exception
  code and the fix stops it, but without a dump I can't prove the owner's crashes came from the
  same frame. To capture the next one, run this once from an **administrator** PowerShell (it
  changes a system setting, so the owner should do it):

  ```powershell
  New-Item -Force "HKLM:\SOFTWARE\Microsoft\Windows\Windows Error Reporting\LocalDumps\Chrono.exe" | Out-Null
  Set-ItemProperty "HKLM:\SOFTWARE\Microsoft\Windows\Windows Error Reporting\LocalDumps\Chrono.exe" DumpFolder "$env:LOCALAPPDATA\CrashDumps" -Type ExpandString
  Set-ItemProperty "HKLM:\SOFTWARE\Microsoft\Windows\Windows Error Reporting\LocalDumps\Chrono.exe" DumpType 2 -Type DWord
  ```

  The exe and PDB for `241d17f` are kept in
  `Documents\Chronus install-backups\symbols-1.1.0-241d17f\` (the release build for 1.1.1
  replaces the copies in `target\release`).
- **Real sleep and resume.** The machine wasn't put to sleep. Resume was simulated with window
  messages, which don't crash the app on their own.
- **Google Drive, Calendar, Things and MacroTrack against their services.** No sign-ins were
  used; their unit tests and timeouts were checked.
- **The installer.** Unchanged since its last audit; not rebuilt.
- **A long soak of the patched build** beyond what's in §2 and §3. The 7-day gate above covers it.

## 7. Changes made during the audit

- This file, and the reproduction harness in `docs/audits/v1-evidence/crash-repro/`
  (`stress.mjs`, `traymenu.ps1`), on branch `audit/1.1.1-release`.
- The patched test build was made from a copy of `241d17f` outside the repo. The repo's code,
  `target/release` and the installed app are unchanged.
- `runtime.cjs` rewrites `v1-evidence/runtime-results.json`. It was restored afterwards, as were
  two stray `Cargo.lock` files that `cargo test` created in the crates.
- Throwaway test profiles were deleted afterwards. While testing, Chronus windows and the tray
  menu opened and closed on the desktop (Remote Control was on, at the owner's request).
