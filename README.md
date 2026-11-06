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

## Checks

Run the Rust library tests and isolated JavaScript regression tests from the repository root:

```powershell
cargo test --manifest-path tauri/src-tauri/Cargo.toml --lib
node --test tauri/tests/autocomplete.test.cjs tauri/tests/away-fill.test.cjs tauri/tests/calendar-dst.test.cjs tauri/tests/starter-data.test.cjs tauri/tests/quick-log-hotkey.test.cjs tauri/tests/storage-generation.test.cjs tauri/tests/v102.test.cjs
```

The isolated UI smoke checks use a local browser profile and fixtures. They do not use the installed application profile:

```powershell
node tauri/tests/issue-runtime.mjs
node tauri/tests/ui-smoke.mjs
```

## User data and integrations

Chronus stores its working profile on the local machine. Back up that profile before replacing an existing installation. Calendar, Things, and Drive integrations require user sign-in or configuration on the user's machine; credentials and live profile data should never be added to this repository or its release archives.

The repository and downloads are private.
