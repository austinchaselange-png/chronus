; Installer test build only (build-installer.ps1 -TestFlavor). Same hooks as the real
; installer, pointed at the test build's own data folder, so installing, upgrading and
; removing it can be tried on a PC where the real Chronus is in daily use.
!define CHRONUS_DATA_FOLDER "ChronusInstallerTest"
!include "${__FILEDIR__}\hooks.nsh"
