# Chronus technical audit and repair — November 1, 2026

## Source identification and safeguards

- Authoritative working source: `C:\Users\Win 11\Downloads\projects\chrono-app\tauri`.
- Framework: Tauri 2, Rust backend, plain JavaScript/HTML/CSS frontend without a bundler. Lockfile resolves Tauri 2.12.4. Local build toolchain is the installed Rust toolchain; dependencies were not upgraded.
- Both `src-tauri/Cargo.toml` and `src-tauri/tauri.conf.json` declare **1.0.0**, and the installed executable also reports 1.0.0. Historical handoffs describe Chrono 2.4 / Chronus 2.5.x; those labels are not reliable current executable version metadata. This repair does not invent a new semantic version.
- Baseline local Git: clean `master`, HEAD `89a4aad934c012348f4be2450fd8c08b0c0fb8c9`, October 29, 2026, with MacroTrack integration and Chronus branding. No remote configured in this working repository. Its three commits are a separate local lineage.
- Active installed app at discovery: `%LOCALAPPDATA%\Programs\Chrono2\Chrono.exe`, matching the October 29 release build by file size/time. Installation was subsequently explicitly requested by the user; see the delivery addendum.
- `chrono-app/src` is the older Electron 1.4.6 source. `projects/chrono` contains older Chrono archives/builds, and its root package.json actually identifies MacroTrack 2.6.0. Backups, old icon copies, Desktop source archives, and unpacked executables are not current editable source.
- Read-only GitHub checks confirmed private `austinchaselange-png/chrono`, main at `aa5362d095c2cd6391e993926e77a38d538c44f2`. That import contains Electron `src/` 1.4.6 **and** an older `tauri/` application whose manifest says Chrono 2.0.0. It is a related historical snapshot, not the most recent local source.
- Current user instructions explicitly authorize edits/tests/builds, overriding the older audit-only AGENTS.md for this assignment. Tests and manual operations did not write to production Google/Things/MacroTrack services. Normal configured background behavior during the subsequently authorized app close/relaunch is separate from those tests.
- Before editing, the clean source was archived as `source-before-89a4aad.zip` and complete Git history as `history-before.bundle` in `C:\Users\Win 11\Documents\ChatGPT\INBOX\CHRONUS-AUDIT-2026-11-01`. The source archive SHA-256 is `9DCE8473BDBCDE22C387F1651D5A8C8AA674C7E63749F2DE05A81DBBD88DAE35`. These private local backups are excluded from distribution.
- Tests use synthetic data and isolated browser/desktop profiles. The live tracker and recovery directory were excluded from testing. The subsequently authorized installation uses a protective full backup and byte-hash comparison without exposing records or credentials. The executable, folders, application identifier, and existing profile names retain Chrono for compatibility; the product already displays Chronus.

## Screenshot checklist and repairs

The supplied screenshot contains exactly two issues:

1. “daylight savings has happened and it has messed up how the google calendar shows events on my spreadsheet. fix that.”
2. “have ‘away fill’ notification disappear when sleep or cells are manually filled in during time that was away from pc”

| Issue | Expected / existing behavior and cause | Implemented repair | Verification / status |
|---|---|---|---|
| 1. Calendar events shift on DST dates | A 09:00–10:00 event should occupy cells 18–19. Elapsed milliseconds since local midnight placed it at 10:00 on November 1, 2026, and 08:00 on March 8 in New York. Calendar rules had the same calculation and could log the wrong hour. | One shared conversion maps actual event occurrences to the existing 48 local clock cells. Timeline bars, click selection, planning and automatic logging share it. Repeated hours share their existing cells; skipped-hour cells remain empty. Existing rule midpoint rounding remains. No timezone offsets are hard-coded. | Twenty calendar regressions, including actual timeline rendering/click and rule flows, UTC and Lord Howe half-hour DST. Browser tests render and log the correct New York cells for spring and fall. Resolved in source. |
| 2. Away notice persists after logging | Notice should disappear once the away period is covered, remain for unresolved gaps, and preserve existing entries. The old notice had no tracked interval or reconciliation and its fill path selected a whole range, including logged cells. Overnight intervals were truncated. | Track the away interval; recalculate its complete, currently empty half-hours after every edit/render and before action. Suppress already covered periods, dismiss when filled, preserve partial gaps and manual entries. Sleep/Unplanned performs one undoable edit on exact empty keys. Choose selects one contiguous empty gap at a time because the existing editor selects rectangles. Includes overnight/DST handling and disabling/dismissal. | Thirteen focused away regressions and actual browser tests for manual fills, Sleep, partial gaps, Choose, undo/redo, existing entries and minimum window size. Resolved in source. |

