# Chronus audit 2, 2026-12-01

A second pass over 1.2.0 (`d421966`, PR #7) the same day, then the fixes and the features it
suggested, on `chronus-1.2` as 1.2.1. The first pass is
[chronus-full-audit-2026-12-01.md](chronus-full-audit-2026-12-01.md).

## 1. Findings and fixes

| ID | Sev | Finding | Fix |
|---|---|---|---|
| D-01 | Medium | `app_update_install` approved closing before downloading: a failed download or signature check left the close button quitting and sign-out not asking the page to save. | Closing is approved in the updater's `on_before_exit`, as the installer starts; a failure leaves it unapproved and is logged. |
| D-02 | Low | The off-PC warning could go off seconds after start, before the first sync, measured from the last sync. | No sidebar note or notification in the first 10 minutes after start. Rust records the first save after the last good sync (`unsynced-since.txt`), and the card says "Changes from … are only on this PC". |
| D-03 | Low | `cross-spawn` 7.0.6 (an ESLint dependency) had a critical advisory; CI didn't run `npm audit`. | `npm audit fix` (7.1.2); CI runs `npm audit --audit-level=high`. |
| D-04 | Low | The daily update check ran once per launch. | Looked at every hour; checks when the last one is over a day old. |
| D-05 | Low | The hook test skipped `window.name?.()` calls. | It checks them too. |
| D-06 | Low | A 1.1.3 PC turned a month's or year's activity goal into the same hours a week. | Those goals store their weekly share in `hours`/`period` (what older versions read) and the real target in `every`/`target`; the merge tells them apart. |
| D-07 | Low | Weekly Review counted tagged days that Overview left out. | It leaves them out too (totals, coverage, comparisons). |
| D-08 | Low | The update address was a synced preference. | Kept per PC (moved from the preference on first start). |
| D-09 | Low | "12/3" was always 3 December. | Slash dates follow this PC's date order. |
| D-10 | Low | Key derivation ran on the async runtime in Drive sync. | Sealing and opening run on a blocking thread. |
| D-11 | Nit | The notification lowercased "PC". | Fixed. |
| D-12 | Nit | Merge logs named `recentActivities` on nearly every merge. | Those preferences are kept quietly. |

Found while fixing: once the new code linked the dialog code into the unit-test binary,
`cargo test` failed to start it (`STATUS_ENTRYPOINT_NOT_FOUND`: `TaskDialogIndirect` needs
Common Controls 6, which only Tauri's manifest resource for the app asked for). `build.rs`
now embeds `windows-app-manifest.xml` through the linker for every target.

## 2. Features (each with a switch in Settings › Beta › New features, on by default)

- **New features switches** for every 1.2 and 1.2.1 feature: day tags, off-PC warnings, Ctrl+K
  actions, reminder buttons, smarter reminder buttons, last-year comparison, goal history,
  phone inbox, PC sleep, command-line logging, save when hidden, reliability panel. Off hides a
  feature and keeps its data.
- **Log from your phone**: `inbox.txt` in the sync folder, read like the quick log (a line may
  start with when it was written), reviewed in a sheet; logged or discarded lines leave the
  file, lines added meanwhile stay.
- **Sleep from PC sleep**: Windows' suspend and resume times, or the gap since the previous
  run, offered as Sleep when it was overnight; quiet when idle detection is already asking.
- **Command-line logging**: `Chrono.exe --log "2-4pm study"` or `--log Work`, handed to the
  running copy (single instance) or kept until a starting copy has loaded; a notification
  says what was logged.
- **Reminder buttons follow your apps**: with Active-app suggestions on, the first button is
  what the app rules say the empty hours were.
- **Save when hidden**: saves at once when Chronus is hidden or loses focus.
- **Reliability panel**: Settings › About lists the last runs and how each ended, with the
  page's own steps for shutdowns, and this week's sync failures.
- **Day-tag views**: Overview can show only days with one tag; Month and Range tag a range of
  days from a multi-day selection (right-click › Tag N days).
- **Goal history**: Weekly Review shows met or missed for each goal's last 12 periods.
- **Encryption status per copy**: Settings › Sync says whether the folder and Drive copies are
  encrypted, and whether this PC can open the folder's.
- **`build-installer.ps1 -Publish`**: creates the release in a public releases repository
  (checked first); the default update address points at it.

## 3. Checks

| Check | Result |
|---|---|
| `npm test` | 150 / 150 |
| ESLint, Prettier, `node --check`, `npm audit` | clean |
| `npm run smoke` | 88 / 88 |
| `cargo test` app / things-cloud / things-sync | 109 (+1 ignored) / 36 / 25 |
| clippy `-D warnings`, rustfmt, `cargo audit` as CI runs it | clean |

## 4. Not tested

- Installing a 1.2 build, a real shutdown, toast buttons, a real PC sleep and a command line
  against the running app: they need an installed build. The installed copy is still 1.1.3,
  whose last two shutdowns (2026-11-30 and 2026-12-01) both went unanswered.
- `-Publish` end to end: it needs the public releases repository to exist.
