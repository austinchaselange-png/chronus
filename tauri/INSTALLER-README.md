# Chronus installer

How the Windows installer for Chronus is built, what it does on someone's PC, how it was
tested, and what is still missing before it can be given to the public.

Current release: **Chronus 1.1.0**, file `Chronus_1.1.0_x64-setup.exe`
(about 6.8 MB, 64-bit Windows 10 and 11). It is **not signed**; see [Signing](#signing).

## Design in one paragraph

Chronus is a Tauri 2 app, so the installer is made with Tauri's own bundler, which wraps
the program in an NSIS setup wizard. NSIS was chosen over the bundler's other Windows
option (MSI through WiX) because it installs for the current user without an
administrator prompt, accepts pre-release versions such as `1.0.4-rc.1` (MSI does not), and lets the
project add its own steps. No second framework was added: the only new tool is the Tauri
command-line program, which the app's framework already expects.

| Considered | Verdict |
|---|---|
| **Tauri bundler → NSIS** | Chosen. Per-user, no admin, small, scriptable hooks, same template the Tauri updater understands. |
| Tauri bundler → MSI (WiX) | Rejected for now. Needs admin for the usual per-machine install and refuses pre-release version text. Worth adding only if a company wants to deploy Chronus by policy. |
| Hand-written Inno Setup / NSIS | Rejected. It would duplicate what the bundler does and drift from it. |
| MSIX | Rejected. Requires signing to install at all and changes where data lives. |

## Files

| File | Purpose |
|---|---|
| `build-installer.ps1` | The one command that builds the installer. |
| `src-tauri/tauri.conf.json` → `bundle` | Installer settings: per-user install, icon, images, hooks, wording, WebView2 handling. |
| `installer/hooks.nsh` | Chronus's additions to the wizard (page texts, polite close of a running copy, data safety on uninstall). |
| `installer/English.nsh` | The wizard's text. Three lines differ from Tauri's stock English. |
| `installer/sidebar.bmp`, `header.bmp` | Wizard pictures, drawn from the app icon by `installer/make-installer-art.py`. |
| `installer/test-flavor.conf.json`, `hooks-test.nsh` | The separate "Chronus Installer Test" build used to test installing safely (see [Testing](#testing)). |
| `dist/` | Where the built installer and its `.sha256` file are written (not committed). |

## Build

Needs: Windows, Rust (stable, MSVC toolchain), and the Tauri CLI once:

```powershell
cargo install tauri-cli --version 2.12.3 --locked
```

Then, from the `tauri` folder:

```powershell
powershell -ExecutionPolicy Bypass -File .\build-installer.ps1
```

The script:
1. Checks that `tauri.conf.json` and `Cargo.toml` carry the same version.
2. Compiles with `cargo build --release --bin Chrono`, the same command the README and CI
   use, so the program in the installer is built the way the tested one is.
3. Runs `cargo tauri bundle --bundles nsis`, which stamps the exe as an NSIS-installed copy
   and produces the setup program. NSIS itself and Microsoft's WebView2 bootstrapper are
   downloaded by the bundler the first time (into `%LOCALAPPDATA%\tauri`).
4. Copies the installer to `dist\`, writes its SHA-256 next to it, and prints the path,
   version, size, checksum and whether it is signed.

Add `-RequireClean` for a real release: the script then refuses to build from a working
tree with uncommitted changes.

The developer tool `chrono-parity` is no longer built by default (it needs
`--features parity-tool`). The bundler packages every program the build produces, and that
tool has no business on a user's PC.

## What the installer does

**Wizard pages**
1. *Welcome*: logo, name, version, one paragraph on what Chronus is and that no
   administrator rights are needed.
2. *Install location*: default `%LOCALAPPDATA%\Chronus`; Browse to change it.
3. *Installing*: progress bar and a details list.
4. *Finished*: "Open Chronus now" and "Create desktop shortcut", both ticked.

Cancel asks for confirmation. There is no licence page because the project has no licence
yet, and no Start-menu-folder page because a single shortcut does not need a folder.

**What it puts on the PC**

| Item | Where |
|---|---|
| Program | `%LOCALAPPDATA%\Chronus\Chrono.exe` and `uninstall.exe` (about 19 MB) |
| Start menu shortcut | `Start Menu\Programs\Chronus.lnk` (always) |
| Desktop shortcut | `Desktop\Chronus.lnk` (if the box stays ticked) |
| Add/Remove Programs entry | `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\Chronus`: name, version, publisher, icon, uninstall command, size |
| Remembered install folder | `HKCU\Software\Chase Coyne\Chronus` (named after the publisher; builds before 1.1.0 used `chasecoyne`) |
| WebView2 runtime | Only if the PC does not have it (Windows 11 always does). The small Microsoft bootstrapper is inside the installer and downloads the runtime, so that one case needs internet. |

Everything is per-user. Nothing is written to `Program Files` or `HKLM`, and Windows does
not ask for an administrator password.

**What it never touches:** `%APPDATA%\Chrono`, where the tracker, recovery points and
sign-ins live. The program folder and the data folder are deliberately separate, and the
executable keeps its first name (`Chrono.exe`, data folder `Chrono`) so existing data is
found.

**Start with Windows:** not offered. Nothing in the app depends on it, and an installer
should not add itself to startup unasked.

## Installing over an existing copy

Run the new installer. If the installed version is the same or different, the wizard shows
a page offering to uninstall first or install over it; either is safe for your data.

If Chronus is running from the install folder, the installer first runs
`Chrono.exe --quit`, which asks the running copy to save and quit the normal way (it will
ask about an unsaved note). It waits up to 15 seconds. If Chronus is still open after
that, Tauri's own check offers to close it; the message explains that the time log is
already saved.

### Moving from the old script install (`install.ps1`)

Before this installer, Chronus was copied to `%LOCALAPPDATA%\Programs\Chrono2` by
`install.ps1`. The new installer does not know about that copy, so do this once:

1. Quit Chronus: right-click its icon near the clock and choose Quit.
2. Run `Chronus_…_x64-setup.exe`. The Start menu shortcut is repointed to the new copy.
3. Delete the folder `%LOCALAPPDATA%\Programs\Chrono2`, and unpin and re-pin the taskbar
   icon (a pin keeps pointing at the old file).

Your data needs no migration: both copies use `%APPDATA%\Chrono`. If step 1 is skipped,
the old copy keeps running and "Open Chronus now" just brings it to the front, because
only one Chronus may run at a time.

`install.ps1` still works for developer builds, but it is no longer the way to install.

## Uninstalling

Settings → Apps → Installed apps → Chronus → Uninstall, or run `uninstall.exe` in the
install folder.

- It removes the program folder, the Start menu and desktop shortcuts (only if they point
  at this copy) and the Add/Remove Programs entry.
- **Your time log is kept.** By default nothing in `%APPDATA%\Chrono` is touched.
- The confirmation page has one box, "Also remove my Chronus data from this PC", unticked.
  Ticking it clears the window cache (`%LOCALAPPDATA%\com.chasecoyne.chrono`) and then asks
  a second question that names the folder and says it cannot be undone. Only Yes to that
  deletes `%APPDATA%\Chrono`. The default answer is No, and a silent uninstall (`/S`)
  always answers No.
- Reinstalling later finds the kept data and carries on.

## Command-line switches

Provided by Tauri's NSIS template: `/S` silent, `/P` passive (progress only), `/NS` no
shortcuts, `/R` relaunch after a silent or passive install, `/D=C:\path` install folder
(must be last, no quotes). A silent install closes a running Chronus without asking; data
already saved is safe, an open note draft is not.

## Signing

The installer and `Chrono.exe` are **not signed**, because no certificate was available.
Consequences: SmartScreen shows "Windows protected your PC" until the user clicks More
info → Run anyway, the publisher reads "Unknown publisher", and some antivirus products
are suspicious of unsigned installers.

Before public distribution:
1. Get a code-signing identity: an OV or EV certificate from a certificate authority, or
   Microsoft's Azure Trusted Signing.
2. With the certificate in the Windows certificate store, build with
   `.\build-installer.ps1 -CertThumbprint <SHA-1 thumbprint>`. The bundler then signs the
   program, the installer and the uninstaller with SHA-256 and a timestamp.
   **This path is written but has never been run**: test it the first time.
3. The publisher is set: `bundle.publisher` is "Chase Coyne" and `bundle.copyright` is
   "Copyright © 2026 Chase Coyne" (1.1.0). Add/Remove Programs and the wizard show them.
4. Publish the SHA-256 from `dist\*.sha256` beside the download.

## Updates

Chronus 1.2 updates itself (Settings › About › Updates, and Ctrl+K › Check for updates).
It checks once a day if that's switched on, says when a newer version is ready, and installs
only when you choose: it saves, runs this same NSIS installer in update mode (`/P /R
/UPDATE`, which keeps shortcuts and never deletes data) and opens again.

- **Signed updates.** The updater installs only an installer signed with Chronus's update
  key (separate from code signing), bound to its version (`requireSignedVersion`), so an
  older release can't be passed off as a newer one. The public key is in
  `tauri.conf.json` (`plugins.updater.pubkey`); the private key is in
  `%USERPROFILE%\.tauri\chronus-updater.key`, never in the repository. Back it up: without
  it, no further update can reach installed copies. It has no password; to add one, make a
  new key with `cargo tauri signer generate -w <path> -p <password>`, put its public half
  in `tauri.conf.json`, and set `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` when building.
- **Releasing an update.** `build-installer.ps1` signs the installer with that key and
  writes `latest.json` beside it in `tauri\dist\`. With `-Publish` it also creates the
  GitHub release `v<version>` in `-ReleaseRepo` (default `austinchaselange-png/chronus-releases`)
  with the installer, its `.sig` and `latest.json`. It checks first that `gh` is signed in
  and that the repository exists and is public (installed copies download without signing
  in), so create that repository once, empty and public. Installed copies look at
  `…/chronus-releases/releases/latest/download/latest.json` by default; another address can be
  set per PC in Settings › About › Updates › Update address.
- **When it checks.** A minute after start and then every hour, it checks if the last check
  was over a day ago (and Check automatically is on). A failed download changes nothing: closing
  is approved only as the installer starts.

Data is safe across updates for the same reason as reinstalls: it is outside the program
folder, and a newer data format is only ever written by the newer program (an older
Chronus refuses a tracker with a higher schema version instead of damaging it).

## Testing

The owner's real Chronus runs on the build machine, so the install tests use a separate
program made for the purpose:

```powershell
.\build-installer.ps1 -TestFlavor                                # "Chronus Installer Test" 1.1.0
.\build-installer.ps1 -TestFlavor -SkipBuild -BundleVersion 1.1.1     # same program, higher version, to test upgrading
```

"Chronus Installer Test" has its own name, exe (`ChronusInstallerTest.exe`), identifier,
shortcuts, Add/Remove entry and data folder (`%APPDATA%\ChronusInstallerTest`). It is the
same code and the same installer script, so it can be installed, launched from its
shortcuts, upgraded and removed beside the real app without either noticing the other.
The build script refuses to make a real installer from a test build and the reverse.

Tools used (in `docs/audits/v1-evidence/`):
- `wizard.ps1` presses the real wizard's buttons and photographs each page (no `/S`).
- `installed-app.cjs` drives the installed test app through its shortcut (`info`, `log`,
  `dismiss` for the first-run card, `shot`).
- `install-state.ps1` lists what an installed copy has left on the PC.
- `runtime.cjs` runs the app's reliability checks against an installed exe in throwaway
  profiles.

Results are in [`docs/audits/V1-RELEASE-CHECKLIST.md`](../docs/audits/V1-RELEASE-CHECKLIST.md).

## Known limitations

- Unsigned (above). No licence text, so no licence page.
- English only.
- Tested on one Windows 11 PC that already had WebView2. Not tested: Windows 10, a PC
  without WebView2, a PC with no internet, a second Windows account, high-DPI scaling,
  ARM64.
- The old script-installed copy is not detected or removed (manual steps above).
- A running Chronus older than 1.0.3 does not understand `--quit`; the installer's
  fallback close handles it.
- No automatic updates.
