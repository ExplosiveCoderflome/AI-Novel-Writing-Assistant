# 诊断上报、隐私脱敏与本地导出契约

## 背景

线上和桌面端问题排查需要可归因的模型请求结果、耗时、错误分类、版本（`release`）与运行环境元数据；同时，产品必须守住严格隐私红线：绝不上报 API Key、认证头、Cookie、本地用户路径、小说正文、大纲、角色设定及任何提示词内容。

此外，桌面端默认关闭匿名上报，用户可能在应用就绪后动态开启或关闭，这对 Electron 主进程 SDK 初始化时机和 IPC 模式提出了明确约束。

## 决策

- **共享脱敏与分类层**：由 `@ai-novel/shared/diagnostics` 统一维护 6 类结果分类（`success`、`network_timeout`、`connection_reset`、`provider_4xx`、`provider_5xx`、`local_exception`）、公共排除集成名单 `COMMON_EXCLUDED_SENTRY_INTEGRATIONS`、事件/面包屑/Span 脱敏器与 Markdown 导出格式化器。
- **固定摘要零透传原则**：`sanitizeSentryEvent` 对 `exception.values[].value`、顶层 `message` 与 `logentry` 强制替换为基于错误类型与结果分类的固定安全摘要，绝不透传原始异常消息文本，彻底杜绝未捕获异常（如模型解析失败）带出提示词或小说正文片段。
- **全界面用途透明声明**：所有与诊断上报或 Bug 反馈相关的界面入口（`DiagnosticsSettingsCard`、`ErrorDiagnosticsGuidance` / `ErrorToastDescription`、`BugFeedbackDialog`）均须以 `zh-CN` / `en` 双语清晰告知用户：上报或提交的诊断与反馈数据仅用于错误排查，帮助开发者定位和修复问题，不作其他用途。
- **默认关闭与零副作用降级**：
  - 服务端/Demo 未配置 `SENTRY_DSN` 时保持零网络请求、零异常降级，仍支持本地脱敏诊断导出。
  - 桌面端偏好默认关闭（`preferences/diagnostics.json`）；关闭状态下不加载/不初始化 `@sentry/electron/main`，不发送任何网络请求。
- **桌面端预就绪初始化与禁用渲染进程 IPC**：
  - 在 `desktop/src/main.ts` 中于单实例锁获取后、`app.whenReady()` 之前调用 `desktopDiagnostics.initialize()`。
  - 由于渲染进程未接入 Sentry SDK 且已排除 `PreloadInjection`，主进程显式传入 `ipcMode: 0`（禁用 Protocol 与 Classic 双通道），避免 `@sentry/electron@8.6.0` 在 `app.isReady() === true` 后动态切换开关时触发 ready 校验异常或重复注册 `ipcMain.handle` 冲突。
  - 初始化失败时必须重置状态并清理/关闭可能已创建的客户端，避免泄漏与状态卡死。
- **流式请求全生命周期 Span**：`server/src/llm/compatibility/invocation.ts` 使用 `startManualLlmSpan`（底层 `Sentry.startSpanManual`）覆盖完整流消费过程，仅在流正常结束、中途异常或提前取消/中断的 `finally` 中结束 Span 并写入最终耗时与结果分类。

## 当前规则

### 厂商生效配置和调用记录（#620）

- 设置页按需读取 `GET /settings/model-compat/:provider/resolution`。仅在当前进程中按厂商默认选择解析一次，并与保存设置对照，不发送模型请求，不刷新或替换厂商缓存。其他进程和具体任务可以有独立的路由、覆盖参数和重试策略，以对应物理调用的记录为准。
- 工厂在解析完成后只投影协议、鉴权类型、主机名、推理选择、来源、缓存时间、任务路由与备用标志。失败只允许状态码或受控类别。禁止复制整个配置对象、密钥、路径、查询参数、请求内容、响应、任意异常描述或主模型报错。
- 沿用 `LlmInvocationUsageRecord.budgetTraceJson` 的可选子对象保存脱敏摘要。读取时从预算分离，旧行缺项保留未知，禁止用今天的设置补历史。备用模型与重试分开记录，响应结构校验仍以该次调用的 `structureStatus` 为准。仅复用现有计量事件，不新增计费或请求。

### HTTP 与健康检查契约

