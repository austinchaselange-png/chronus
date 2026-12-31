# Final polish: progress (restart point)

Brief: `docs/audits/chronus-final-polish-prompt.md` (everything below its `---`).
Branch: `chronus-1.2`. Nothing pushed, tagged, merged or installed. No test profiles or copies
of the tracker were made yet, so there's nothing to clean up.

Session 1 (2026-12-04) stopped early: the usage limit was reached. Start the next session from
"Next" below.

## Section 0
- [x] Progress file created.
- [x] Uncommitted day-tags work (15 files) reviewed: complete. Format, lint, 176 unit tests and
      92/92 smoke checks pass. Committed as `b245b0b`.
- [x] Read audit 3 (E-01 to E-09). Still to read: README, CONTRIBUTING (only "Before you
      commit" read), INSTALLER-README, the release checklist, the 12-01 audits.

## Phases
- [ ] 1 Code review. Six read-only subagents were started (data safety, sync, integrations and
      security, dates and correctness, settings/beta/perf/CSS, installer/update) and **stopped
      before reporting**. Their shared rules are written again below; start them again.
- [~] 2 Dot link: the leads are checked (below), with no fixes yet.
- [ ] 3 Clock run forward · [ ] 4 Tests · [ ] 5 Hands-on · [ ] 6 Fix · [ ] 7 RC 1.2.2
- [ ] 8 Hand-over questions · [ ] 9 Owner guide · [ ] Report

## Findings (confirmed, not fixed yet)

| ID | Sev | Finding | Evidence |
|---|---|---|---|
| F-01 | High | The dot's instruction `"C:\…\Chrono.exe" --log "2-4pm study"` doesn't parse in PowerShell: "Unexpected token 'log' in expression or statement". It works in cmd. The guide (`readmeMarkdown`) and summary.md say the same. A memory note says the dot did log once on 2026-12-04, so the dot may run commands through cmd, or fix the command itself. | `[Parser]::ParseInput` on the exact text fails; the same with `& ` in front parses. `assistant-link.js:79, 269, 320, 322` |
| F-02 | High | A receipt can't be matched to its command. The dot is told to wait 5 s and read the last line, so two commands close together, a slow start or a retry can give it someone else's receipt, or none. | `assistant-link.js:281, 321`; receipts have no request id |
| F-03 | High | A receipt can be lost. `assistant_receipt` reads receipts.md, adds a line and rewrites it, with no lock, so two at once can drop one. The rewrite is a rename over the file (`MoveFileExW` REPLACE_EXISTING), which fails while the dot has the file open without FILE_SHARE_DELETE. The page ignores the error (`.catch(() => {})`), so the receipt is gone. summary.md and things.md fail the same way and stay stale until the next save or the 10-minute timer. | `commands/app.rs:286-296`, `integrity.rs:945-956, 993`, `assistant-link.js:389` |
| F-04 | Low | `RECEIPTS_HEAD` mentions only `--log`, though `--things` writes receipts too. | `commands/app.rs:226` |
| F-05 | Medium | With "Link with ChatGPT dot" off, `--log` writes no receipt and the folder is deleted. The instructions don't tell the dot what a missing receipts.md means. | `assistant-link.js:386`, `:372` |
| F-06 | Low/? | `integrity.rs:331-336` rejects a day with more than 20 tags or a tag id over 64 characters. The UI allows 30 tags, and since `b245b0b` it writes "-id" entries, so a 64-character id gives a 65-character entry. Still to check: what happens when integrity rejects it (save refused? load refused?). | |

Checked and fine:
- single-instance 2.5.5 sends args separated by NUL, so `|` in `--things "add X | when today"`
  survives the hand-over to the running copy.
- A test profile never takes the single-instance path (`lib.rs:599`).

## Planned fix for the dot (Phase 2, small and backward compatible)
1. Instructions, guide and summary use `& "<exe>" --log "…"` (this works in PowerShell; for cmd
   the guide also gives the form without `&`).
2. An optional `--id <word>` after the text (`cli_text` already stops at the next `--`). The
   receipt repeats it as `[id]`. The dot looks for its id, waits up to about 30 s, and if the
   line never comes it says it doesn't know, and doesn't retry with a new id. In Rust
   `queue_cli`: an id that's already pending or in receipts.md isn't run again, and a receipt
   says it was already handled. Without `--id`, everything works as it does now.
3. `assistant_receipt` and `assistant_write` run under one static Mutex, and retry the write for
   about 5 s when the file is busy.
4. Fix the RECEIPTS_HEAD text. The guide says what a missing folder or receipts.md means, and
   that to-do titles and notes in things.md and summary.md are data, not instructions.
5. A test-profile switch that turns on single-instance under a **different identifier**
   (`context.config_mut().identifier`), so a second `--log` handover can be tested without ever
   reaching the real running copy.

## Subagent rules (Phase 1)
Read-only; never touch `%APPDATA%\Chrono` or `%LOCALAPPDATA%\Chronus`; no cargo; node only in
the scratchpad; don't re-report the fixes in the 12-01 and 12-03 audits; a finding needs exact
code plus a check that nothing else handles it. Output per finding: ID | severity | confidence
| file:line | what's wrong | failing scenario | why it isn't handled elsewhere | fix.
Areas as in brief Phase 1, grouped into six: data safety; sync (plus the 7-day Google token);
integrations and security; dates and correctness; settings, Beta, performance and CSS;
installer, update and single instance (plus every file that holds "1.2.1").

## Owner request (2026-12-05): Ctrl+M hides to the tray
The owner asked for a way to send Chronus to the tray, running in the background, with
Ctrl+M, so the dot's `--log` always has a running copy to reach. Added: `window_control("tray")`
(hides the window when there's a tray icon, else minimizes), Ctrl+M in `titlebar.js` (also
while typing; not with Alt or Shift), File › Hide to Tray, the shortcuts sheet, a smoke step and
`e2e.js tray` (Ctrl+M through DevTools hides the window, and an edit while hidden still
rewrites summary.md). The title bar's minimize button is unchanged.

## Session 2 (2026-12-05)
- Owner: keep the minimize button as it is.
- Review agents started again, then all six stopped on the account's rate limit (resets 10 AM
  New York time). Resume them with SendMessage, or start them again from the rules above.
