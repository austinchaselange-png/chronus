# Builds the Chronus Windows installer. Run from this folder:
#
#   powershell -ExecutionPolicy Bypass -File .\build-installer.ps1
#
# It compiles the app with the same command the README and CI use, wraps that exact
# Chrono.exe in an NSIS installer with the Tauri bundler, and writes the installer
# and its SHA-256 to tauri\dist\.
#
#   -RequireClean      stop if the git working tree has uncommitted changes (use for releases)
#   -CertThumbprint X  sign the app, the installer and the uninstaller with the certificate
#                      whose SHA-1 thumbprint is X (it must be in the Windows certificate store)
#   -TimestampUrl U    timestamp server for signing (default: DigiCert's)
#   -TestFlavor        build "Chronus Installer Test" instead: a separate program with its
#                      own name, shortcuts and data folder (%APPDATA%\ChronusInstallerTest),
#                      for trying install / upgrade / uninstall beside a real Chronus
#   -BundleVersion V   (with -TestFlavor) give the installer another version number, to test
#                      upgrading; the program inside is unchanged
#   -SkipBuild         reuse the Chrono.exe already built (with -BundleVersion)
#   -UpdateKey K       the private key that signs in-app updates (default:
#                      %USERPROFILE%\.tauri\chronus-updater.key). With it, the installer's update
#                      signature (.sig) and latest.json are written to tauri\dist\ too: upload
#                      both and the installer to the release that -UpdateBaseUrl points at.
#   -UpdateBaseUrl U   where the installer will be downloadable from (default: the release
#                      v<version> of -ReleaseRepo). latest.json names <U>/<installer file>.
#   -UpdateNotes N     the release notes Settings > About > Updates shows
#   -Publish           after building, create the GitHub release v<version> in -ReleaseRepo with
#                      the installer, its .sig and latest.json (needs gh, signed in). Installed
#                      copies then find the update at .../releases/latest/download/latest.json.
#   -ReleaseRepo R     the public repository releases go to (default
#                      austinchaselange-png/chronus-releases). It must be public: Chronus
#                      downloads updates without signing in to GitHub.
#
# Needs: Rust (stable, MSVC), and the Tauri CLI:  cargo install tauri-cli --version 2.12.3 --locked
param(
    [switch]$RequireClean,
    [string]$CertThumbprint = '',
    [string]$TimestampUrl = 'http://timestamp.digicert.com',
    [switch]$TestFlavor,
    [string]$BundleVersion = '',
    [switch]$SkipBuild,
    [string]$UpdateKey = (Join-Path $env:USERPROFILE '.tauri\chronus-updater.key'),
    [string]$UpdateBaseUrl = '',
    [string]$UpdateNotes = '',
    [switch]$Publish,
    [string]$ReleaseRepo = 'austinchaselange-png/chronus-releases'
)
$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
$srcTauri = Join-Path $here 'src-tauri'
$testProfile = 'ChronusInstallerTest'

function Step($text) { Write-Host "-> $text" -ForegroundColor Cyan }
function Fail($text) { Write-Host "STOPPED: $text" -ForegroundColor Red; exit 1 }
function Run($exe, [string[]]$arguments) {
    & $exe @arguments
    if ($LASTEXITCODE -ne 0) { Fail "$exe $($arguments -join ' ') failed with exit code $LASTEXITCODE." }
}

# ---- checks before building ----
if (-not (Get-Command cargo -ErrorAction SilentlyContinue)) { Fail 'cargo was not found. Install Rust from https://rustup.rs first.' }
cargo tauri --version *> $null
if ($LASTEXITCODE -ne 0) { Fail 'The Tauri CLI is missing. Install it with:  cargo install tauri-cli --version 2.12.3 --locked' }
if ($BundleVersion -and -not $TestFlavor) { Fail '-BundleVersion is only for -TestFlavor. A real release takes its version from tauri.conf.json and Cargo.toml.' }
# -Publish: everything it needs is checked before the long build, not after.
if ($Publish) {
    if ($TestFlavor) { Fail '-Publish is for real releases, not -TestFlavor.' }
    if (-not (Test-Path $UpdateKey)) { Fail "-Publish needs the update key at $UpdateKey (see INSTALLER-README.md, Updates)." }
    if (-not (Get-Command gh -ErrorAction SilentlyContinue)) { Fail '-Publish needs the GitHub CLI (gh), signed in.' }
    $visibility = (& gh repo view $ReleaseRepo --json visibility -q .visibility 2>$null)
    if ($LASTEXITCODE -ne 0) { Fail "Can't see $ReleaseRepo with gh. Create it (public, empty is fine) or pass -ReleaseRepo." }
    if ($visibility -ne 'PUBLIC') { Fail "$ReleaseRepo is $visibility. Installed copies download updates without signing in, so it must be public." }
}

