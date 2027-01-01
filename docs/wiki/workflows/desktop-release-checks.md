# 桌面发布检查证明边界

## Background

桌面发布包含可移植检查、PostgreSQL live 验收、以及按平台 stage／打包。把可移植检查串在 PG gate 之后、或在发布 job 内再次 stage／electron-builder，会拉长关键路径；Mac 双架构若各自 `--publish always`，还会竞态覆盖 `latest-mac.yml`。

## Decision

- `pg-live-gate`、`release-checks`、各 OS／arch `build-*` 尽可能并行。
- `release-checks` 只产出可移植证明，不依赖、不下载 PG proof。当同一仓库、同一 `HEAD` SHA、同一桌面版本在最近 6 小时内已有维护者手动触发并通过的 `workflow_dispatch` 预检产物（`desktop-preflight-<SHA>-<run_attempt>`）时，`scripts/desktop-release/run.cjs` 可复用该预检结果并仍在本轮强制执行 `desktop build` 与 `test:release-guards`；任意字段不匹配、过期或缺失即自动回退跑完整可移植检查。
- 每个平台只 stage／pack 一次（`--publish never`）；Windows 签名在构建阶段完成。
- 所有平台构建在写入 `build-manifest.json` 之前必须通过沙箱 preload 静态校验（`afterPack` 与 `verify-desktop-package.cjs` 均检查 `app.asar` 内 `dist/preload.js` 与 `dist/recoveryPreload.js` 仅加载 Electron 沙箱允许模块）和真实打包产物启动冒烟（`desktop/scripts/verify-desktop-launch.cjs`，验证 `server-healthy`、`renderer-ready`、`main-window-shown`、`app-shell-ready`、`/api/health` 200、零 preload/渲染致命日志，以及二次启动后书稿与偏好保留）。
- 唯一上传入口 `publish-release` 在全部所需检查成功后，校验双证明 + 构建清单摘要，再上传既有产物与更新元数据；不再次 stage 或 electron-builder 重建。支持通过 `AI_NOVEL_STAGING_PERCENTAGE`（1~100 整数）在上传 `latest*.yml` 时写入灰度比例，并通过 `scripts/desktop-release/rollout-control.cjs` 提升灰度或紧急止血回指上一健康版本。
- Mac 双架构的 `latest-mac.yml` 在上传前集中合并，避免竞态丢架构。

## Current Rule

### 日常联调与发布

`pnpm verify:delivery` 在 PR 中运行精选用例和隔离 API 验收。开书方向复核、整书交付、正文预算、资料写入、首本书引导、实时重连等曾在全量测试中暴露的契约问题也纳入精选检查。调整 Prompt、国际化依赖和查询接口时，要同时维护测试替身及其业务断言。精选检查使用的初始数据库可能没有业务表，需要真实数据的测试必须显式建立独立夹具。

发布检查还会执行 `pnpm test:all`。服务端失败时该命令会在客户端运行前退出，排查时应分别运行两端完整套件。类型检查会重新生成 Prisma Client，须先完成这一步，再启动依赖它的服务端测试。

### 可移植检查证明

必须同时匹配：

- checkout 的 `HEAD`；
- `GITHUB_RUN_ID` 与 `GITHUB_RUN_ATTEMPT`；
- `desktop/package.json` 的稳定版本；
- 固定可移植检查清单（含 `test:quality`）；
- `status=passed`。

工作区中的 `.tmp/desktop-release/<SHA>.json` 只服务本地检查复用，不能作为 CI 信任根。

### PG live proof

`.tmp/pg-live-gate.json` 仍是 run-scoped 发布证据。上传入口与 `verify-proof.cjs` / `verifyUpload` 必须 fail-closed。`check.cjs`（含 `workflow_dispatch` verify-only）在 CI 中仍要求当前 run 的 PG proof；本地非 CI 仍执行 `test:pg-live`。

### P0 响应与紧急发布

