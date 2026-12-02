export default {
  updaterStates: {disabled:"暂不可用",idle:"等待检查",checking:"正在检查","update-available":"发现新版本",downloading:"正在下载",downloaded:"等待重启安装","not-available":"版本较新",error:"检查失败"},
  updaterHints: {
    portable:"便携版需要下载新版安装包后手动替换，现有创作数据不会受到影响。",
    development:"开发环境不会下载安装包，正式安装版可在这里检查和安装更新。",
    unavailable:"此安装包暂时无法连接版本更新服务。",
    idle:"可随时检查桌面版更新。发现新版本后，由你确认下载和重启安装。",
    checking:"正在连接版本更新服务，请稍候。",
    available:"{{version}} 可用，下载期间可以继续使用应用。",
    downloading:"更新包正在后台下载，请保持应用打开。",
    downloaded:"更新包准备完成。重启应用后会自动安装，未保存的输入请先保存。",
    current:"当前安装包符合此更新通道的最新版本。",
    error:"未能完成版本检查，请确认网络连接后重试。",
    default:"可在这里查看桌面版版本状态。",
  },
  installModes:{portable:"便携版",development:"开发环境",installed:"安装版"},
  channels:{beta:"测试通道",latest:"稳定通道",other:"{{channel}} 通道"},
  badge:{restart:"重启安装",available:"立即更新",downloading:"更新 {{percent}}%",checking:"检查更新"},
  release:{title:"本次更新介绍",fallback:"查看完整更新说明。"},
  "openProjectHomepage": "打开项目首页",

} as const;
