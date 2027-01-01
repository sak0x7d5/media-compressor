; Installer hooks for Shrinkify.
;
; Two jobs: replacing a copy installed under the app's old name, and removing
; the Explorer menu on uninstall.

; The app was called Media Compressor up to 0.1.0. Tauri keys the install
; folder, the uninstall entry and the shortcuts by product name, so to Windows
; the renamed app is a different one: without this, an update would leave two
; apps installed, and the Start menu would go on opening the old one.
!define OLD_PRODUCTNAME "Media Compressor"
!define OLD_UNINSTKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${OLD_PRODUCTNAME}"

Var ReplacedOldName
Var OldDesktopShortcut

!macro NSIS_HOOK_PREINSTALL
  StrCpy $ReplacedOldName 0
  StrCpy $OldDesktopShortcut 0

  ; Written by Tauri's template with literal quotes around the path.
  ReadRegStr $R7 HKCU "${OLD_UNINSTKEY}" "InstallLocation"
  StrCpy $R8 $R7 1
  ${If} $R8 == '"'
    StrCpy $R7 $R7 "" 1
    StrCpy $R7 $R7 -1
  ${EndIf}

  ${If} $R7 != ""
  ${AndIf} ${FileExists} "$R7\uninstall.exe"
    ${If} ${FileExists} "$DESKTOP\${OLD_PRODUCTNAME}.lnk"
      StrCpy $OldDesktopShortcut 1
    ${EndIf}

    ; /S also closes the old app if it is running, and leaves its settings
    ; folder alone, which `adopt_previous_config` then copies from. `_?=` makes
    ; the uninstaller run in place so ExecWait really waits; the price is that
    ; it cannot delete itself, hence the two lines after it.
    DetailPrint "Replacing ${OLD_PRODUCTNAME}"
    ClearErrors
    ExecWait '"$R7\uninstall.exe" /S _?=$R7' $R8
    ${IfNot} ${Errors}
    ${AndIf} $R8 = 0
      Delete "$R7\uninstall.exe"
      RMDir "$R7"
      StrCpy $ReplacedOldName 1
    ${EndIf}
    ; A failure is not fatal: two apps side by side beats no update at all.
    ClearErrors
  ${EndIf}

  ; The old copy may have been in the folder chosen for this one.
  SetOutPath $INSTDIR
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; An in-app update skips creating shortcuts, on the grounds that the previous
  ; version's are still there. Here they have just gone with the old name, and
  ; without one in the Start menu the app cannot be found, nor can Windows
  ; attribute its notifications.
  ${If} $ReplacedOldName = 1
  ${AndIf} $UpdateMode = 1
    StrCpy $UpdateMode 0
    Call CreateOrUpdateStartMenuShortcut
    ${If} $OldDesktopShortcut = 1
      Call CreateOrUpdateDesktopShortcut
    ${EndIf}
    StrCpy $UpdateMode 1
  ${EndIf}
!macroend

; --- The Explorer menu ---
;
; The app can add a "Shrink" cascade to Explorer's right-click menu, which lives
; entirely under HKEY_CURRENT_USER\Software\Classes. Uninstalling has to take it
; with it: left behind, the shell keeps offering menu entries that launch an
; executable which is no longer there.
;
; The app's own `shell_integration::unregister` is the same operation, but it
; cannot run here — by uninstall time there may be no working copy of the app to
; run it, and a user who never opened Settings to turn the menu off would be
; left with the keys either way.
;
; This assumes a per-user install, which is Tauri's NSIS default. Setting
; bundle.windows.nsis.installMode to "perMachine" would run the uninstaller
; elevated, so HKCU would resolve to the administrator's hive and this would
; silently clean nothing.

; DeleteRegKey removes the key and everything under it. A key that was never
; written simply sets the error flag, which nothing here reads, so uninstalling
; a copy that never enabled the menu is a no-op rather than a failure.
!macro RemoveShrinkVerb EXTENSION
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\${EXTENSION}\shell\MediaCompressorCompress"
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ; The one shared definition of the submenu that every extension points at.
  DeleteRegKey HKCU "Software\Classes\MediaCompressor.ShrinkMenu"

  ; Kept in step with EXTENSIONS in src-tauri/src/shell_integration.rs. A test
  ; there reads this file and fails if the two lists drift apart, because an
  ; extension added there and forgotten here is a key nothing ever removes.
  !insertmacro RemoveShrinkVerb ".mp4"
  !insertmacro RemoveShrinkVerb ".mov"
  !insertmacro RemoveShrinkVerb ".mkv"
  !insertmacro RemoveShrinkVerb ".webm"
  !insertmacro RemoveShrinkVerb ".avi"
  !insertmacro RemoveShrinkVerb ".m4v"
  !insertmacro RemoveShrinkVerb ".wmv"
  !insertmacro RemoveShrinkVerb ".flv"
  !insertmacro RemoveShrinkVerb ".mpg"
  !insertmacro RemoveShrinkVerb ".mpeg"
  !insertmacro RemoveShrinkVerb ".gif"
  !insertmacro RemoveShrinkVerb ".png"
  !insertmacro RemoveShrinkVerb ".jpg"
  !insertmacro RemoveShrinkVerb ".jpeg"
  !insertmacro RemoveShrinkVerb ".webp"
  !insertmacro RemoveShrinkVerb ".avif"
  !insertmacro RemoveShrinkVerb ".bmp"
  !insertmacro RemoveShrinkVerb ".tif"
  !insertmacro RemoveShrinkVerb ".tiff"
  ; Registered by earlier builds and retired since; the key is still there on
  ; any machine that enabled the menu under one of them. Mirrors
  ; RETIRED_EXTENSIONS in shell_integration.rs.
  !insertmacro RemoveShrinkVerb ".ts"
!macroend
