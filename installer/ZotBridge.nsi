; ZotBridge installer for Windows (NSIS 3). Built by installer/build-exe.mjs:
;   makensis -DVERSION=1.0.0 -DLABEL=1.0 installer/ZotBridge.nsi
; Installs for the current user only (no administrator rights needed) in
; %LOCALAPPDATA%\Programs\ZotBridge, with a Start menu shortcut and an uninstaller.

Unicode true
!ifndef VERSION
  !define VERSION "0.0.0"
!endif
!ifndef LABEL
  !define LABEL "${VERSION}"
!endif
!define APP "ZotBridge"
!define UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\ZotBridge"
; Starts the icon next to the clock, without a window.
!define TRAY_ARGS '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "$INSTDIR\ZotBridge-tray.ps1"'
; Stops every running ZotBridge (icon and server, installed or started from the source code),
; before an update or an uninstall, so the new version is the one that runs.
!define STOP_CMD `powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "Get-CimInstance Win32_Process | Where-Object { $$_.ProcessId -ne $$PID -and ($$_.CommandLine -like '*ZotBridge-tray.ps1*' -or $$_.Name -eq 'ZotBridge.exe' -or $$_.CommandLine -like '*zotbridge-local.mjs*') } | ForEach-Object { Stop-Process -Id $$_.ProcessId -Force -ErrorAction SilentlyContinue }"`

Name "${APP} ${LABEL}"
OutFile "..\dist\ZotBridge-Setup.exe"
InstallDir "$LOCALAPPDATA\Programs\ZotBridge"
RequestExecutionLevel user
SetCompressor /SOLID lzma
Icon "..\local\zotbridge.ico"
UninstallIcon "..\local\zotbridge.ico"
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "${APP}"
VIAddVersionKey "FileDescription" "ZotBridge: free file sync for Zotero"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "Charles Collin, GPL-3.0-or-later"

!include "MUI2.nsh"
!define MUI_ICON "..\local\zotbridge.ico"
!define MUI_UNICON "..\local\zotbridge.ico"
!define MUI_WELCOMEPAGE_TEXT "ZotBridge gives Zotero free file sync for your PDFs, on your own computer or a free cloud.$\r$\n$\r$\nIt installs for you only, without administrator rights. Your Zotero library is not changed."
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_TEXT "Start ZotBridge now"
!define MUI_FINISHPAGE_RUN_FUNCTION StartZotBridge
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_LICENSE "..\LICENSE"
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Function StartZotBridge
  Exec 'powershell.exe ${TRAY_ARGS}'
FunctionEnd

Section "ZotBridge"
  nsExec::Exec `${STOP_CMD}`
  Sleep 1000
  SetOutPath "$INSTDIR"
  File "..\dist\ZotBridge.exe"
  File "..\local\ZotBridge-tray.ps1"
  File "..\local\zotbridge.ico"
  File "..\LICENSE"
  WriteUninstaller "$INSTDIR\Uninstall ZotBridge.exe"

  CreateShortcut "$SMPROGRAMS\ZotBridge.lnk" "powershell.exe" '${TRAY_ARGS}' "$INSTDIR\zotbridge.ico" 0 SW_SHOWMINIMIZED "" "ZotBridge: free file sync for Zotero"
  ; "Run on start" was on (maybe for an older copy): make it start this one.
  IfFileExists "$SMSTARTUP\ZotBridge.lnk" 0 +2
    CreateShortcut "$SMSTARTUP\ZotBridge.lnk" "powershell.exe" '${TRAY_ARGS} -Background' "$INSTDIR\zotbridge.ico" 0 SW_SHOWMINIMIZED "" "ZotBridge: free file sync for Zotero"

  WriteRegStr HKCU "${UNINST_KEY}" "DisplayName" "ZotBridge"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINST_KEY}" "Publisher" "Charles Collin"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayIcon" "$INSTDIR\zotbridge.ico"
  WriteRegStr HKCU "${UNINST_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINST_KEY}" "UninstallString" '"$INSTDIR\Uninstall ZotBridge.exe"'
  WriteRegStr HKCU "${UNINST_KEY}" "URLInfoAbout" "https://github.com/CharlesCollin91/ZotBridge"
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  nsExec::Exec `${STOP_CMD}`
  Sleep 1000
  Delete "$SMPROGRAMS\ZotBridge.lnk"
  Delete "$SMSTARTUP\ZotBridge.lnk"
  Delete "$INSTDIR\ZotBridge.exe"
  Delete "$INSTDIR\ZotBridge-tray.ps1"
  Delete "$INSTDIR\zotbridge.ico"
  Delete "$INSTDIR\LICENSE"
  ; ZotBridge's settings. The folder where your Zotero files are kept is never touched.
  RMDir /r "$INSTDIR\zotbridge-data"
  Delete "$INSTDIR\Uninstall ZotBridge.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "${UNINST_KEY}"
SectionEnd
