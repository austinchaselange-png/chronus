# Chronus release checklist

## 1.1.2 (2026-11-24)

Release: **Chronus 1.1.2**, tag `v1.1.2` on `c48bd02` (`main`, PR #5, which includes the
untagged 1.1.1). Built with `build-installer.ps1 -RequireClean`:
`tauri/dist/Chronus_1.1.2_x64-setup.exe`, SHA-256 `4c793f1b7635cab3e9ad2380cc52bc08c166531d14cdf8637dcbbdb259b9f687`,
unsigned. Fixes: [2026-11-24 audit](chronus-full-audit-2026-11-24.md).

| Check | Result |
|---|---|
| CI on PR #5 (format, lint, JS 123, Rust 85 + 36 + 25, clippy, smoke 82, cargo audit) | PASS |
| `e2e.js` firstrun, mouse, sessionend, snap, crash (20 s per workload) on the release build | PASS. All app commands work through the new allow-list. |
| Installed and seven days of use | NOT TESTED yet. The owner installs with `tauri\install.ps1`. |

The 1.1.0 checklist follows.

# Chronus 1.1.0 — release checklist

Date: 2026-11-11. Release: **Chronus 1.1.0** (`tauri/dist/Chronus_1.1.0_x64-setup.exe`).
Previous candidate: 1.0.4-rc.1 (2026-11-10); its results are kept where they still apply.

Each line is **PASS** (checked, with evidence), **FAIL** (checked, not met) or
**NOT TESTED** (could not be checked here; the reason is given). Finding numbers refer to
[`CHRONUS-V1-AUDIT.md`](CHRONUS-V1-AUDIT.md) (section 0 has the 1.1.0 status of each).
Installer details are in [`tauri/INSTALLER-README.md`](../../tauri/INSTALLER-README.md).

## Verdict

**READY as the owner's own 1.1.0 release. NOT READY for public distribution.**

Fixed since the 1.0.4-rc.1 checklist: failed saves are retried (F-01), Windows session end
runs the save handshake (F-02), All Time (F-03), sleep phrases (F-04), the Overview chart
(F-07), the test suites (F-10), neutral starter and welcome card (F-12), Things and
MacroTrack panels hidden unless switched on (F-14), the three dependency advisories (F-15),
publisher name (part of F-16), and the build comes from a commit (F-18).

What still blocks a public release:

1. Unsigned installer and program; no licence (F-16).
2. Google Drive and Calendar still need the user's own Google OAuth client (F-14), and
   whether the unofficial Things client should ship publicly is undecided.
3. Never tested on a clean machine, on Windows 10, without WebView2 or offline.
4. Not pushed or tagged (deliberately, for now).

## 1. Data safety

| Requirement | Result | Evidence |
|---|---|---|
| Saves are atomic; a kill mid-save never corrupts the file | PASS | `runtime.cjs` kill ×8 on the 1.1.0 build: every file valid, every acknowledged edit on disk, no temp files |
| Every edit reported as saved is on disk | PASS | same |
| A damaged tracker is refused, not overwritten | PASS | `runtime.cjs` corrupt: file untouched, no main window |
| Quit saves pending edits | PASS | `runtime.cjs` quit: exit 0, cell and note on disk |
| Totals are arithmetically exact; weeks and streaks survive clock changes | PASS | `invariants.cjs`: 52/52 in America/New_York and Europe/London |
| A failed save is retried | PASS | `runtime.cjs` lockedsave: toast "Could not save. Chronus will keep trying.", the blocked edit reached disk with no further edit, label back to "Saved"; `save-retry.test.cjs` |
| Old failed-save copies are cleaned up | PASS | Rust `integrity::failed_temp_tests` (older than a day removed, others kept). Fresh `.failed` files from the lock test remain, as designed |
| Pending work is flushed when Windows ends the session | PASS (simulated) | `e2e.js sessionend`: with the file locked, an edit stayed pending; `WM_QUERYENDSESSION` + `WM_ENDSESSION` sent to the window; the edit was on disk when the message returned (page answered in 83 ms), no dialog, page still usable. A real sign-out was not performed |
| "All Time" statistics are correct for new users | PASS | `all-time.test.cjs`; `invariants.cjs` 7a |
| Installing, upgrading and uninstalling never alter the tracker | PASS | Test build 1.1.0: tracker hash `F6B0EAF7…2699` identical after quit, relaunch, reinstall while running, and uninstall |

## 2. Installer