$conf = Get-Content (Join-Path $srcTauri 'tauri.conf.json') -Raw | ConvertFrom-Json
$version = $conf.version
$cargoVersion = [regex]::Match((Get-Content (Join-Path $srcTauri 'Cargo.toml') -Raw), '(?m)^version\s*=\s*"([^"]+)"').Groups[1].Value
if ($version -ne $cargoVersion) { Fail "Version mismatch: tauri.conf.json says $version, Cargo.toml says $cargoVersion. Make them the same." }

$dirty = @(git -C $here status --porcelain 2>$null)
if ($dirty.Count -gt 0) {
    if ($RequireClean) { Fail "The working tree has $($dirty.Count) uncommitted change(s). Commit them, or build without -RequireClean." }
    Write-Host "Note: the working tree has $($dirty.Count) uncommitted change(s); this build matches no commit." -ForegroundColor Yellow
}
$commit = (git -C $here rev-parse --short HEAD 2>$null)

$targetDir = if ($env:CARGO_TARGET_DIR) { $env:CARGO_TARGET_DIR } else { Join-Path $srcTauri 'target' }
$release = Join-Path $targetDir 'release'
$builtExe = Join-Path $release 'Chrono.exe'

# ---- 1. compile ----
# The app's name and identifier are compiled in (Tauri reads TAURI_CONFIG while compiling),
# so the test build gets its own there too. Otherwise it would count as a second copy of
# the real Chronus and hand over to it instead of starting.
$testConfig = Join-Path $here 'installer\test-flavor.conf.json'
Remove-Item Env:CHRONUS_TEST_PROFILE, Env:TAURI_CONFIG -ErrorAction SilentlyContinue
if ($TestFlavor) {
    $env:CHRONUS_TEST_PROFILE = $testProfile
    $env:TAURI_CONFIG = (Get-Content $testConfig -Raw | ConvertFrom-Json | ConvertTo-Json -Compress -Depth 8)
}
try {
    if (-not $SkipBuild) {
        Step "Compiling Chronus $version$(if ($TestFlavor) { ' (installer test build)' })..."
        Run 'cargo' @('build', '--manifest-path', (Join-Path $srcTauri 'Cargo.toml'), '--release', '--bin', 'Chrono')
    }
    if (-not (Test-Path $builtExe)) { Fail "No build at $builtExe." }

    # The test build's data-folder name must be in a test build and must never be in a release.
    $exeText = [System.Text.Encoding]::ASCII.GetString([System.IO.File]::ReadAllBytes($builtExe))
    $hasTestProfile = $exeText.Contains($testProfile)
    if ($TestFlavor -and -not $exeText.Contains('com.chasecoyne.chrono.installertest')) { Fail "$builtExe does not carry the test identifier. Run again without -SkipBuild." }
    if ($TestFlavor -and -not $hasTestProfile) { Fail "$builtExe is not an installer test build. Run again without -SkipBuild." }
    if (-not $TestFlavor -and $hasTestProfile) { Fail "$builtExe is an installer test build (it uses %APPDATA%\$testProfile). Run again without -SkipBuild." }

    # ---- 2. make the installer from that exe ----
    $bundleArgs = @('tauri', 'bundle', '--bundles', 'nsis', '--ci')
    $name = 'Chronus'
    if ($TestFlavor) {
        Copy-Item $builtExe (Join-Path $release "$testProfile.exe") -Force
        $bundleArgs += @('--config', $testConfig)
        $name = 'Chronus Installer Test'
        if ($BundleVersion) {
            $bundleArgs += @('--config', (@{ version = $BundleVersion } | ConvertTo-Json -Compress).Replace('"', '\"'))
            $version = $BundleVersion
        }
    }
    if ($CertThumbprint) {
        $signing = @{ bundle = @{ windows = @{ certificateThumbprint = $CertThumbprint; digestAlgorithm = 'sha256'; timestampUrl = $TimestampUrl } } }
        $bundleArgs += @('--config', ($signing | ConvertTo-Json -Compress -Depth 5).Replace('"', '\"'))
    }
    Step 'Building the installer...'
    Push-Location $here
    try { Run 'cargo' $bundleArgs } finally { Pop-Location }
} finally {
    Remove-Item Env:CHRONUS_TEST_PROFILE, Env:TAURI_CONFIG -ErrorAction SilentlyContinue
}