- `GET /api/health`（增强）：返回 `version`、`release`、`uptimeSeconds`、`sentryConfigured`（布尔值），绝不返回 DSN 本身。
- `GET /api/diagnostics/status`：返回运行态、版本、`sentryConfigured`、`telemetryEnabled`、`telemetryActive`、`canToggleTelemetry`、`tracesSampleRate` 与本地统计摘要。
- `PUT /api/diagnostics/telemetry`：仅桌面端运行模式可用（服务端返回 `404`），持久化并同步切换桌面服务端 Sentry 采集状态。
- `GET /api/diagnostics/export`：返回脱敏后的 `text/markdown` 诊断报告（`Cache-Control: no-store`）。
- `POST /api/diagnostics/send-once`：用户主动触发的单次脱敏诊断事件上报。即使桌面端处于默认关闭状态也可按需创建临时 `NodeClient` 发送本次事件，**绝不修改** `telemetryEnabled` 或 `preferences/diagnostics.json`。受 `16 KB` 请求体限制与每分钟 5 次滑动窗口限流保护（超限返回 `429` 与 `Retry-After`）；限流键按 `TRUST_PROXY` 策略（默认 `loopback`，Demo 沙盒默认 `false`）安全解析客户端 IP，支持 `X-Forwarded-For` 与无 `X-Forwarded-For` 时的受信任代理 `X-Real-IP` 回退，并对 `::ffff:` IPv4 映射地址归一化、对 IPv6 按 `/64` 归组。未配置 DSN 时优雅返回 `200 { sent: false, reason: "sentry_not_configured" }`；常驻与临时客户端均按 `event_id` 统一校验真实传输结果，仅 HTTP 2xx 返回 `sent: true`，4xx/5xx、网络异常或 SDK 退避丢弃（无状态码）均如实返回 `sent: false, reason: "send_failed"`。
- `POST /api/diagnostics/feedback`：应用内「直接反馈 Bug」表单，直连 Sentry User Feedback（`Sentry.captureFeedback`）。由于 `@sentry/node` 的 `captureFeedback` 绕过 `beforeSend`，所有客户端（含常驻与临时）均挂载 `eventProcessor` 对 `type: "feedback"` 事件执行 `sanitizeSentryEvent`（脱敏 API Key、Bearer、DSN、本地文件路径以及 JSON 单/双引号或转义键名中的常见密钥字段，剥离 `user`/`server_name`/`request`/`breadcrumbs`，同时保留 `max_tokens`/`total_tokens` 等非密钥统计字段）。支持可选附带近期脱敏诊断元数据摘要（`formatDiagnosticsCompactSummary`），受 `16 KB` 请求体限制、描述 `5..2000` 字符校验与每分钟 3 次限流保护（限流键规则同 `/send-once`）；发送结果按 `event_id` 统一校验传输状态（仅 HTTP 2xx 返回 `sent: true`）；未配置 DSN 时优雅返回 `200 { sent: false, reason: "sentry_not_configured" }`。
- `POST /api/diagnostics/sentry-test`：仅在配置 `SENTRY_TEST_EVENT_TOKEN` 且请求头（`X-Diagnostics-Token` 或 `Authorization: Bearer`）通过常量时间校验时启用；未配置令牌返回 `403`，口令错误返回 `401`，未配置 DSN 或未启用返回 `503`。
- Demo 沙盒与网关：`server/src/platform/deployment/demo/http.ts` 放行 `POST /diagnostics/send-once` 与 `POST /diagnostics/feedback`（含只读 Demo 态），其余未授权请求仍由网关拦截。
- Demo 网关 `POST /api/demo/admin/sentry-test`：仅限 Demo 管理员令牌校验后触发验证事件；未配置 `SENTRY_DSN` 返回 `503`（`DEMO_SENTRY_NOT_CONFIGURED`）。

### 外部 GitHub Issue 与桌面安全外链

- `@ai-novel/shared/diagnostics` 提供 `buildGithubBugIssueUrl()`：预填 `template=bug_report.yml`、`labels=bug`、脱敏短标题、`version`、`platform` 与简短粘贴提示，**严格限制总 URL 长度不超过 1800 字符**，完整诊断报告统一通过剪贴板粘贴，避免 URL 截断。
- 桌面端通过 `desktop:open-external-url` IPC（`desktop/src/main.ts` / `preload.ts`）仅允许打开长度 `<= 2048` 且协议严格为 `https:` 的链接，其余协议或含控制字符的 URL 直接拒绝。

### 环境变量与桌面构建期注入

严禁在代码、测试、示例或文档中提交真实 Sentry DSN（测试与文档仅可使用占位示例，如 `https://examplePublicKey@o0.ingest.sentry.io/0`）。