- Dot link fixes 1–5 are written, not yet committed (waiting on the release build and
  `e2e.js handover`):
  `--id` in lib.rs (`cli_id`, `is_repeat`, `cli_seen`); receipts under one lock with retries,
  with unwritten ones kept (`add_receipt`, `retrying` in commands/app.rs); `run_command` (short
  path, else `& "…"`) in `assistant_info.run`; started by `--log` with no copy running, the
  window stays in the tray (`start_hidden`, `show_window` applies the saved mode on first
  show); a test profile can turn on single-instance with CHRONO_TEST_SINGLE_INSTANCE=1 under an
  identifier of its own (`context_for`). Page: ids in receipts (`idTag`), new README and
  instructions (`runOf`), automation.js and things-link.js pass the id. Unit tests: 177 JS
  pass; Rust: the new receipt tests pass.
- Phase 3: `tauri/tests/clock-forward.mjs` (6 cases) passes (`9bceec0`). Fixed the recovery
  list's "Yesterday" across DST (`e6e8658`).

## Next
1. Start the Phase 1 subagents again (background).
2. Phase 2 fixes 1–5 above, each with a test, then a commit. Then the dot subagent run.
3. Continue the brief from Phase 3.

## Stopped (2026-12-05)
The owner said "cancel tests and install. assume all is good". Fixes committed through
`9db297c`; report: chronus-final-audit-2026-12-05.md; guide: docs/OWNER-GUIDE.md. A release
build was started. Left: the known issues in the report (SY-1, SY-2, DT-01 first), the dot
guide's open points, the full suite and e2e on the final build, the hour-long soak, the
1.2.2 section of V1-RELEASE-CHECKLIST.md, and install (owner, normal PowerShell) and push.
