; Always for the current user: an "all users" installation would ask for an administrator at every update.
!macro customInstallMode
  !ifndef BUILD_UNINSTALLER
    StrCpy $isForceCurrentInstall "1"
  !endif
!macroend
