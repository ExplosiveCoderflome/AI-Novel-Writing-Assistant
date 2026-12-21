# 桌面版本号与发布标识规则

## Background

桌面客户端有三处会暴露版本信息：界面顶部的当前版本、Electron 打包产物的应用版本、GitHub Release 的发布 tag。如果这些信息分别维护，用户截图、安装包文件名和自动更新判断会很容易出现不一致。

## Current Rule

- `desktop/package.json` 的 `version` 是桌面客户端唯一版本源。
- `docs/releases/release-notes.md` 是完整更新历史的唯一内容源；应用内说明按当前 package version 读取同版本日期条目。发版说明测试要求版本号有对应条目，版本升级不能只改 package version。
- 日常更新合并到当天的 `### YYYY-MM-DD`。正式桌面版使用 `### YYYY-MM-DD · vX.Y.Z`，同日多次发版各保留独立条目，便于客户端按版本读取。后续日常更新不能混入已发布的版本。尚未正式发布的候选版须明确标注，不能宣称可下载。
- 应用内公告从当版日期块读取摘要和列表。用独立的 `#### 致谢` 和单行列表记录已核实的贡献者、Issue / PR 编号及帮助。桌面端首次打开新版本时展示公告，之后可在“版本与更新”展开查看。网页版点击顶部版本号查看，不自动弹出。两端共用同一份版本正文，切换语言只翻译界面标题。GitHub Release 从同一日期块生成，中英文文档站摘要需同步致谢。
- 前端网页开发态从 Vite 注入的 `VITE_APP_VERSION` 读取该版本，桌面运行态优先读取 Electron runtime 提供的 `appVersion`。
- 正式发布 tag 必须是 `vX.Y.Z`，并且 `X.Y.Z` 必须等于 `desktop/package.json` 的 `version`。
- 不在 UI、README 或发布脚本中硬编码另一个客户端版本号。
- GitHub 桌面发布 workflow 必须使用 Node 24 运行时和 Node 24 代际的官方 action，不再依赖 `FORCE_JAVASCRIPT_ACTIONS_TO_NODE24` 去强制旧 Node 20 action。
- 桌面更新状态以 Electron runtime 投影为唯一事实来源；工作区顶部入口、更新弹窗、启动页和系统设置只负责以不同密度展示同一份状态，不各自推断更新结果。
- 工作区顶部版本号是日常更新入口。发现新版本、下载中或等待重启时，入口必须直接显示对应状态；系统设置保留完整详情，但不能作为唯一入口。
- 面向用户的更新状态、错误说明和操作按钮使用中文；底层错误详情写入桌面日志，不把英文异常原文直接暴露给用户。

## Release Steps

1. 发新版桌面包前，先运行 `pnpm release:desktop:bump X.Y.Z` 更新 `desktop/package.json`。
2. 审查本次发布范围，先更新完整历史，再将最新更新块和历史链接同步到 README。候选提交中同时包含 [Mintlify 双语摘要](mintlify-release-document-sync.md)。
3. 合入 `main` 后运行 `node scripts/trigger-desktop-release.cjs --dry-run`，确认工作区、分支、tag、类型检查和测试都通过。dry-run 也执行检查，但不创建 tag 或 push。相同干净提交已有本地通过记录时会复用该记录；需要重新验证时添加 `--force-tests`。
4. 只使用与 `desktop/package.json` 对齐的 `vX.Y.Z` tag 触发正式 GitHub Release。

默认通过 GitHub 工作流打包。用户明确要求本地产物、执行本地打包验证或项目流程明确需要本地准备时才在本机打包。分支名、手动触发和非匹配标签均不能用于正式上传。触发后交付推送的引用与工作流链接，只有用户明确要求时才等待或监控。工作流启动只能证明触发成功，确认正式发布还需要对应版本的公开 Release 和安装资产。

## 发布检查与拒绝规则

`scripts/desktop-release/guard.cjs` 是发布验证门面。创建 tag／push 前运行类型检查、隔离测试库迁移、服务端与前端完整测试、桌面编译及桌面／发版脚本契约测试。测试使用独立临时目录和 SQLite 数据库，不使用作者数据库或应用数据目录；失败时保留输出目录用于诊断。

通过检查不等于长期授权。检查前后读取 HEAD、版本与工作区，期间有代码、版本或提交变化必须重新检查。唯一可复用的本地证据是 `.tmp/desktop-release/<SHA>.json` 中同 SHA、同桌面版本的完整通过记录，且当前工作区必须干净；记录只用于避免 dry-run、实际打 tag 与本地上传之间重复跑同一套检查。实际重跑前（包括使用 `--force-tests`）先清除同 SHA 的旧记录，只在整套检查通过后写入新记录，避免失败后的上传复用过期结果。

正式上传再次核对版本 tag 指向当前 HEAD，且提交属于 main；GitHub 必须提供匹配的 tag ref。不能将旧 SHA 的成功结果、任意环境布尔值、其他分支的验证或不干净工作区当作本次通过证据。

PostgreSQL live gate proof (`.tmp/pg-live-gate.json`) is run-scoped release evidence. `pg-cloud-harness.cjs` invalidates its selected proof path before validating configuration, so an invalid invocation cannot leave a previous pass reusable. Tests and other intentional negative invocations must set `PG_LIVE_PROOF_PATH` to a dedicated temporary file; they must never run against the repository default path, which may contain the real proof downloaded by a release job. The override changes only the cleanup/write target and does not weaken proof validation or the production default.