Tested 2026-11-11 on the build PC (Windows 11 Pro), driving the real wizard with
`wizard.ps1`, never `/S`. *Test build* = "Chronus Installer Test" 1.1.0 (same code and
installer script, own name and data folder). Screenshots: `docs/audits/v1-evidence/installer-shots/110-*.png`.
Rows not re-run for 1.1.0 keep their 1.0.4-rc.1 result and say so.

| # | Requirement | Result | Evidence |
|---|---|---|---|
| 1 | Clean production build | PASS | `build-installer.ps1 -RequireClean` from the committed tree |
| 2 | Installer holds only the program, uninstaller and WebView2 bootstrapper | PASS (rc.1) | 7-Zip listing of the rc.1 installer; no change to what is bundled |
| 3 | Welcome page: logo, name, version, description | PASS | `110-01-welcome.png` |
| 4 | Install location page with a sensible default and Browse | PASS | `110-02-location.png`; bottom line now "Copyright © 2026 Chase Coyne" |
| 5 | Progress and details | PASS | |
| 6 | Finish page: launch and desktop-shortcut options | PASS | `110-03-finish.png` |
| 7 | Installs without administrator rights | PASS | No UAC prompt; per-user paths, `HKCU` only |
| 8 | Installed program runs | PASS | *test build* from the Start menu and desktop shortcuts |
| 9 | Start menu and desktop shortcuts created and working | PASS | `install-state.ps1` |
| 10 | Add/Remove Programs entry: name, version, publisher, icon, uninstall command, size | PASS | "Chronus Installer Test 1.1.0, publisher 'Chase Coyne'" |
| 11 | Create and save data in the installed app | PASS | *test build*: 2 h logged with a note, "Saved" |
| 12 | Close and reopen keeps data | PASS | quit with `--quit`, reopened from the desktop shortcut, entry and note present |
| 13 | Reinstall while the app is running | PASS | *test build*: the installer ran `--quit`, the app closed through its normal path, tracker hash unchanged |
| 14 | Upgrade to a higher version | PASS (rc.1) | rc.1 → rc.2 test; real upgrade 1.0.3 → 1.1.0 is section 7 |
| 15 | Uninstall removes program, shortcuts and registry entry | PASS | `install-state.ps1` after uninstall |
| 16 | Uninstall keeps user data by default | PASS | data folder and tracker hash unchanged |
| 17 | No orphaned shortcuts or program files | PASS | The remembered install folder now sits under `HKCU\Software\Chase Coyne\<name>` (named after the publisher) and stays unless the data box is ticked, as before |
| 18 | Reinstall after uninstall finds existing data | PASS (rc.1) | |
| 19 | Explicit data removal is deliberate | PASS (rc.1) | |
| 20 | Installed real program passes reliability checks | PASS | `runtime.cjs` on the 1.1.0 build: first run 1.1 s to ready, quit, kill ×8, lockedsave, corrupt, hostile (18 places, 0 leaks), 5-year dataset |
| 21 | The owner's real install is unaffected by testing | PASS | Every test used `CHRONO_TEST_USER_DATA` or the test build; the owner's Chrono kept running until the planned upgrade |
| 22 | Signed installer | **FAIL** | No certificate |
| 23 | Install on a clean machine / Windows 10 / without WebView2 / offline | NOT TESTED | No such machine or VM |
| 24 | Replacing the script-installed copy in `Programs\Chrono2` | PASS | Section 7 |
| 25 | Silent (`/S`) and passive (`/P`) installs | NOT TESTED | Not needed for the wizard |

## 3. First run

| Requirement | Result | Evidence |
|---|---|---|
| App starts after install with no setup steps | PASS | |
| A new user is told what Chronus does and how to make a first entry | PASS | Welcome card: cells, drag then type or click, data file path, Settings → Data → Export (`110-04-first-run-card.png`) |
| The welcome card appears once and never for an existing tracker | PASS | *test build*: shown on first launch, gone after "Got it" and a relaunch; `e2e.js firstrun`; `starter-data.test.cjs` |
| Starter activities suit a general user | PASS | Sleep; Work, Study, Commute; Exercise, Meals; Friends & family; Reading, TV & games, Hobbies; plus "Not tracked" |
| Integrations shown are usable by a new user | PASS (partly) | Things and MacroTrack hidden for a new tracker. Calendar still shown and still needs the user's own Google OAuth client |

## 4. Versioning and metadata

