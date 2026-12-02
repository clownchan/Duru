; Duru 설치 프로그램 (사용자 단위 설치, 관리자 권한 불필요)
Unicode true
!include "MUI2.nsh"
!ifndef VERSION
  !define VERSION "0.2.0"
!endif
!define APPNAME "Duru"
!define UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Duru"

Name "${APPNAME}"
OutFile "..\release\Duru-Setup-${VERSION}.exe"
InstallDir "$LOCALAPPDATA\Programs\Duru"
InstallDirRegKey HKCU "Software\Duru" "InstallDir"
RequestExecutionLevel user
SetCompressor /SOLID lzma
!define MUI_ICON "..\resources\icon.ico"
!define MUI_UNICON "..\resources\icon.ico"
!define MUI_FINISHPAGE_RUN "$INSTDIR\Duru.exe"
!define MUI_FINISHPAGE_RUN_TEXT "두루 실행하기"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Korean"

VIProductVersion "${VERSION}.0"
VIAddVersionKey /LANG=${LANG_KOREAN} "ProductName" "Duru"
VIAddVersionKey /LANG=${LANG_KOREAN} "FileDescription" "Duru 설치 프로그램"
VIAddVersionKey /LANG=${LANG_KOREAN} "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=${LANG_KOREAN} "LegalCopyright" "Duru"

Section "Install"
  ; 실행 중인 두루를 닫는다 (데이터는 매 저장마다 파일에 기록되므로 안전)
  nsExec::Exec 'taskkill /IM Duru.exe /F'
  Sleep 500
  SetOutPath "$INSTDIR"
  RMDir /r "$INSTDIR\resources"
  File /r "..\release\win-unpacked\*.*"
  File "..\resources\icon.ico"
  WriteUninstaller "$INSTDIR\Uninstall Duru.exe"
  CreateDirectory "$SMPROGRAMS\Duru"
  CreateShortCut "$SMPROGRAMS\Duru\Duru.lnk" "$INSTDIR\Duru.exe" "" "$INSTDIR\icon.ico"
  CreateShortCut "$SMPROGRAMS\Duru\Duru 제거.lnk" "$INSTDIR\Uninstall Duru.exe"
  CreateShortCut "$DESKTOP\Duru.lnk" "$INSTDIR\Duru.exe" "" "$INSTDIR\icon.ico"
  WriteRegStr HKCU "Software\Duru" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayName" "Duru"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINST_KEY}" "Publisher" "Duru"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayIcon" "$INSTDIR\icon.ico"
  WriteRegStr HKCU "${UNINST_KEY}" "UninstallString" '"$INSTDIR\Uninstall Duru.exe"'
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  nsExec::Exec 'taskkill /IM Duru.exe /F'
  Sleep 500
  ; 사용자 데이터(%APPDATA%\Duru)는 지우지 않는다
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "app.duru.assistant"
  Delete "$DESKTOP\Duru.lnk"
  RMDir /r "$SMPROGRAMS\Duru"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "${UNINST_KEY}"
  DeleteRegKey HKCU "Software\Duru"
SectionEnd
