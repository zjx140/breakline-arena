Unicode true
RequestExecutionLevel user
ManifestDPIAware true
SetCompressor /SOLID lzma
SetCompressorDictSize 16
CRCCheck force
!include "MUI2.nsh"
!include "x64.nsh"
!include "LogicLib.nsh"
!define PRODUCT "越界行动 BREAKLINE"
!define VERSION "2.0.0-accounts.5"
!define APPKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\BREAKLINE.Arena.Player"
!define PROGRAMS "越界行动 BREAKLINE"
!define OUTPUT "${DIST}\BREAKLINE-WebView2-Setup-Win64-${VERSION}.exe"
Name "${PRODUCT}"
OutFile "${OUTPUT}"
InstallDir "$LOCALAPPDATA\Programs\BREAKLINE Arena"
BrandingText "BREAKLINE    /    PLAYER   v${VERSION}"
VIProductVersion "2.0.0.5"
VIAddVersionKey /LANG=2052 "FileVersion" "2.0.0.5"
VIAddVersionKey /LANG=2052 "ProductVersion" "${VERSION}"
VIAddVersionKey /LANG=2052 "ProductName" "${PRODUCT}"
VIAddVersionKey /LANG=2052 "FileDescription" "${PRODUCT} · WebView2 客户端安装程序"
VIAddVersionKey /LANG=2052 "LegalCopyright" "BREAKLINE Arena"
!define MUI_ICON "${BRANDING}\icon.ico"
!define MUI_UNICON "${BRANDING}\icon.ico"
!define MUI_WELCOMEFINISHPAGE_BITMAP "${BRANDING}\wizard.bmp"
!define MUI_UNWELCOMEFINISHPAGE_BITMAP "${BRANDING}\wizard.bmp"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "安装越界行动 BREAKLINE"
!define MUI_WELCOMEPAGE_TEXT "Windows x64 WebView2 客户端  ·  v${VERSION}$\r$\n$\r$\n包含独立游戏窗口与离线人机。联机时请输入房主提供的 HTTPS 网址，后续可直接打开已保存的站点。$\r$\n$\r$\n游戏在独立 WebView2 窗口中运行。请先关闭旧客户端。需要新版 Microsoft Edge WebView2 运行时。"
!insertmacro MUI_PAGE_WELCOME
!define MUI_COMPONENTSPAGE_NODESC
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_TITLE "安装完成"
!define MUI_FINISHPAGE_TEXT "现在可以从开始菜单启动越界行动。$\r$\n$\r$\n选择「在线联机」设置服务器，或选择「离线人机」直接开始游戏。"
!define MUI_FINISHPAGE_RUN "$INSTDIR\BREAKLINE.exe"
!define MUI_FINISHPAGE_RUN_TEXT "启动越界行动"
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_UNPAGE_FINISH
!insertmacro MUI_LANGUAGE "SimpChinese"

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_OK|MB_ICONSTOP "本安装程序需要 64 位 Windows。" /SD IDOK
    Abort
  ${EndIf}
  SetRegView 64
  SetShellVarContext current
  ReadRegStr $0 HKCU "${APPKEY}" "InstallLocation"
  ${If} $0 != ""
    StrCpy $INSTDIR $0
  ${EndIf}
FunctionEnd