1. 默认分支上线紧急报告模板后，用户选择桌面 P0 模板，GitHub 将 Issue 指派给仓库维护者 `ExplosiveCoderflome`。负责人变更时同步模板。通知依赖 GitHub 账号设置，普通报告和应用崩溃不会自动触发这条路径。记录首次反馈、确认、停止分发、修复包齐套与用户恢复时间。维护者核对故障版本和最近健康版本，先以 `halt --dry-run` 校验，取得授权后止损。不要根据公开 Issue 自动撤版。
2. 从 `main` 隔离修复，确认 `beta` 候选不夹带未验收改动。手动在 `beta` 运行 Desktop Release。同批并行运行 PG、五组隔离测试和四套真实构建。每组执行类型检查与隔离数据库迁移。服务端 fast 和 integration 分机执行，合起来覆盖原 `all`，另有客户端、服务端质量和桌面契约组。客户端多语言测试直接引用 `server/dist` 的导演与任务投影，独立运行时必须先编译服务端。汇总时逐项检查本次批次、提交、版本和完整命令清单，重新验证安装包、合并更新清单，再记录四份构建清单的 SHA-256。任一项失败均不产生可晋级记录。
3. 仅将验证通过的同一提交晋级到 `main`。核对工作流、分支、SHA、版本和运行结论后可下载 `desktop-preflight-<SHA>-<attempt>` 到 `.tmp/desktop-release/` 进行本地 dry-run。经授权推送匹配标签后，正式任务重跑 PG 和快速守卫。只有 6 小时内同仓库、同 `beta` 工作流、同 SHA 和版本的成功预检，且四份原始产物完整时才复用。缺失时重新构建。复用时保留原运行编号与批次，上传前重新查验来源、四份清单摘要与全部文件字节，禁止更换文件或改写证明。正式版双证明始终来自本次标签运行。
4. 先创建 GitHub 草稿，批量上传安装包与 blockmap，再上传更新清单。逐一核对远端文件状态、大小和 SHA-256 后统一公开。失败时保留未发布草稿供排查，不覆盖已有公开版本。正式发布后验证官方下载、恢复入口与更新清单，确认作者可以重新打开原书稿并继续保存。

### 构建清单

每个 `build-*` job 写入 `build-manifest.json`，绑定 head／run／attempt／version／os／arch，并记录允许上传文件的 size／sha256／sha512。上传前必须：

- 清单与经核对的构建来源 run／attempt、当前 HEAD／版本／平台一致；
- 文件名为 basename，路径不得逃逸构建目录；
- 拒绝符号链接与非普通文件；
- 磁盘字节摘要与清单一致；
- 现网所需安装包、blockmap（如有）与 `latest*.yml` 齐全。

构建 job 权限为 `contents: read`，不提供发布用 GH token。签名／打包字节在写入 `build-manifest.json` 之前固定；manifest 与 `latest*.yml` 的 sha512／size 必须一致。上传 job 只上传已校验字节，不得改写安装包后再传；先传安装包与 blockmap，再传更新元数据。Mac 双架构在上传前合并为完整 `latest-mac.yml`，并与两侧 manifest 摘要核对。各平台各自 `stage:desktop`，不得跨 OS／arch 共用 native stage 产物。

安装包 `artifactName` 必须使用连字符 basename（如 `Biz-Novel-Studio-${version}-...`），不得用带空格的 `${productName}`：否则磁盘文件名与 `latest*.yml`／GitHub Release 资源名分叉，构建清单绑定会 fail-closed。应用显示名仍用 `productName: "Biz Novel Studio"`。

### 平台专属保留