| 变量名 | 适用端 | 说明 |
| --- | --- | --- |
| `SENTRY_DSN` | Server / Demo | 可选；留空完全禁用上报 |
| `SENTRY_ENVIRONMENT` | Server / Demo / Desktop | 环境标识（默认按运行模式/更新通道推断） |
| `SENTRY_RELEASE` | Server / Demo / Desktop | 版本标识（默认 `anwa-<runtime>@<version>`） |
| `SENTRY_TRACES_SAMPLE_RATE` | Server / Demo | 链路采样率，范围 `0..1`，默认 `0.05` |
| `SENTRY_TEST_EVENT_TOKEN` | Server | 保护 `POST /api/diagnostics/sentry-test` 的可选口令；留空禁用 |
| `TRUST_PROXY` | Server | Express `trust proxy` 设置（默认 `loopback`，Demo 沙盒默认 `false`）；支持跳数（如 `1`）、子网/代理 IP（如 `loopback,uniquelocal`）或 `false` 禁用，用于诊断与反馈接口的客户端限流 IP 解析 |
| `AI_NOVEL_DESKTOP_SENTRY_DSN`（或 `SENTRY_DESKTOP_DSN`） | Desktop 构建期/运行期 | 由发布工作流通过 Secret 注入并在 `desktop/scripts/stage-desktop.cjs` 写入 `resources/diagnostics-config.json`（仅配置可用性，默认仍需用户显式开启） |

### 三端集成排除对齐

三端统一排除 `COMMON_EXCLUDED_SENTRY_INTEGRATIONS`（含 `Console`、`ContextLines`、`LocalVariablesAsync`、`LocalVariables`、`RequestData`、`Http`、`NodeFetch`、`ChildProcess`、`WorkerThreads`、`Modules`、`ProcessSession`、`ConversationId`）：

- Server / Demo 额外排除 Web 框架与协议自动插桩集成（`Express`、`Fastify`、`Hapi`、`Hono`、`Koa`、`Nitro`、`McpServer`、`ORPC`、`AwsLambdaWeb`）。
- Desktop 额外排除渲染/采集类集成（`PreloadInjection`、`Screenshots`、`RendererProfiling`、`RendererEventLoopBlock`、`ElectronBreadcrumbs`、`ElectronNet`、`NetBreadcrumbs`、`AdditionalContext`、`MainProcessSession`、`BrowserWindowSession`、`SentryMinidump`）。
- `OnUncaughtException` / `OnUnhandledRejection` 捕获的事件同样经由 `beforeSend` -> `sanitizeSentryEvent` 收口为固定摘要。

## 示例

- 推荐：使用 `serverDiagnosticsRuntime.startManualLlmSpan()` 并在流消费 `finally` 中结束 Span；在 `desktop/src/main.ts` 的 `app.whenReady()` 前调用 `desktopDiagnostics.initialize()`。
- 禁止：把 `traceLlmOperation` 直接包在 `stream(...args)` 返回异步迭代器的时刻；在 `beforeSend` 中仅用正则清洗后透传原始 `exception.values[].value`；在 `desktop` 的 `bootstrapDesktopApp()`（ready 后）使用默认 `IPCMode.Both` 初始化 Sentry。

## 失败模式

- **症状**：桌面端开启诊断后从未上报事件或后台静默失败。
  - **排查**：确认初始化是否在 `app.whenReady()` 之前执行、`ipcMode` 是否为 `0`、`resources/diagnostics-config.json` 是否存在且非空、用户偏好是否为 `enabled: true`；确认初始化失败时是否清理了残留客户端。
- **症状**：Sentry Tracing 中流式调用耗时异常偏短（只有几毫秒）且无法反映流中断。
  - **排查**：确认是否误用同步包裹函数在拿到迭代器时提前结束 Span；应使用 `startManualLlmSpan` 覆盖完整 `for await` 消费及 `finally`。
- **症状**：异常事件中出现业务正文、提示词或本地路径。
  - **排查**：检查事件是否经过 `sanitizeSentryEvent` 与固定摘要收口，确认 `COMMON_EXCLUDED_SENTRY_INTEGRATIONS` 是否已应用到对应运行端。

## 相关模块

- `shared/diagnostics/`
- `server/src/config/diagnostics.ts`
- `server/src/platform/diagnostics/`
- `server/src/routes/diagnostics.ts`
- `server/src/routes/health.ts`
- `server/src/llm/compatibility/invocation.ts`
- `desktop/src/main.ts`
- `desktop/src/runtime/diagnostics.ts`
- `desktop/scripts/stage-desktop.cjs`
- `demo/src/control/diagnostics.cjs`
- `client/src/components/layout/DiagnosticsSettingsCard.tsx`