## Additional confirmed defects repaired

| Finding | Cause and correction | Evidence |
|---|---|---|
| UTF-8 BOM tracker loads but cannot checkpoint/save/migrate | Loader accepted BOM, snapshot parser did not. Checkpoints now reuse the loader's validated parser and retain exact original recovery bytes. | Synthetic BOM load → checkpoint → edit → save → restore and legacy migration tests. |
| Concurrent Drive settings writes can persist stale state | Mutex was released before writing a cloned snapshot; memory changed even if persistence failed. Serialize the complete transaction, write durably, commit memory only after rename, then emit outside the lock. | Concurrent synthetic patches leave disk equal to memory; forced failure leaves both prior state and prior file intact. |
| Things falsely reports disconnect when credential deletion fails | Deletion errors were ignored after clearing the session, permitting credentials to reload next launch. Delete first; report failure and preserve current session; missing file counts as success. | Existing/missing file tests and deterministic failed deletion with a fake session. |
| Bundled starter includes logged history | The shipped initial-data.json was a spreadsheet-derived history with 11,557 populated cells. Replaced distributable starter with activity definitions and no history, notes, mood, account settings or personal records. Existing saved trackers still take precedence. Original source remains in local backup. | Starter privacy regression; browser empty-profile launch; final executable uses the sanitized seed. No history rewriting of the pre-existing private GitHub repository. |
| Global shortcut conflict aborts startup | Eager plugin registration of Ctrl+Alt+L could abort initialization when the key was already registered. Registration now occurs after preferences load through the existing error-reporting command; disabled preferences are honored, conflicts show a warning, and isolated test profiles never register system-wide keys. An already-ready script also synchronizes the preference. | Actual failed relaunch established the problem; installed plugin source confirms the initialization cause; seven shipped-script regressions cover preferences, collision/retry and load order. Final native checks repeated after rebuild. |
| Installer accepts a failed close and stale process as success | The WaitForExit pipeline filtered false values, then tested that false result as a condition, accidentally taking the success branch when a process remained alive. Its postlaunch check also accepted the old process at the replaced path and only warned on failure. | Replaced with fresh process polling and refusal to replace while any process remains. Require a new PID/start time, fresh matching startup log, page-ready marker, no startup failure and unchanged tracker hash; failed verification throws. A pure PowerShell reproduction confirmed the old false-result bug. |

## Architecture and risk assessment

The frontend keeps the tracker in shared application state, normalizes it in core.js, and routes normal edits through performEdit for validation, undo and autosave. Small modules add Calendar, Things, MacroTrack, recurrence, review, notes and beta features. app.js remains large and globally coupled; focused edits are safer than a broad refactor here.

The Rust repository validates data, writes verified temporary files, keeps recovery points, checks restore checksums and rejects stale generations. Restore and Drive replacement advance generation; checks are repeated under the repository mutex. No normal save/restore data corruption was demonstrated. OAuth uses state/PKCE, refresh credentials are encrypted using Windows protection, Calendar scope is read-only, and the webview has a restrictive CSP and narrow window permissions. Inputs/colors and imported tracker payloads are validated. These observations are not a security certification.

