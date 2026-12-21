!macro customInstall
  CreateShortcut "$SMPROGRAMS\Biz Novel Studio Repair.lnk" "$INSTDIR\resources\repair.html" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME}" 0
!macroend

!macro customUnInstall
  Delete "$SMPROGRAMS\Biz Novel Studio Repair.lnk"
!macroend
