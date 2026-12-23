; Always for the current user: an "all users" installation would ask for an administrator at every update.
!macro customInstallMode
  !ifndef BUILD_UNINSTALLER
    StrCpy $isForceCurrentInstall "1"
  !endif
!macroend

; The data hold the logins to the stores. An update runs this too and must never touch them.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "Usunąć też dane programu: logowania do hurtowni, dodane hurtownie i ustawienia?$\r$\n$\r$\nTego nie da się cofnąć. Jeśli chcesz zainstalować program ponownie i ich używać, wybierz Nie." /SD IDNO IDNO keepData
    RMDir /r "$APPDATA\${APP_PACKAGE_NAME}"
    ${if} ${FileExists} "$APPDATA\${APP_PACKAGE_NAME}\*.*"
      MessageBox MB_OK|MB_ICONEXCLAMATION "Nie udało się usunąć wszystkich danych. Usuń ręcznie folder:$\r$\n$APPDATA\${APP_PACKAGE_NAME}" /SD IDOK
    ${endIf}
    keepData:
  ${endIf}
!macroend
