; Chronus additions to Tauri's NSIS installer (bundle.windows.nsis.installerHooks).
;
; Tauri includes this file near the top of its installer script, after PRODUCTNAME,
; VERSION, MAINBINARYNAME and BUNDLEID are defined and before the wizard pages, so it
; can both set page texts and supply the four hook macros below.
;
; What it adds:
;   1. Welcome and finish page wording, with the version number.
;   2. Before installing over, or removing, a copy that is running: ask it to save and
;      quit normally (Chrono.exe --quit). Tauri's own check still runs afterwards and
;      offers to close it if it is still open.
;   3. On uninstall, the time log in %APPDATA%\Chrono is never removed unless the person
;      ticks the data box AND confirms a second, explicit question.

; The folder under %APPDATA% that holds the tracker. It keeps the app's first name.
!ifndef CHRONUS_DATA_FOLDER
  !define CHRONUS_DATA_FOLDER "Chrono"
!endif

; ---------- page wording ----------

!define MUI_ABORTWARNING
; The header picture has the logo at its right edge, so it sits at the right of the header.
!define MUI_HEADERIMAGE_RIGHT

!define MUI_WELCOMEPAGE_TITLE "Welcome to ${PRODUCTNAME} ${VERSION}"
!define MUI_WELCOMEPAGE_TEXT "${PRODUCTNAME} is a private time tracker. It records your day in half-hour cells and shows where the time went.$\r$\n$\r$\nSetup installs ${PRODUCTNAME} for your Windows account only, so no administrator password is needed. If you already use ${PRODUCTNAME}, your time log is kept.$\r$\n$\r$\nClick Next to continue."

!define MUI_FINISHPAGE_TITLE "${PRODUCTNAME} ${VERSION} is installed"
; Kept short: the finish page also holds two check boxes, and longer text is cut off.
!define MUI_FINISHPAGE_TEXT_LARGE
!define MUI_FINISHPAGE_TEXT "You can open ${PRODUCTNAME} from the Start menu.$\r$\n$\r$\nYour time log is stored separately, in %APPDATA%\${CHRONUS_DATA_FOLDER}, and is kept when you update or remove ${PRODUCTNAME}."
!define MUI_FINISHPAGE_RUN_TEXT "Open ${PRODUCTNAME} now"

; ---------- helpers ----------

; Asks the copy in $INSTDIR to save and quit, then waits up to 15 seconds for it to go.
; A running .exe cannot be opened for writing, which is how "still running" is detected.
; Chronus 1.0.3 and later understand --quit; an older copy just shows its window, and
; Tauri's check that follows handles it.
!macro CHRONUS_ASK_RUNNING_COPY_TO_QUIT
  Push $R8
  Push $R9
  ${If} ${FileExists} "$INSTDIR\${MAINBINARYNAME}.exe"
    ClearErrors
    FileOpen $R8 "$INSTDIR\${MAINBINARYNAME}.exe" a
    ${If} ${Errors}
      DetailPrint "Asking ${PRODUCTNAME} to save and close..."
      ExecWait '"$INSTDIR\${MAINBINARYNAME}.exe" --quit'
      StrCpy $R9 0
      ${Do}
        Sleep 500
        ClearErrors
        FileOpen $R8 "$INSTDIR\${MAINBINARYNAME}.exe" a
        ${IfNot} ${Errors}
          FileClose $R8
          DetailPrint "${PRODUCTNAME} saved and closed."
          ${ExitDo}
        ${EndIf}
        IntOp $R9 $R9 + 1
      ${LoopUntil} $R9 >= 30
    ${Else}
      FileClose $R8
    ${EndIf}
  ${EndIf}
  ClearErrors
  Pop $R9
  Pop $R8
!macroend

; ---------- hooks ----------

!macro NSIS_HOOK_PREINSTALL
  !insertmacro CHRONUS_ASK_RUNNING_COPY_TO_QUIT
!macroend

!macro NSIS_HOOK_POSTINSTALL
  DetailPrint "Your time log stays in $APPDATA\${CHRONUS_DATA_FOLDER}."
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro CHRONUS_ASK_RUNNING_COPY_TO_QUIT
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ; Tauri's "data" box only clears %APPDATA%\${BUNDLEID} and %LOCALAPPDATA%\${BUNDLEID}
  ; (window cache and layout). The time log is asked about separately. It is never
  ; removed during an update, and a silent uninstall answers No.
  SetShellVarContext current
  ${If} $DeleteAppDataCheckboxState = 1
  ${AndIf} $UpdateMode <> 1
  ${AndIf} ${FileExists} "$APPDATA\${CHRONUS_DATA_FOLDER}\*.*"
    MessageBox MB_YESNO|MB_ICONEXCLAMATION|MB_DEFBUTTON2 "Also delete your ${PRODUCTNAME} time log?$\r$\n$\r$\nThis permanently removes everything in$\r$\n$APPDATA\${CHRONUS_DATA_FOLDER}$\r$\n(your tracked time, notes, recovery points and saved sign-ins). It cannot be undone.$\r$\n$\r$\nChoose No to keep it, so it is there if you install ${PRODUCTNAME} again." /SD IDNO IDYES chronus_delete_log IDNO chronus_keep_log
    chronus_delete_log:
      RMDir /r "$APPDATA\${CHRONUS_DATA_FOLDER}"
      DetailPrint "Removed the time log in $APPDATA\${CHRONUS_DATA_FOLDER}."
      Goto chronus_log_done
    chronus_keep_log:
      DetailPrint "Kept the time log in $APPDATA\${CHRONUS_DATA_FOLDER}."
    chronus_log_done:
  ${Else}
    ${If} ${FileExists} "$APPDATA\${CHRONUS_DATA_FOLDER}\*.*"
      DetailPrint "Kept the time log in $APPDATA\${CHRONUS_DATA_FOLDER}."
    ${EndIf}
  ${EndIf}
!macroend