| Requirement | Result | Evidence |
|---|---|---|
| One version across `tauri.conf.json`, `Cargo.toml`, exe, installer, Add/Remove Programs, in-app label | PASS | 1.1.0 everywhere |
| Higher than the installed 1.0.3 | PASS | 1.1.0 |
| Product name consistent | PASS (with a note) | "Chronus"; the exe and data folder stay `Chrono` so existing data is found |
| Publisher name is real | PASS | "Chase Coyne" |
| Copyright | PASS | "Copyright © 2026 Chase Coyne" |
| Licence | **FAIL** | None in the repository (F-16) |
| Build is reproducible from a commit | PASS | `-RequireClean` build from the local commit; not pushed or tagged |

## 5. Security

| Requirement | Result | Evidence |
|---|---|---|
| Installer and program are code-signed | **FAIL** | No certificate (F-16) |
| Installer needs no administrator rights | PASS | |
| SHA-256 published with the artifact | PASS | `tauri/dist/*.sha256` |
| No known-vulnerable dependencies | PASS | `cargo audit`: 0 vulnerabilities; 8 warnings (unmaintained/unsound/yanked, listed in the audit's section 0) |
| `cargo audit` runs in CI | PASS | `.github/workflows/ci.yml` |
| App has no unnecessary network access or permissions | PASS | Unchanged; Things and MacroTrack do no work while switched off |
| User text cannot inject markup | PASS | `runtime.cjs` hostile; the welcome card sets the path as text (`starter-data.test.cjs`) |
| Developer-only tools are not shipped | PASS | |

## 6. Tests and documentation

| Requirement | Result | Evidence |
|---|---|---|
| UI scripts parse | PASS | `node --check` on all 43 |
| JavaScript unit tests | PASS | `node --test tauri/tests/*.test.cjs`: 86/86 |
| Rust unit tests | PASS | 59 passed, 1 ignored (needs a real Things cache) |
| Clippy, warnings as errors | PASS | `--all-targets --features parity-tool` |
| UI smoke test | PASS | 69/69, date-independent |
| End-to-end phases | PASS | `e2e.js firstrun`, `sessionend`, `mouse` |
| End-to-end suite runs in CI | **FAIL** | The e2e phases need a built exe and a desktop; CI runs unit, smoke and `cargo audit` only |
| Installer build documented | PASS | `tauri/INSTALLER-README.md` |
| User-facing documentation (how to use, privacy) | PASS (partly) | The welcome card covers the basics; no privacy statement yet |

## 7. Upgrade of the owner's installed copy

Done 2026-11-11 with `Chronus_1.1.0_x64-setup.exe` (built from commit `9829135` with
`-RequireClean`, SHA-256 `ea7f5b6f4bf58f41652c5614024735d8f896be10f9e990aa3fe5abcb4c7a269b`, unsigned).

| Step | Result | Evidence |
|---|---|---|
| Running 1.0.3 asked to quit with `Chrono2\Chrono.exe --quit` | PASS | No Chrono.exe running after 1 s; nothing was killed |
| Backup of `time-tracker.json` and sign-in files | PASS | `install-backups\20261111-113944\` (tracker, `calendar-account.dat`, `things-account.dat`, `drive-sync.json`; `folder-sync.json` did not exist). Tracker SHA-256 `C506E88A…98DF` matches the live file |
| Installed through the wizard, default folder, "Open Chronus now" | PASS | `%LOCALAPPDATA%\Chronus`; `110-real-01-welcome.png`, `110-real-02-finish.png` |
| One Chrono.exe, running from `%LOCALAPPDATA%\Chronus` | PASS | |
| `startup.log` reaches "page ready" | PASS | 1.7 s after launch |
| Version | PASS | `chrono=1.1.0` in `startup.log`; exe product version 1.1.0 |
| Tracker unchanged until edited | PASS | SHA-256 after launch equals the backup's |
| Welcome card did not appear | PASS | Checked on screen; the Things panel stayed on, as intended for an existing tracker |
| Start menu shortcut repointed | PASS | `Chronus.lnk` → `%LOCALAPPDATA%\Chronus\Chrono.exe` |
| Old copy removed | PASS | `%LOCALAPPDATA%\Programs\Chrono2` (Chrono.exe and Chrono.previous.exe) deleted after the checks above. The taskbar pin must be unpinned and pinned again by hand |

## 8. Not tested, and why

- **Clean machine, Windows 10, no WebView2, no internet, second user account, high DPI, ARM64:** no VM or second PC.
- **Code signing:** no certificate.
- **A real Windows sign-out or shutdown with Chronus in the tray:** it would end the owner's session; simulated with the same window messages instead.
- **Google Drive, Calendar, Things, MacroTrack against real services:** would use real accounts.
- **Silent and passive install modes, automatic updates** (no updater exists).
- **A screen reader.**