$installer = Join-Path $release "bundle\nsis\${name}_${version}_x64-setup.exe"
if (-not (Test-Path $installer)) { Fail "The bundler finished but $installer is missing." }

# ---- 3. copy out, checksum, report ----
$dist = Join-Path $here 'dist'
New-Item -ItemType Directory -Force $dist | Out-Null
$out = Join-Path $dist (Split-Path $installer -Leaf)
Copy-Item $installer $out -Force
$hash = (Get-FileHash $out -Algorithm SHA256).Hash.ToLower()
Set-Content -Path "$out.sha256" -Value "$hash  $(Split-Path $out -Leaf)" -Encoding ascii
$signature = Get-AuthenticodeSignature $out

# ---- 4. in-app update: signature and latest.json (1.2) ----
# The updater installs only what this key signed, bound to its version (requireSignedVersion
# in tauri.conf.json), so an older release can't be passed off as a newer one.
$updateManifest = $null
if (-not $TestFlavor -and (Test-Path $UpdateKey)) {
    Step 'Signing the installer for in-app updates...'
    $env:TAURI_SIGNING_PRIVATE_KEY = Get-Content -Raw $UpdateKey
    if (-not $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD) { $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = '' }
    try { Run 'cargo' @('tauri', 'signer', 'sign', '--app-version', $version, $out) }
    finally { Remove-Item Env:TAURI_SIGNING_PRIVATE_KEY -ErrorAction SilentlyContinue }
    if (-not (Test-Path "$out.sig")) { Fail "Signing finished but $out.sig is missing." }
    if (-not $UpdateBaseUrl) { $UpdateBaseUrl = "https://github.com/$ReleaseRepo/releases/download/v$version" }
    $updateManifest = Join-Path $dist 'latest.json'
    $manifest = [ordered]@{
        version   = $version
        notes     = $(if ($UpdateNotes) { $UpdateNotes } else { "Chronus $version" })
        pub_date  = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
        platforms = [ordered]@{
            'windows-x86_64' = [ordered]@{
                signature = (Get-Content -Raw "$out.sig").Trim()
                url       = "$($UpdateBaseUrl.TrimEnd('/'))/$([Uri]::EscapeDataString((Split-Path $out -Leaf)))"
            }
        }
    }
    [IO.File]::WriteAllText($updateManifest, ($manifest | ConvertTo-Json -Depth 5), (New-Object Text.UTF8Encoding $false))
} elseif (-not $TestFlavor) {
    Write-Host "No update key at $UpdateKey, so no latest.json: this build can't be offered as an in-app update." -ForegroundColor Yellow
}

Write-Host ''
Write-Host "Installer : $out"
Write-Host "Version   : $version$(if ($commit) { "  (commit $commit$(if ($dirty.Count -gt 0) { ' + uncommitted changes' }))" })"
Write-Host ("Size      : {0:N1} MB" -f ((Get-Item $out).Length / 1MB))
Write-Host "SHA-256   : $hash"
Write-Host "Program   : $builtExe  ($((Get-FileHash $builtExe -Algorithm SHA256).Hash.ToLower()))"
if ($signature.Status -eq 'Valid') {
    Write-Host "Signed by : $($signature.SignerCertificate.Subject)"
} else {
    Write-Host 'Signed    : NO. Windows SmartScreen will warn people who download it. See INSTALLER-README.md, "Signing".' -ForegroundColor Yellow
}
if ($updateManifest) {
    Write-Host "Update    : $updateManifest (+ $(Split-Path "$out.sig" -Leaf))"
}
# ---- 5. publish (-Publish) ----
if ($Publish) {
    if (-not $updateManifest) { Fail 'Nothing to publish: latest.json was not made.' }
    & gh release view "v$version" --repo $ReleaseRepo *> $null
    if ($LASTEXITCODE -eq 0) { Fail "$ReleaseRepo already has a release v$version. Bump the version, or delete that release first." }
    Step "Publishing v$version to $ReleaseRepo..."
    $notes = $(if ($UpdateNotes) { $UpdateNotes } else { "Chronus $version" })
    Run 'gh' @('release', 'create', "v$version", $out, "$out.sig", $updateManifest, '--repo', $ReleaseRepo, '--title', "Chronus $version", '--notes', $notes)
    Write-Host "Published : https://github.com/$ReleaseRepo/releases/tag/v$version"
} elseif ($updateManifest) {
    Write-Host '            To offer it as an update: run again with -Publish, or upload the installer,'
    Write-Host '            its .sig and latest.json to a public release yourself.'
}
if ($TestFlavor) { Write-Host 'This is the installer TEST build. Do not give it to anyone.' -ForegroundColor Yellow }