- Windows：真实 Prisma 生产 probe（`windows-publish-path-verify`）、`desktop/tests/*.test.cjs` 契约单测、PE／布局与沙箱 preload 验证（`verify-desktop-package`）、真实打包启动冒烟（`verify-desktop-launch --platform win-x64`）、NSIS／portable 打包与构建期签名。
- 已在 Ubuntu `test:all`／`test:quality` 覆盖的迁移与 quality 门禁不在 Windows 发布路径重复执行。
- macOS／Linux：本平台打包契约、原生构建检查与真实启动冒烟（macOS 双架构分别在原生机器启动，避免把 Rosetta 首次转译时间计入后端启动、Linux `xvfb-run`）保留在对应 `build-*` 与 `pack-*` job。
- 启动自救与更新通道契约：
  - `resolveDesktopUpdateChannel()`（`desktop/src/runtime/paths.ts`）优先读取 `AI_NOVEL_UPDATE_CHANNEL`，其次读取打包进 `resources/app-update.yml` 的 `channel`/`releaseType`，最后才回退 `beta`，避免正式安装包把 `allowPrerelease` 误设为 `true`。
  - 自动更新检查在启动阶段独立调度，不再依赖主界面 `appShellReady`。
  - 主进程同时监听 `preload-error`、`did-fail-load`、`render-process-gone` 并启用启动看门狗超时（默认 60s，覆盖后端 45s 健康等待，Apple Silicon 转译 Intel 版时分别为 150s 与 120s，`AI_NOVEL_STARTUP_TIMEOUT_MS` 可调）；任一触发均关闭 splash、隐藏异常主窗口并弹出独立沙箱恢复窗口（`desktop/src/recoveryPreload.ts` + `desktop/src/runtime/startupRecovery.ts`），支持一键检查/下载修复版、正式版前 30 分钟每 30 秒轻量查询官方 Latest 跳转，网络异常逐步退避，每 3 分钟完整检查、Mac/便携版直达官方下载页、打开数据目录与导出诊断日志。
  - 退出应用后可用 `--startup-recovery` 直接打开恢复页，跳过主工作区、本地服务和数据导入。三平台打包后还要在新临时目录启动此模式，确认恢复页通信成功、窗口可见、未创建书稿库。启动检查与恢复轮询只查询，用户确认后才下载。恢复窗口在安装前再次检查版本，撤回或无法确认时保留手动处理入口。超时后主界面就绪则收起恢复窗并取消安装意图。恢复页自身加载失败或 10 秒内未完成通信时，改用系统对话框提供官方下载与数据、日志目录。
  - Windows 安装版在开始菜单提供 `Biz Novel Studio Repair`，浏览器打开安装目录下的 `resources/repair.html`，无需启动 Electron。只提供官方更高稳定版的 x64 安装包，按需校验用户选中的文件名、大小、SHA-256 和最新发布状态。用户手动运行安装向导。此入口不会读取书稿，不向旧版补装。若浏览器不支持校验或无法核对版本，禁止提示验证通过。
  - Windows 下载 v0.9.4 基线包遇到 HTTP 408、429、500、502、503 或 504 时，等待 5 秒、10 秒后最多重试两次。下载仍失败或校验摘要不符时终止预检。
  - Windows Server 2022 临时 runner 用全机模式和固定摘要的健康版 v0.9.4 实装，跳过 v0.9.5，再覆盖安装候选包。旧版本只缺少 `app-shell-ready` 记录，候选包每次都要重新验证四个信号和健康接口。隔离目录中核对章节正文、角色、偏好和续写。更换基线时同时核对版本、摘要和启动契约。Linux 使用实际配置的程序名，保留 Chromium 沙箱和生产启动时限。
  - 仅复用同仓库 `beta` 手动预检的成功结果，精确匹配工作流、提交、版本、运行次数及 6 小时时限。复用后快速检查失败必须阻断。
- 分批推送与紧急止血：
  - 恢复窗口按 GitHub 的 prerelease 标记识别 beta 包，跳过草稿。手动推荐前核对平台清单和版本，按 electron-updater 的设备分组判断灰度资格。自动检查明确无更新时，手动探测仅能补充撤回提示。公开下载页和 Windows 独立修复页仍允许用户自行下载，灰度控制只限制客户端推荐。
  - 发布时可配置仓库变量 `AI_NOVEL_STAGING_PERCENTAGE`（如 `15`）先小流量推送自动更新，确认稳定后执行 `pnpm run release:desktop:rollout -- --action promote --tag vX.Y.Z --percentage 100` 放量。
  - 若线上版本出现启动阻断，执行 `pnpm run release:desktop:rollout -- --action halt --bad-tag vX.Y.Z --fallback-tag vX.Y.W`（可先加 `--dry-run` 预览），将故障版转为草稿并恢复上一健康版本为 `Latest`，随后回读确认两项状态。只标为 prerelease 仍会向 beta 用户分发。若仓库禁止撤回已发布版本，命令会报错，应立即核对发布状态并准备更高版本。这只停止后续分发。已安装用户保留原数据并等待更高版本，禁止用旧程序自动打开新版数据库。灰度元数据按原文件名上传，变更前核对三份清单。
