# Chronus 1.0.1 — fixes for the November 5, 2026 audit

Version 1.0.1 (`src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`). Paths are relative to `tauri/`.

| # | Finding | Fix |
| --- | --- | --- |
| 1 | MacroTrack save at the same moment could be overwritten | `macrotrack.rs`: the new file is swapped in with `ReplaceFileW`, which keeps the displaced file. If that was a MacroTrack save, the change is re-applied on top of it. Ops are idempotent so a retry can't double-log. |
| 2 | Two devices could overwrite each other on Drive | `drive.rs::push_over`: checks `headRevisionId` right before uploading (refuses if Drive moved, also after the conflict dialog), then reads the revision history after it and keeps any revision written in between in the conflicts folder. |
| 3 | First edit after a restore was refused as stale | `recovery_restore` returns the new generation; `storage.js` adopts it. |
| 4 | Edit during a Drive pull could write the old tracker back | `reloadAfterDrivePull` blocks input and only adopts the new generation (`Storage.loadDeferred`) when the pulled data is on screen. |
| 5 | Calendar account switch could refill the old account's cache | `gcal.rs`: generation is bumped under the token lock and the cache is cleared after; token and cache writes check the generation under those same locks. An empty cache file is removed, not written. |
| 6 | Drive connect/disconnect ignored an in-flight sync | Both take the sync queue lock. |
| 7 | MacroTrack panel overwrote entries from a stale copy | Update/remove ops carry `expect`; the backend refuses if the entry changed; the panel reloads after a failed change. |
| 8 | Two devices linking at once could split into two Drive files | `settle_duplicates`: after creating the file, every device keeps the oldest one and removes its own duplicate. |
| 9 | Drive sign-in listener had no per-connection timeout | 5 s read timeout per connection. |
| 10 | Food search followed redirects off the allowlist | Redirects re-checked against the allowlist (max 5). |
| 11 | Things refresh blocked the panel | Status and view answer from the last view while a refresh runs; credentials are saved only after the account opens. |
| 12 | Some recovery points were protected forever | `restored-*` and `unsaved-edit-during-sync` lose automatic protection after 30 days like other automatic points. |
| 13 | Earlier low items | `startup.log` is trimmed to the current launch by the instance that keeps running; export names use the local date; `rust-version` is 1.82. |

## Verification

- Rust library tests: 39 passed, 1 ignored (5 new: MacroTrack simultaneous save, stale MacroTrack edit, Drive revision gap, Calendar signed-out fetch, recovery expiry). Run on Linux with a temporary GTK file-dialog backend; not committed.
- `cargo check` and Clippy for `x86_64-pc-windows-gnu` (lib + tests): clean build, no new warnings.
- JavaScript: 43 of 43 (new `tests/storage-generation.test.cjs`, which fails on 1.0.0); all UI scripts pass `node --check`.
- Not run: the Windows app itself, live Google Drive/Calendar, live MacroTrack. The Drive revision check uses documented Drive v3 fields (`headRevisionId`, `revisions.list`) but was not exercised against Google.
