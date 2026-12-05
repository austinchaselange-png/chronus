# Working on Chronus

## Ground rules

- **Never use the live profile.** `%APPDATA%\Chrono` holds real data. Every test and
  manual run during development uses a throwaway profile: set `CHRONO_TEST_USER_DATA` to
  an empty folder before starting `Chrono.exe`. The end-to-end script does this for you.
- **Never commit personal data.** `install-backups/` (made by `tauri/install.ps1`) holds
  copies of the tracker and sign-ins. It is git-ignored; keep it that way.
- **One change per commit.** A feature, a fix or a formatting pass, each with a message
  that says what changed and why. A release is a tag, not a commit that bundles everything.

## Before you commit

```powershell
npm run format                # Prettier: tauri/ui and tauri/tests
cargo fmt --manifest-path tauri/src-tauri/Cargo.toml
cargo fmt --manifest-path tauri/crates/things-cloud/Cargo.toml
cargo fmt --manifest-path tauri/crates/things-sync/Cargo.toml

npm run lint                  # ESLint: tauri/ui and tauri/tests
npm test                      # JavaScript unit tests
npm run smoke                 # every page and Settings tab, both themes, headless Edge
cargo test --manifest-path tauri/src-tauri/Cargo.toml --lib
cargo test --manifest-path tauri/crates/things-cloud/Cargo.toml
cargo test --manifest-path tauri/crates/things-sync/Cargo.toml
cargo clippy --manifest-path tauri/src-tauri/Cargo.toml --all-targets --features parity-tool -- -D warnings
```

CI (`.github/workflows/ci.yml`) runs the same checks, plus `cargo audit`.

## End-to-end checks

These need a release build (`cargo build --manifest-path tauri/src-tauri/Cargo.toml --release --bin Chrono`)
and a desktop session. Each one uses its own throwaway profile.

```powershell
node tauri/tests/e2e.js firstrun     # welcome card once, optional panels hidden
node tauri/tests/e2e.js sessionend   # a pending save is flushed when Windows signs out
node tauri/tests/e2e.js mouse        # mouse and keyboard input through DevTools, relaunch, edits kept
node tauri/tests/e2e.js snap         # resting on Maximize opens Snap Layouts (Windows 11)
node tauri/tests/e2e.js crash        # clipboard read only on paste; the 1.1.0 crash workloads survive
node tauri/tests/e2e.js tray         # Ctrl+M hides to the tray, and the page keeps working there
node tauri/tests/e2e.js handover     # a second Chrono.exe --log / --things reaches the running copy
```

`handover` turns on the one-copy rule for its test profile (`CHRONO_TEST_SINGLE_INSTANCE=1`)
under an identifier of the profile's own, so its commands can never reach the real Chronus.

Two more, for a release candidate:

```powershell
node tauri/tests/clock-forward.mjs   # New Year, both 2027 clock changes and 90 days open, in the page
node tauri/tests/soak.cjs <profile folder> --minutes 60   # an hour of --log and --things, memory, receipts
```

The reliability suite (killed mid-save, locked file, damaged file, hostile text, five years
of data) is in [`docs/audits/v1-evidence/runtime.cjs`](docs/audits/v1-evidence/runtime.cjs).

## If Chronus crashes

1. **Look at the previous run's log.** Settings › About › Diagnostics › Copy includes
   `startup.prev.log`, the log of the run before this one. On its next start, Chronus logs
   "the previous run did not exit cleanly" when that run crashed. The log has suspend and
   resume, sync results and the build's commit.
2. **Event Viewer › Windows Logs › Application**, Event ID 1000 for `Chrono.exe`, gives
   the exception code. `0xc0000374` is heap corruption; see
   [the 2026-11-21 audit](docs/audits/chronus-release-audit-2026-11-21.md#2-the-crash-c-01).
3. **Capture a dump for the next one.** Once, from an administrator PowerShell:

   ```powershell
   New-Item -Force "HKLM:\SOFTWARE\Microsoft\Windows\Windows Error Reporting\LocalDumps\Chrono.exe" | Out-Null
   Set-ItemProperty "HKLM:\SOFTWARE\Microsoft\Windows\Windows Error Reporting\LocalDumps\Chrono.exe" DumpFolder "$env:LOCALAPPDATA\CrashDumps" -Type ExpandString
   Set-ItemProperty "HKLM:\SOFTWARE\Microsoft\Windows\Windows Error Reporting\LocalDumps\Chrono.exe" DumpType 2 -Type DWord
   ```

   Dumps land in `%LOCALAPPDATA%\CrashDumps`. Open one with WinDbg using the PDB of the same
   build: `install.ps1` keeps it as `app\installed-Chrono.pdb` in that install's backup.
4. **Reproduce it.** [`docs/audits/v1-evidence/crash-repro/stress.mjs`](docs/audits/v1-evidence/crash-repro/stress.mjs)
   drives a built exe on a throwaway profile with tray, clipboard, window and power-message
   workloads, alone and in pairs, and reports the exit code.

## README screenshots

`npm run shots` loads two months of made-up data into the page in headless Edge, at a
fixed date and time zone, and saves the images to `docs/images/`. Run it again after a
visible change so the README stays true.

For a CSS change, `node tauri/tests/readme-shots.mjs --all --out <dir>` captures every
page, Settings tab and panel in both themes and in High Contrast, with the clock stopped.
Run it before and after and compare the two folders: identical files mean nothing moved.
`npm run style-diff` goes further: it compares the computed style of every element in 82 UI
states (menus, pickers, dialogs and forced hover too) between your tree and `HEAD`, and exits non-zero if
anything differs. Add `--explain` to see which rules caused a difference.

## Releases

1. Bump the version in `tauri/src-tauri/tauri.conf.json` and `tauri/src-tauri/Cargo.toml`.
2. Commit, then build from the clean tree:
   `powershell -ExecutionPolicy Bypass -File tauri\build-installer.ps1 -RequireClean`.
3. Tag the commit you built (`git tag -a v1.2.0 -m "Chronus 1.2.0"`).
4. Record the results in `docs/audits/V1-RELEASE-CHECKLIST.md`.

Installer details are in [`tauri/INSTALLER-README.md`](tauri/INSTALLER-README.md).

## Formatting commits and `git blame`

Formatting-only commits are listed in `.git-blame-ignore-revs`. To have `git blame` skip
them, run this once:

```powershell
git config blame.ignoreRevsFile .git-blame-ignore-revs
```