本地上传还须读取 origin 的已推送 tag（注解 tag 取 peeled commit）并与本次 HEAD 比较，避免发布器在远端缺少 tag 时替旧 main 自动创建发布标识。

`run-electron-builder.cjs` 默认添加 `--publish never`，避免 CI 环境隐式上传。显式 `--publish`、`--publish=...` 与 `-p` 共用同一验证入口，失败不调用上传；重复 publish 参数被拒绝。本地发布脚本仍经过此入口；CI 正式上传改走 `publish-artifacts.cjs`，只上传已校验的既有产物，不得再次 stage／重建。

发布 workflow 仅允许 push 的版本 tag 进入上传任务。手动 workflow_dispatch 并行完成检查和三平台真实打包，不上传 GitHub Release。正式标签可在核对来源和全部摘要后复用同一提交的 beta 候选安装包。构建使用已提交的图标；品牌图标应在开发时生成、审核并提交，避免发布检查期间改写受版本控制的素材。发布说明更新脚本也必须拒绝与 package 版本不符的 tag。并行构建、双证明与构建清单规则见 [桌面发布检查证明边界](desktop-release-checks.md)。

## 平台与原生运行时

Windows 保留 x64 NSIS 和便携包；Mac 通过 macos-latest 的独立 x64/arm64 任务产生未签名 DMG，运行时禁用自动更新并使用 icns 图标；Linux 通过 ubuntu-latest 产生 x64 AppImage 并使用 PNG 图标。Mac 用户通过下载新版安装包升级，不能依赖需要签名的自动更新链。

桌面构建显式固定 SQLite，避免开发者的 PostgreSQL 环境影响生成客户端。每个 afterPack 验证最终包中 better-sqlite3 的 PE/Mach-O/ELF 架构及 Prisma SQLite schema；原生模块由 electron-builder 针对当前 Electron 版本和目标架构重建，不能直接复用宿主 Node 的 SQLite 二进制。生成的 Prisma 客户端、WASM 运行时和迁移目录仍由原 staging 入口复制，不自行拼装另一份客户端。

包内验证与职责归属见 [打包模块边界](../../../desktop/scripts/packaging/README.md)。配置使用 [electron-builder 平台选项](https://www.electron.build/mac/)；可选二进制安装使用 [pnpm supportedArchitectures](https://pnpm.io/settings#supportedarchitectures)。

原生重编译的 buildPath 和 projectRootPath 必须同时指向 staging。electron-builder 默认会使用 workspaceRoot 扫描依赖，仅脱离 staging 硬链接仍可能改写源码 SQLite 的 ABI，表现为打包后 Node 测试报 Electron NODE_MODULE_VERSION。beforePack 通过既有 @electron/rebuild 限定范围，并以 npmRebuild=false 禁止默认重编译，保留正常依赖收集；本地验证须确认源码二进制散列保持不变且 Node 可加载。

## 工作区依赖与部署快照

桌面包通过 `pnpm deploy --prod` 使用注入的 `@ai-novel/server`，而源码运行使用 server importer。新增服务端生产依赖时，必须同步检查锁文件的 `server` importer 和 `snapshots` 中 `@ai-novel/server@file:server(...)` 的依赖集合；仅在 importer 和 packages 中出现新库，仍可能通过 frozen install，却在桌面部署时遗漏该库。

`stage-desktop.cjs` 在部署、Prisma 运行时整理后逐项解析服务端生产依赖，并要求解析结果位于部署目录内，防止借用源码工作区的依赖掩盖漏包。出现 Electron 的 `production dependency not found` 时，先核对注入快照，不应临时复制单个依赖或升级无关依赖。修复后使用新的临时部署目录验证闭包，再通过 GitHub 执行完整打包。

## Failure Modes

- 如果界面顶部显示版本和安装包文件名不一致，先检查打包所用 commit 的 `desktop/package.json`，不要在前端组件里补一个临时版本。
- 如果 GitHub Release tag 已存在，不能复用同一个版本重新上传；应继续 bump 到新的 `X.Y.Z`。
- 如果发版前只更新 release notes 但没有 bump 桌面版本，自动更新链路会把新包识别成旧版本，必须先修正版本源再发布。
- 如果应用内没有显示对应更新，先核对完整更新历史是否存在当前版本的日期条目；不要再复制一份独立的应用内说明对象。
- 如果 GitHub Actions 提示某个 action 仍在使用 Node 20，应优先升级该 action 的 major 版本，而不是重新加入强制运行时环境变量。

## Related Modules

- `client/vite.config.ts`：把桌面版本注入网页开发态和普通前端构建。
- `client/src/lib/constants.ts`：统一导出前端可用的 `APP_VERSION`。
- `client/src/components/layout/desktopUpdaterPresentation.ts`：统一更新状态、安装形态和通道的用户文案。
- `client/src/components/layout/DesktopUpdatePanel.tsx`：供顶部弹窗与系统设置复用的更新操作面板。
- `desktop/src/main.ts`：桌面运行态把 Electron `app.getVersion()` 注入 renderer。
- `desktop/src/runtime/updater.ts`：检查、下载和安装状态的事实来源。
- `scripts/bump-desktop-version.cjs` 与 `scripts/trigger-desktop-release.cjs`：版本推进与正式发布 tag 校验。