- macOS 代码签名与封签守卫：`desktop/electron-builder.config.cjs` 在未提供 Apple Developer ID 证书（`CSC_LINK` / `MAC_CSC_LINK`）时必须显式设置 `mac.identity: "-"`、`hardenedRuntime: false`、`timestamp: "none"`，不得改回 `identity: null`；否则产物缺少 `Contents/_CodeSignature/CodeResources` 完整封签，仅剩编译期 `linker-signed` 半签名，会在 Apple Silicon（arm64）上触发「已损坏」或直接 `SIGKILL`。`build-mac` 与 `pack-mac` 在打包后、写 `build-manifest.json` 之前必须运行 `desktop/scripts/packaging/verify-mac-signature.cjs`，校验 `CodeResources` 非空、`codesign --verify --deep --strict` 通过，并显式拒绝 `linker-signed` 与 `Sealed Resources=none`。
- Linux AppImage：Sharp 的 `.node` 和同架构 `libvips-cpp.so.*` 必须按原有相邻依赖结构部署在 `app.asar.unpacked`。ELF loader 按 Sharp 的相对 RPATH 从磁盘加载共享库，无法读取 ASAR 内的文件。`afterPack` 必须校验两者的磁盘路径和 ELF 架构，不能只看归档文件清单。

### 非发布三平台打包验收

PR 验证不注入任何签名密钥。electron-builder 默认在 PR 中连本地临时签名也会跳过，因此只有 macOS 的 DMG 打包步骤设置 `CSC_FOR_PULL_REQUEST=true`，使用 `identity: "-"` 完成临时签名。两种架构都要通过封签校验和真实启动测试。Windows 在该流程中验证无签名安装包，正式发布的签名策略保持不变。

`Desktop Pack Verify`（`.github/workflows/desktop-pack-verify.yml`）在 PR／指定分支上以 `contents: read` 真实打包 Win setup+portable、Mac x64／arm64 DMG、Linux AppImage（一律 `--publish never`），再由 `verify-pack-artifacts.cjs` 重算摘要、绑定 `latest*.yml`，并合并双架构 `latest-mac.yml`。该路径：

- 不创建 tag、不上传 GitHub Release、不提供发布用 `GH_TOKEN`；
- 不替代正式 tag 发布的双证明（PG + release-checks）；
- 与 `windows-publish-path-verify` 并行保留：后者继续覆盖 Windows Prisma 生产 probe，本 workflow 的 Windows job 保留 PE／布局验证。

手动 `workflow_dispatch` Desktop Release 若因集成权限返回 403，属于正常授权缺口；不得用其他身份或内部 API 绕权，应改走本非发布打包验收或正式 tag 路径。

## Failure Modes

发布清单的额外文件和链接文件要分别测试。验证链接时保留预期文件数与安装包后缀，确保实际执行文件类型检查。Windows 仅在创建文件符号链接遇到 `EPERM` 时改用临时目录联接，并验证它确实是链接。Linux 仍使用文件符号链接。桌面启动测试的模块表应同步维护局域网偏好和前端资源目录，避免误读本机配置。

缺少 PG proof、缺少 checks 证明、失败状态、错误 head／run／attempt／version／os／arch／hash、缺更新文件、路径逃逸或符号链接，都必须拒绝上传。`workflow_dispatch` 不得进入上传。`publish-artifacts.cjs --dry-run` 可验证计划但不上传。非发布 pack verify 在摘要／双架构／所需包名失败时同样 fail-closed，且不得开启上传开关。