Significant residual engineering risks, separate from repaired screenshot defects:

- **Cross-device Drive race:** remote metadata is read before an unconditional upload, without a version precondition (`src-tauri/src/drive.rs`, find_remote/upload). Two devices writing in the intervening window could overwrite one another. Code-established race, not an observed production loss; needs a conditional-write protocol and mocked concurrent-server tests.
- **Cross-process MacroTrack race:** a process-local mutex and last-byte recheck do not make the check-and-rename atomic against MacroTrack's process (`src-tauri/src/macrotrack.rs`, apply_in). Needs coordination shared by both applications. No live cross-app test was performed.
- **Calendar account switch race:** generation checks and subsequent cache mutations use separate critical sections (`src-tauri/src/gcal.rs`, calendars/events). An old request completing at disconnect may repopulate an old cache. Not reproduced against an account; tighten with a generation-checked cache transaction.
- **Test coverage limits:** existing native integration phase depends on absent `../build/integration-runner.js`; the real Things cache test is deliberately ignored. Account OAuth, live sync conflicts, phone-side Things writes, and live MacroTrack coordination were not exercised. Native mouse/persistence checks and synthetic issue tests provide the relevant local regression evidence instead.

Lower-priority improvements (not prerequisites for these repairs):

- Export filenames use UTC rather than the user's local date (`lib.rs::today_utc`, browser storage.export).
- A second normal launch can truncate startup.log before the single-instance check (`lib.rs::run`).
- Bulk checkpoint comparison omits newer plan/project/mood/energy fields; hashing still saves them. This affects checkpoint granularity, not demonstrated persistence loss (`integrity.rs::compare_payloads`).
- Recovery listing cache does not include manifest contents in its cache key; restore independently validates files (`repository.rs::list_revisions`).
- Declared Rust minimum 1.80 is inconsistent with existing use of is_none_or (stable since 1.82). Current-toolchain builds work; the declared minimum was not tested.
- Automated accessibility coverage is limited. Existing keyboard/mouse flows and the minimum desktop dimensions are checked, but no screen-reader acceptance or broad device testing is claimed.
- Existing Clippy maintainability/style warnings remain. There is no configured JavaScript lint/type-check pipeline; all UI scripts were syntax checked. No dependency upgrades or CSS changes were made.

## Changed files

| File | Reason |
|---|---|
| src-tauri/src/repository.rs | BOM-compatible checkpoints plus two persistence regressions. |
| src-tauri/src/drive.rs | Serialized state persistence, failure rollback, two synthetic regressions. |
| src-tauri/src/things.rs | Honest disconnect failure handling, two synthetic regressions. |
| src-tauri/src/lib.rs | Defer optional global shortcut registration so a conflict cannot abort initialization; isolate test hotkeys. |
| ui/calendar-panel.js | Shared DST-safe event-to-cell conversion. |
| ui/timeline-events.js | Use corrected ranges for bars and click targets. |
| ui/calendar-rules.js | Use the same ranges for planning/auto-log. |
| ui/beta-features.js | Reconcile away prompt; safe exact-cell actions; overnight/DST intervals. |
| ui/app.js | One successful-edit hook to reconcile away notice immediately. |
| ui/quick-log.js | Synchronize shortcut preference even if the script loads after the ready event. |
| ui/data/initial-data.json | Empty distributable starter, retaining activity palette. |
| tests/calendar-dst.test.cjs | Calendar mapping, interactions and rule regressions. |
| tests/away-fill.test.cjs | Away detector and edit-path regressions. |
| tests/starter-data.test.cjs | Reject personal history in the distributable seed. |
| tests/quick-log-hotkey.test.cjs | Shortcut collision, preference and startup-load-order regressions. |
| tests/issue-runtime.mjs | Actual browser/desktop issue interactions and screenshots. |
| tests/ui-smoke.mjs | Exercise and assert the real appearance preference, preventing falsely labelled light-theme checks. |
| tests/e2e.js | Check saved planning metadata for past cells; their future-only tint is intentionally absent. |
| install.ps1 | Require confirmed shutdown and a fresh successful launch; reject false installation success. |
| audits/chronus-audit-2026-11-01.md | This evidence/limitations report. |

