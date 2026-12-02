export default {
  updaterStates: {disabled:"Unavailable",idle:"Not checked",checking:"Checking","update-available":"Update available",downloading:"Downloading",downloaded:"Ready to restart and install","not-available":"Up to date",error:"Check failed"},
  updaterHints: {
    portable:"Download the latest portable package and replace it manually. Your writing data is retained.",
    development:"Update packages are not downloaded in development. Installed editions can check for and install updates here.",
    unavailable:"This installation cannot connect to the update service.",
    idle:"Check for desktop updates at any time. You choose when to download and restart to install an update.",
    checking:"Connecting to the update service. Please wait.",
    available:"{{version}} is available. You can keep using the application during the download.",
    downloading:"The update is downloading in the background. Keep the application open.",
    downloaded:"The update is ready. Save any unsaved work before restarting to install it.",
    current:"Your installation is up to date for this release channel.",
    error:"Unable to check for updates. Check your network connection and try again.",
    default:"View the desktop version status here.",
  },
  installModes:{portable:"Portable edition",development:"Development",installed:"Installed edition"},
  channels:{beta:"Beta channel",latest:"Stable channel",other:"{{channel}} channel"},
  badge:{restart:"Restart and install",available:"Update now",downloading:"Updating {{percent}}%",checking:"Check for updates"},
  release:{title:"About this update",fallback:"View the full release notes."},
  "openProjectHomepage": "Open project homepage",

} as const;
