# LLM 实况执行边界

本模块提供 LLM 生成过程的临时可视化事件，不负责业务结果、任务状态或数据库写入。

- `LlmLiveBroker` 维护短期会话、最新预览和订阅；完成或失败会话保留 10 分钟，便于页面重连。
- `llmLiveSession` 将 Prompt 调用元数据映射为可订阅的任务、小说、章节上下文。
- `http/llmLiveRoutes` 仅以 SSE 输出全局或按任务筛选的快照和增量事件；断开浏览器连接只会取消订阅，不能取消服务端生成。
- 结构化调用在创建实况会话时附带实际发送的消息正文，前端可展开查看；该内容只存在于实况内存快照，不写入持久化日志，也不包含 API Key 或连接配置。

调用方必须由服务端消费模型流并继续执行原有的解析、校验、修复和保存逻辑。实况内容是未校验预览，不能被当作正式小说内容或任务完成依据。

## 系统提示与界面语言

共享合同的 `LLM_LIVE_SYSTEM_MESSAGES` 只提供固定系统阶段的展示描述符，不包含翻译器或可变语言。生产者调用 `session.phase(phase, message, uiMessage)` 时保留原始中文 `message`，并显式提供已知系统提示的 `UiMessage`。快照使用 `phaseUiMessage`，事件使用可选 `uiMessage`；旧消费者仍可读取原字段。

连接、首次内容/推理、完成与无详细错误时的默认失败具有确定含义，broker 为它们附带描述符。自定义阶段或原始诊断未提供描述符时，必须清除上一条描述符，不能根据中文匹配或仅凭阶段推断完整提示。`fail` 接受可选的显式描述符，未知 `Error.message` 保留原文。

输出/推理增量、实际 Prompt、会话身份、序号、过滤、用量汇总、保留时间和终态判断不受此元数据影响。服务端不接收界面语言，不因前端切换语言重新调用模型。客户端缓存保留原文与描述符，到展示时再解析当前语言。

## 工厂层自动观测与体积上限（默认关闭/增量兼容）

- 通过 `AI_NOVEL_LLM_LIVE_FACTORY_OBSERVE=true`（默认关闭）可将实际目标绑定（`target_bound`）与物理尝试记录（`attempt_recorded` / `attempts[]`）下沉到 `createLLMFromResolvedOptions` 与 `compatibility/invocation.ts`，使主调用、JSON 修复、传输重试、模型回退和语义重试归并到同一逻辑会话；聚合 `tokenUsage` 仍以 `summarizeUsage` 按 `invocationId` 去重汇总。开关关闭时沿用既有手动 `observe` 路径。
- `reasoning`（默认 64,000 字符保留尾部）、`promptText`（默认 64,000 字符保留头部）与 `attempts[]`（默认 50 条保留尾部）均受可配置上限控制，分别标记 `reasoningTruncated`、`promptTextTruncated`（含 `promptTextTotalChars`）与 `attemptsTruncated`（含 `totalAttempts`）；`totalReasoningChars` 始终保持真实累计字符数。
- 传输重试等待期使用活动阶段 `waiting_retry`，禁止把纯等待占位卡以 `completed` 收尾；关闭工厂观测时等待卡会由下一次重试尝试直接复用。