Publication integration additionally updates the remote root README and replaces only its old tauri subtree with this source. Existing root Electron src and Git history remain preserved. Generated build products, profiles, backups, credentials and tests/results are not committed.

## Verification record

- Baseline browser smoke: **65/65 passed** in Edge across eight views, Settings, panels, editing, recurrence, reviews and related workflows. Visual inspection later revealed its nominal light-theme pass actually reset to the system theme; the harness was corrected.
- Post-repair browser smoke with sanitized starter and actual theme assertions: **67/67 passed**, including both light and dark appearances. Light and dark screenshots were visually inspected.
- Focused JavaScript regressions: calendar **20**, away **13**, starter **1**, shortcut **7** (**41/41 passed** after the startup repair).
- Browser issue runtime: **19/19**, zero browser errors; screenshots reviewed at 1440×900 and 900×680.
- Rust suite: **34 passed, 0 failed, 1 deliberately ignored**; binary/doc targets contain no additional tests. Includes six new persistence/account tests. Offline, synthetic fixtures only.
- All 31 UI JavaScript files pass node --check. git diff --check passes (Git may print normal LF/CRLF conversion notices).
- Native debug mouse/keyboard suite initially failed three stale assertions expecting a future-only tint on past cells. The saved planned flags and tooltips were intact. Correcting the test to check persisted planning metadata produced a passing rerun, including clipboard, simultaneous activities, notes, undo/redo, resizing, normal close, relaunch and persistence. No app styling/behavior was changed for this test.
- Native debug issue suite: **21/21 passed**, including real backend save and parsed on-disk fixture verification. A warm-start rerun had a clean startup log. The initial test reload had aborted in-flight startup requests; the harness now waits for initial readiness before reloading.
- Synthetic 365-day native debug performance test: **60 edits passed**, 2,692 main-thread samples, median 2.8 ms / p99 7.4 ms / maximum 52.8 ms. Keystroke-to-paint median 20 ms / maximum 103 ms. No renderer errors; final state saved. This is a local run on this PC, not a general performance guarantee.
- Clippy (offline, all targets): exit 0, **9 existing library warnings**, repeated for tests. The one warning introduced by a new test assertion was corrected and the lint run repeated; no new warning remains. Warnings include an existing minimum-Rust-version mismatch and maintainability/style suggestions.
- Syntax validation additionally covered all seven test scripts (38 JavaScript files total), with no syntax failures.
- Final release build, native runtime and final Clippy status: completed in the delivery addendum below.

## Readiness

Both reported issues and the additional bounded defects above are repaired with regression coverage. Typography, colors, CSS and navigation are preserved. The build is suitable for local use subject to the documented integration/concurrency limits. Account integration tests used fixtures; no manual production-service operation was performed. The owner's subsequent installation request is recorded below. Normal configured background behavior on closing/relaunching the real app is separate from the isolated tests.

### Delivery addendum