Section "独立游戏窗口与离线人机（必选）"
  SectionIn RO
  ReadRegStr $0 HKCU "${APPKEY}" "InstallLocation"
  ${If} $0 == ""
    IfFileExists "$INSTDIR\index.html" conflict
    IfFileExists "$INSTDIR\BREAKLINE.exe" conflict
    IfFileExists "$INSTDIR\Uninstall.exe" conflict
    IfFileExists "$INSTDIR\使用说明.txt" conflict
    IfFileExists "$SMPROGRAMS\${PROGRAMS}\越界行动.lnk" conflict
    IfFileExists "$SMPROGRAMS\${PROGRAMS}\使用说明.lnk" conflict
    IfFileExists "$SMPROGRAMS\${PROGRAMS}\卸载越界行动.lnk" conflict
    Goto checknew
    conflict:
      MessageBox MB_OK|MB_ICONSTOP "目标位置存在同名文件，请选择单独的空目录。" /SD IDOK
      Abort
  ${ElseIf} $0 != $INSTDIR
    MessageBox MB_OK|MB_ICONSTOP "已有安装。请使用原安装目录，或先卸载原版本。" /SD IDOK
    Abort
  ${EndIf}
  ReadRegStr $1 HKCU "${APPKEY}" "DisplayVersion"
  ${If} $1 == "${VERSION}"
    Goto install
  ${EndIf}
  checknew:
    IfFileExists "$INSTDIR\Microsoft.Web.WebView2.Core.dll" conflict
    IfFileExists "$INSTDIR\Microsoft.Web.WebView2.Wpf.dll" conflict
    IfFileExists "$INSTDIR\WebView2Loader.dll" conflict
    IfFileExists "$INSTDIR\WebView2-LICENSE.txt" conflict
    IfFileExists "$INSTDIR\WebView2-NOTICE.txt" conflict
  install:
  SetOutPath "$INSTDIR"
  File "${PAYLOAD}\BREAKLINE.exe"
  File "${PAYLOAD}\index.html"
  File "${PAYLOAD}\Microsoft.Web.WebView2.Core.dll"
  File "${PAYLOAD}\Microsoft.Web.WebView2.Wpf.dll"
  File "${PAYLOAD}\WebView2Loader.dll"
  File "${PAYLOAD}\WebView2-LICENSE.txt"
  File "${PAYLOAD}\WebView2-NOTICE.txt"
  File "${PAYLOAD}\使用说明.txt"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateDirectory "$SMPROGRAMS\${PROGRAMS}"
  CreateShortcut "$SMPROGRAMS\${PROGRAMS}\越界行动.lnk" "$INSTDIR\BREAKLINE.exe"
  CreateShortcut "$SMPROGRAMS\${PROGRAMS}\使用说明.lnk" "$INSTDIR\使用说明.txt"
  CreateShortcut "$SMPROGRAMS\${PROGRAMS}\卸载越界行动.lnk" "$INSTDIR\Uninstall.exe"
  WriteRegStr HKCU "${APPKEY}" "DisplayName" "${PRODUCT} · WebView2 客户端"
  WriteRegStr HKCU "${APPKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${APPKEY}" "Publisher" "BREAKLINE"
  WriteRegStr HKCU "${APPKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${APPKEY}" "DisplayIcon" "$INSTDIR\BREAKLINE.exe"
  WriteRegStr HKCU "${APPKEY}" "UninstallString" '$\"$INSTDIR\Uninstall.exe$\"'
  WriteRegStr HKCU "${APPKEY}" "QuietUninstallString" '$\"$INSTDIR\Uninstall.exe$\" /S'
  WriteRegDWORD HKCU "${APPKEY}" "EstimatedSize" 12390
  WriteRegDWORD HKCU "${APPKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${APPKEY}" "NoRepair" 1
SectionEnd

Section "桌面快捷方式"
  IfSilent done
  IfFileExists "$DESKTOP\${PROGRAMS}.lnk" done
  ClearErrors
  CreateShortcut "$DESKTOP\${PROGRAMS}.lnk" "$INSTDIR\BREAKLINE.exe"
  IfErrors done
  WriteRegDWORD HKCU "${APPKEY}" "DesktopShortcut" 1
  done:
SectionEnd

Function un.onInit
  SetRegView 64
  SetShellVarContext current
  ReadRegStr $0 HKCU "${APPKEY}" "InstallLocation"
  ${If} $0 != $INSTDIR
    MessageBox MB_ICONSTOP|MB_OK "当前目录与注册的安装目录不符。为保护现有文件，已停止卸载。" /SD IDOK
    Abort
  ${EndIf}
FunctionEnd

Section "Uninstall"
  Delete "$INSTDIR\BREAKLINE.exe"
  IfFileExists "$INSTDIR\BREAKLINE.exe" busy
  Delete "$INSTDIR\index.html"
  Delete "$INSTDIR\Microsoft.Web.WebView2.Core.dll"
  Delete "$INSTDIR\Microsoft.Web.WebView2.Wpf.dll"
  Delete "$INSTDIR\WebView2Loader.dll"
  Delete "$INSTDIR\WebView2-LICENSE.txt"
  Delete "$INSTDIR\WebView2-NOTICE.txt"
  Delete "$INSTDIR\使用说明.txt"
  ReadRegDWORD $0 HKCU "${APPKEY}" "DesktopShortcut"
  ${If} $0 == 1
    Delete "$DESKTOP\${PROGRAMS}.lnk"
  ${EndIf}
  Delete "$SMPROGRAMS\${PROGRAMS}\越界行动.lnk"
  Delete "$SMPROGRAMS\${PROGRAMS}\使用说明.lnk"
  Delete "$SMPROGRAMS\${PROGRAMS}\卸载越界行动.lnk"
  RMDir "$SMPROGRAMS\${PROGRAMS}"
  DeleteRegKey HKCU "${APPKEY}"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  Goto end
  busy:
    MessageBox MB_OK|MB_ICONEXCLAMATION "请先关闭越界行动客户端，再重新卸载。" /SD IDOK
    Abort
  end:
SectionEnd