### Prisma 预检配置依赖边界

`pg-live-gate` 与新工作区 `prisma:generate` 会在构建 `@ai-novel/shared` 之前直接加载 `server/prisma.config.ts`。因此 `server/prisma.config.ts` → `server/src/config/database.ts` 及其直接/间接本地依赖必须保持纯 Node 运行时边界（仅依赖 Node 内置模块和环境变量），**严禁**引入 `@ai-novel/shared`、`server/src/middleware/errorHandler.ts`、`server/src/platform/deployment/demo/config.ts`、`server/src/runtime/appPaths.ts` 或 `server/src/config/diagnostics.ts`。演示沙盒的纯环境变量判定独立放在 `server/src/platform/deployment/demo/env.ts`，由 `database.ts`、`appPaths.ts`、`diagnostics.ts` 直接引用，避免全新环境因缺少 `shared/dist` 报错或与错误处理模块形成循环依赖；该边界由 `server/tests/demoSandbox.test.js` 持续守卫。

### Windows Prisma 子进程

Windows 的 `.cmd` 批处理入口不能通过 `spawnSync(..., { shell: false })` 直接运行；典型证据是 `EINVAL` 且 status/signal 均为 null，此时 Prisma 尚未执行。官方 PostgreSQL 部署脚本从 server 工作区解析 `prisma/build/index.js`，用 `process.execPath` 和参数数组启动，避免 shell 解释路径空格与元字符，并保留超时、signal、stdout/stderr 和启动错误诊断。

非发布 Windows probe 必须复用生产 `runPrisma()`，不能另写包管理器启动逻辑。Linux 定向测试通过只能证明可移植路径和迁移断言；真实 Windows runner 的 probe 与后续测试通过才是 Windows 验证证据。`migrate diff --from-empty --to-schema` 不连接数据库，无需启动 PostgreSQL。

### Windows runnerIsolation fixture（已知限制）

`server/tests/testInfrastructure/runnerIsolation.test.js` 中「runner initializes separate SQLite databases…」在 Windows GitHub Actions 上可能因 30s fixture 超时失败。这是测试基础设施自测，不是生产 Prisma/迁移/打包路径。

规则：

- 不得删除该测试或放宽断言来“变绿”；
- 不得把它塞进桌面打包验收或 `Windows Publish Path Verify` 的阻塞清单；
- 保留在常规 server 测试 CI；打包路径只验证生产 probe、`postgresMigrateDeployPath`、必要 quality/布局与平台产物。
`Windows Publish Path Verify` 只覆盖生产 Prisma probe、`postgresMigrateDeployPath` 与 desktop build。可移植 `test:release-guards`（含 Mintlify 路径断言）由 Ubuntu `release-checks` 执行，避免把可移植测试的路径分隔符差异误判为 Windows 打包阻塞。

## Related Modules

- `.github/workflows/desktop-release.yml`
- `.github/workflows/desktop-pack-verify.yml`
- `.github/workflows/desktop-beta-release.yml`
- `.github/workflows/windows-publish-path-verify.yml`
- `desktop/electron-builder.config.cjs`
- `desktop/scripts/packaging/verify-mac-signature.cjs`
- `desktop/scripts/packaging/verify-preload-sandbox.cjs`
- `desktop/scripts/verify-desktop-launch.cjs`
- `desktop/src/recoveryPreload.ts`
- `desktop/src/runtime/startupRecovery.ts`
- `scripts/desktop-release/guard.cjs`
- `scripts/desktop-release/run.cjs`
- `scripts/desktop-release/reuse-verified-checks.cjs`
- `scripts/desktop-release/rollout-control.cjs`
- `scripts/desktop-release/verify-proof.cjs`
- `scripts/desktop-release/write-build-manifest.cjs`
- `scripts/desktop-release/verify-pack-artifacts.cjs`
- `scripts/desktop-release/publish-artifacts.cjs`
