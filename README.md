# Chronus

Chronus is a Windows desktop time tracker built with Tauri 2, Rust, and a plain JavaScript interface. It records activity in half-hour cells and includes calendar, notes, review, and optional integrations.

## Repository layout

- `tauri/` is the current Tauri application source.
- `src/` is preserved Electron-era source and history in the private GitHub repository.

Version 1.0.2 loads only days from November 4, 2026 onward (earlier days stay in the saved tracker and every save keeps them). Version 1.0.1 and its full history are archived unchanged in the `chronus-legacy` repository.

The downloadable source archive contains this README, the current `tauri/` source, and the audit report. It omits the historical Electron tree; that source remains available in the private repository.

## Build from source (Windows)

Install Rust with the stable toolchain, Node.js, and the Windows build tools required by Tauri 2. From the repository root, run:

```powershell
cargo build --manifest-path tauri/src-tauri/Cargo.toml --release --bin Chrono
```

The executable is written to `tauri/src-tauri/target/release/Chrono.exe` unless `CARGO_TARGET_DIR` is set. The product is branded Chronus; existing executable and Windows data-folder names remain `Chrono` for compatibility.

## Build the installer

```powershell
cargo install tauri-cli --version 2.12.3 --locked
powershell -ExecutionPolicy Bypass -File tauri\build-installer.ps1
```

This writes `tauri\dist\Chronus_<version>_x64-setup.exe` and its SHA-256. What the installer does, how it was tested and what is missing before public release (signing, licence) is in [`tauri/INSTALLER-README.md`](tauri/INSTALLER-README.md). The release status is in [`audits/V1-RELEASE-CHECKLIST.md`](audits/V1-RELEASE-CHECKLIST.md) and the audit in [`audits/CHRONUS-V1-AUDIT.md`](audits/CHRONUS-V1-AUDIT.md).

## Checks

Run the Rust library tests and isolated JavaScript regression tests from the repository root:

```powershell
cargo test --manifest-path tauri/src-tauri/Cargo.toml --lib
node --test tauri/tests/*.test.cjs
```

The isolated UI smoke checks use a local browser profile and fixtures. They do not use the installed application profile:

```powershell
node tauri/tests/issue-runtime.mjs
node tauri/tests/ui-smoke.mjs
```

End-to-end checks against a built `Chrono.exe`, each in a throwaway profile (`CHRONO_TEST_USER_DATA`):

```powershell
node tauri/tests/e2e.js firstrun     # welcome card once, optional panels hidden
node tauri/tests/e2e.js sessionend   # a pending save is flushed when Windows signs out
node tauri/tests/e2e.js mouse        # real mouse and keyboard input, relaunch, edits kept
```

## User data and integrations

Chronus stores its working profile on the local machine. Back up that profile before replacing an existing installation. Calendar, Things, and Drive integrations require user sign-in or configuration on the user's machine; credentials and live profile data should never be added to this repository or its release archives.

The repository and downloads are private.
