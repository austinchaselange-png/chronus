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
#
# Needs: Rust (stable, MSVC), and the Tauri CLI:  cargo install tauri-cli --version 2.12.3 --locked
param(
    [switch]$RequireClean,
    [string]$CertThumbprint = '',
    [string]$TimestampUrl = 'http://timestamp.digicert.com',
    [switch]$TestFlavor,
    [string]$BundleVersion = '',
    [switch]$SkipBuild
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
if ($TestFlavor) { Write-Host 'This is the installer TEST build. Do not give it to anyone.' -ForegroundColor Yellow }