- The initial frozen issue-repair release built successfully in **6m 33s** with SHA-256 `CA182D31D889A741B493DC038E156B84B2DD5A20E1A4781C711BEE7D3938A7A6`. It passed the checks below and was installed, but a production relaunch exposed the existing startup/installer bugs described above. The old window was closed through its actual normal UI, and that issue-repair build then launched successfully with the tracker unchanged. It is superseded by the startup-hardened final executable recorded below. The earlier 8m 27s build was rejected for stale embedded assets and was never installed or published.
- Final release native issue suite: **23/23 passed**, clean startup log, zero renderer errors/panics, actual backend save and parsed on-disk fixture checks, and successful normal close. All **35** embedded UI resources match reviewed source: 31 scripts byte-for-byte; HTML compared after normal Tauri CSP-nonce insertion; CSS compared using the documented WebView2 resource-text decoding; the Rust-provided starter matches the sanitized JSON exactly and contains no days/history.
- Final release native mouse/keyboard suite: **passed**, including clipboard, simultaneous activities, saved planning metadata, note input, undo/redo, resize, close handshake and relaunch persistence.
- Final release screenshots were inspected for away-notice removal after manual sleep assignment and correct spring/fall calendar placement. Minimum desktop dimensions 900×680 retain the established horizontal tracker scrolling.
- Physical Windows sleep/resume and live Google synchronization were **not** exercised. Idle timing uses controlled clocks and an idle-only test stub; calendar fixtures are controlled events. Actual release rendering, edit/history and persistence code execute in the desktop app.
- The Luna medium packaging subagent independently ran the initial **34/34** focused regressions and **67/67** browser checks from the separate publication checkout and compared included source hashes against the working source. The startup repair adds seven regressions. Legacy root `src/` remains identical to the pre-existing remote tree; distribution ZIPs include only current source. Credentials, live profiles, recovery backups and build caches are excluded.
- Installation completion is recorded below; package checksums and publication identifiers accompany the release.

### Startup-hardened final verification

- Final build including the startup repair: **exit 0**, **12m 22s**, offline release build using the existing target cache. Executable size **17,374,208 bytes**; SHA-256 **`A0287ED0AE18D599FB475E5A9C2C116709CDDB5A4FEA55DEDF2CEDCED1BEFDF8`**.
- Focused JavaScript **41/41**, browser smoke **67/67**, Rust **34 passed / 1 intentionally ignored**, and Clippy **exit 0 / 9 existing warnings** after the startup change.
- Final release native issue suite **23/23 passed** in a serial rerun, with all 35 reviewed resources matching, native save/disk verification, clean startup and normal close. Final release native mouse/keyboard/clipboard/relaunch suite also **passed**.
- Running the two native suites concurrently produced an IPC custom-protocol fallback diagnostic in the issue harness during its deliberate page reload/clipboard initialization. All functional checks passed, but the strict log check rejected that run. The isolated serial rerun passed with a clean log. This is retained as a test-harness limitation, not presented as a clean concurrent run.
- The shortcut collision tests exercise the shipped UI with a simulated native command, supported by review of the actual installed plugin initialization source. The production startup failure supplied actual collision evidence; the test suite does not claim a separately forced OS-level collision after repair.

### Authorized installation — confirmed

- The requested Luna medium subagent installed the exact startup-hardened executable over `%LOCALAPPDATA%\Programs\Chrono2\Chrono.exe` using the repaired installer and **FullBackup**. Installer **exit 0**.
- Final full backup: `C:\Users\Win 11\Downloads\projects\chrono-app\install-backups\2026-11-01-100230`. The earlier backup at `2026-11-01-094015` also retains the original pre-task executable and tracker/recovery data. These backups remain local and are excluded from publication.
- Exactly one new production process, PID **12468** (started November 1 at 10:02:45 local), was running from the installed path. Its PID matches the fresh startup log, which reaches **page ready** with no Tauri startup failure.
- The lead independently confirmed installed executable SHA-256 **A0287ED0AE18D599FB475E5A9C2C116709CDDB5A4FEA55DEDF2CEDCED1BEFDF8**, one process, successful readiness and tracker byte-hash equality against the post-close full backup.
- The installed Ctrl+Alt+L quick-log chooser was opened and dismissed with Escape without selecting an activity. The tracker still matched the backup afterwards. Existing styling and populated timeline remained intact.
- No manual production integration action was invoked. The real app may perform its ordinary configured background behavior on close/start.

The repaired build is installed and running. Both screenshot issues are resolved in the verified executable. The documented cross-device/cross-process integration risks and untested live-account scenarios remain next engineering priorities; this report does not certify those integrations.
