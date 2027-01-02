# 章节 Runtime 边界

## 背景

章节正文生成链路同时承担流式生成、空稿重试、正文接收门禁、时间线检测、终稿定稿、资产同步和 pipeline 批量适配。`ChapterRuntimeCoordinator` 作为单文件承载这些职责时，任一入口都容易绕开统一链路，导致手动生成、自动导演和 pipeline 的行为分叉。

Phase 5 后，`ChapterRuntimeCoordinator` 只保留稳定门面和 3 个公开入口，具体执行由 runtime 内部子模块承接。外部调用方不应感知这些内部拆分。

## 当前规则

- 外部入口只能依赖 `ChapterRuntimeCoordinator` 的 `createChapterStream`、`createRepairStream`、`runPipelineChapter`。
- `ChapterStreamGenerationOrchestrator` 拥有手动生成流、空稿重试、SSE 状态和运行前事实门禁；同一章节并发请求归属统一交由 `runtime/lifecycle/ChapterGenerationAttemptGuard` 管理。请求在进入时即分配单调递增序号并先读取章节正文与 `humanEditedAt` / `authorProvenance` 基线（不依赖异步准备完成顺序，且普通元数据更新不触发误报），准备与组装完成后及最终写库前分别校验基线，防止作者在准备或组装期间保存的正文被覆盖；只有激活成功才取得执行权，更新请求激活后旧请求永久失效并立即触发 `supersededSignal` 中断旧请求上游生成流（仍在连接的旧客户端保持收到 `CHAPTER_STREAM_SUPERSEDED` 提示，即使新请求已完成并释放执行权，慢准备的旧请求也不得再激活）；新请求准备失败或取消不干扰活跃旧任务，清理严格按归属释放并在该章无挂起/写队列时自动回收记录。
- `ChapterGenerationAttemptGuard` 负责单进程内的请求定序与按章串行写互斥（确保旧请求已在途的状态/正文写入先落盘，新请求再写入）；跨进程竞争、作者并发手动编辑/锁定与 SQLite `SQLITE_BUSY` 重试竞争由 `ChapterLifecycleService` 的数据库条件更新（`updatedAt`、正文哈希、`humanEditedAt`、`authorProvenance=human_locked`、`chapterStatus`）和每次重试内的归属复查兜底。取消或异常恢复在事务内重读当前正文，若作者已保存可用正文则恢复为 `pending_review`（不退回 `pending_generation`）；终态提交后断连不再回滚章节状态。
- 同章交接从新请求激活起负责异常恢复，首次状态写入失败也须在释放前核对归属。只恢复仍为 `generating` 的章节，按事务内的实际正文决定待审核或待生成。准备期间仅接受本进程已确认的较早生成稿，人工编辑时间变化、锁定或来源不明的正文变化仍拒绝覆盖。
- 章节正文起草、扩写、修复与回退重试必须落入同一调用证据链：生成入口建立 `chainId`，流返回后的 `onDone` 重新进入该链；每次 prompt 执行用独立传输捕获槽记录 `invocationId`。流对象返回后，消费流（含首块前的路由懒回退）和回执写入都必须恢复该链与捕获槽，成功回执指向实际产出正文的传输，不能把已失败的主调用标成完成，也不能串用上一次调用身份。
- 章节验收、修后复验和局部补丁的输出估算用 `automaticMaxTokens`，由模型工厂优先采用路由上限，未配置时按自动预算预留推理空间。验收缓存身份与生产预检须使用相同参数；显式 `maxTokens` 会覆盖路由，不用于传递估算值。
- `ChapterQualityGateService` 拥有 acceptance 与 timeline 双门禁、cache key 和门禁 trace，且验收缓存只复用评估结论。每次需要持久化（`persistAssessment !== false`）时，不再重复调用验收模型，直接通过 `persistAcceptanceResult` 在同一事务核对当前正文，并由 `persistAcceptanceReports` 幂等复用或重建匹配的持久化报告与问题（同一正文版本与验收结果完全一致且问题仍为 `open` 时复用，避免重复提交使已返回的问题 ID 失效），随后按有效问题 ID 同步开放冲突；手动修文和导演候选稿也必须满足这条规则，过期评估不得删除新版报告。
- `ChapterAcceptanceAssessmentService.normalizeAssessment` 对章节字数执行四步结构化双向归一化（客观字数状态计算 → 结构化字数问题/指令/标签清理 → 区间归一化 → 修复决策一致性校准）且保持幂等：正文落在软区间内时仅通过结构化 `code`/`issueCode` 剔除矛盾字数项并归位 `repairability`/`status`/`continuePolicy`，绝不因字数问题是唯一阻断问题就清空独立剧情指令或无 `issueCode` 历史指令，绝不覆盖 `plan_misalignment` 或独立人工审核决策；超出 `hardMaxWordCount` 时为唯一硬上限压缩指令保留独立槽位（不挤掉最多 4 条剧情指令）；超出 `softMaxWordCount` 或轻微低于 `softMinWordCount` 时降为低风险提醒；严重低于 `softMinWordCount` 时触发扩写修复。同时在运行包中落地填充 `lengthControl` 实际统计。
- 验收发现 `critical` 跨章连续性冲突时，V2 投影为 `local_window`（不触发全书阻断 `global_book`），且 `decideNext` 仍允许先执行本章自动修复；修复未能消除时保留质量债与局部重规划信号，避免旧计划继续污染后续未写章节。
- `ChapterContentFinalizationService` 拥有终稿定稿、runtime package 组装、章节状态推进、timeline finalization 和延迟资产同步。验收报告事务创建后直接返回本次创建的报告及问题 ID（不再依赖事务外额外 `findMany`）；非候选直提路径在落库验收后只组装一次 `runtimePackage`；候选稿评估（`deferTerminalCommit: true`）仍不得提前写库，在 `commitFinalizedChapterContent` 校验归属与正文哈希并落库后刷新有效 `OpenConflict` 与真实数据库 ID（程序生成的 `prose-quality:` 诊断项作为非持久化报告独立保留），同时保留原评估已写入的自动修文决策（`styleReview.autoRewritten`、`originalContent`、`rewriteGuard` 与 `draft.generationState`）。
- `PayoffLedgerSyncService` 显式区分 `known`（已写正文章进度）、`zero`（确认全书无有效正文）与 `unknown`（进度查询异常）三种状态：严禁把查询失败降级为第 0 章，查询失败时保留上次可信状态并记录 stale 信号；确认零正文时在单事务内重读最新行并做条件更新（`currentStatus` + `updatedAt`），不依赖模型完成确定性对账、纠偏历史误标 `overdue` 项并仅关闭对应的错误 `payoff_overdue` 开放冲突，保留并发写入的其他来源/类型冲突以及 `paid_off`/`failed` 终态；后续恢复写作跨过目标窗口转入 `overdue` 时同步刷新符合实际进度的状态原因。
- `ChapterContentFinalizationService` 必须先完成当前正文版本的 timeline finalization，再推进章节状态或发出 `chapter:finalized`。正文通过接收闸门时提交 `stable`；正文可用但仍有局部质量债时提交 `degraded`，后续修复稿以新的 content hash 再升级为 `stable`。
- Timeline 抽取不参与正文接收裁决。`acceptance` 先给出正文质量结论，timeline finalization 再对最终正文做幂等提交；抽取或稳定提交失败时由 Timeline 服务内部降级，只有检查点本身无法落盘这类数据完整性问题才阻止章节状态继续推进。
- `runtime/lifecycle/ChapterLifecycleService` 是章节生产链中 `content`、`generationState` 和 `chapterStatus` 的唯一持久化写入口。生成、审校、修复和资产服务只决定业务状态并委托它落库，不得各自直接更新 Chapter 生命周期字段。
- `ChapterPipelineRuntimeAdapter` 只负责把 pipeline hooks 适配到统一章节 runtime，不复制 writer、门禁或定稿逻辑。
- `chapterRuntimePackageBuilders.ts` 只放无 IO 构建函数，不允许引入 Prisma、route、director 或服务单例。
- `runtime/repair/ChapterRepairEligibility` 只后处理已有 AI 结构化判断，决定自动补丁是否适用；pipeline 在领取次数前调用它。它不得调用模型、猜测问题文本、改变用户策略或决定全局停机。账本提醒与正文审计的证据边界见 [章节生产主链](../workflows/chapter-production-chain.md)。
- `shared/types/chapterRuntime.ts` 是共享运行时合同的稳定门面；样式、动态角色、Payoff 和质量结果 Schema 分别归属 `shared/types/chapterRuntime/` 下的领域文件，外部仍从原门面路径导入。
- 共享 Schema 子模块只允许包含 Zod 合同和推导类型。跨域 `chapterRuntimePackageSchema` 继续留在门面中负责装配，避免子模块反向依赖门面形成初始化循环。
- `ChapterRepairStreamRuntime` 仍是修复流实现边界，暂不在 Phase 5 拆分；门面只继续委托它。

## 人工保存与派生摘要的并发边界

保存正文和采纳试演时，同一事务还会把受影响的二稿建议标为待复核。若仅这一步的条件写入未命中，`markSecondDraftChapterProposalsModifiedUnverifiedInTx` 在原事务内最多再读写两次。每次都核对作品、快照、会话和计划身份，按最新建议状态重新计算，保留其他窗口已处理的选择。若已无待更新项，直接结束标记。会话消失、计划换代或持续冲突时仍返回 409，整笔回滚。此重试不重放正文写入、试演消费或撤回凭据，也不放宽原稿版本、人工锁、显式二稿采纳和撤回校验。只有关联标记连续冲突才返回 `SECOND_DRAFT_LINKED_UPDATE_CONFLICT`。试演界面据此保留选段，作者再次确认时仍用原来的正文版本和位置发起请求。其余失败需重新核对选段。

后台摘要写回只更新同一本书、同一章、同一正文和读取时版本仍匹配的记录，保留原 `updatedAt`。条件写入未命中时拒绝旧摘要，不能把并发保存后的时间戳改回去。锁定与解锁携带上次保存的正文基线，旧客户端仍按版本时间检查。导演工作台从单章查询读取正文，发生保存冲突时应刷新单章与编辑资料，保留本地草稿，由作者选择是否加载新版本。

手动保存触发的 `chapter.manualSync` 同步链支持崩溃与进程重启恢复：
- `startServer()` 在启动背景 Worker 前调用 `recoverInterruptedChapterArtifactSyncsOnStartup()`：将启动前遗留的 `running` 副作用任务重新入队（不等待租约自然到期），释放遗留的 `manual_chapter_sync_lease:v1` 租约，按当前正文哈希与对应副作用任务状态把孤儿 `running`/`pending` 标记收敛为 `pending`、`succeeded`（已有有效边界）、`failed`（缺边界且无存活任务，可重试）或 `superseded`（正文已更新），并将遗留的 `running` 子检查点（`artifact_delta_recoverable:v1`、`artifact_delta_extraction:v1`、`artifact_delta_apply:v1:*`、`payoff_ledger_full_reconcile`）重置为 `failed`（`attemptCount: 0`，不消耗重试额度）。
- `NovelSideEffectWorker` 在启动恢复完成后再执行首轮 `tick()`，并周期性回收已过期的 `running` 任务租约；`manual_chapter_sync_lease:v1` 与 `manual_chapter_sync:v1` 标记均采用 30 秒心跳 + 2 分钟过期窗口（`ensureCurrent()` 仍保留 15 分钟轮询等待上限），接管时同步重置同修订遗留的 `running` 子检查点。
- `readManualChapterSyncState` 与 `chapterChangeReport` 同步感知副作用任务租约过期与任务缺失/已结束但标记未结算的孤儿状态，确保界面诚实显示失败并允许 `retryChapterSyncSteps` 重新登记任务。
- 租约与检查点领取先探测或条件更新再回退 `create()`，避免常态重试刷出 `P2002` 唯一键日志噪声。

## 修复的无改动结果

“计划合法”与“正文发生变化”是两个独立结论。补丁服务先校验并规范化计划；只有 `strategy=patch_first`、`requiresFullRewrite=false`、`patches` 为空且没有非空 `escalationReason`，才能返回 `noChange` 和模型的 summary。非空补丁的未命中、歧义、重叠、无效替换，以及要求整章重写或保护检查拦截，仍属于失败；不得通过放宽 `success=false && failures=[]` 掩盖真实错误。

`prepareChapterRepairExecution` 将无改动透传为 `no_change`；手动修复流逐字保留原稿，不调用 `saveWorkingContent` 改写正文，也不重新触发 `syncChapterArtifacts`。`no_change` 分支与产生新稿的 `patched`/`heavy_repair` 分支均以 `deferTerminalCommit: true` 并携带正文哈希写入围栏（`assertExecutionOwnership`）调用 `contentFinalizationService.finalizeChapterContent` 完成复审，先通过 `evaluateRepairRecheck` 校验评分与可用性，再通过 `commitFinalizedChapterContent` 统一提交（事务校验正文哈希后落库验收报告、按 `needsRepair = !canApproveChapter` 执行 `degraded`/`stable` 时间线定稿、通过带哈希与 `updatedAt` 围栏的 `applyQualityAssessmentState` / `markGenerationState` 原子写入 `riskFlags.qualityLoop`、`repairHistory` 与生命周期状态；仅当 `canApproveChapter === true` 时才写入已接受事实、发出 `chapter:finalized` 并关闭传入的 `auditIssueIds`）。复审中出现 `style_review_unavailable` 时，`buildProseQualitySignal` 统一将其映射为 `prose_quality: risk` 并记录 `issueCodes: ["style_review_unavailable"]`，避免在剧情分较高时误写成 `valid/continue`；复审未通过、验收不可用、写法检查不可用或触发全局阻断重规划时传 `terminalAction: null` 与 `allowChapterCompletion: false`，即使其他信号评估为 `recommendedAction: "continue"` 也原子保持 `chapterStatus: "needs_repair"` 与 `generationState: "reviewed"`，不得误置为 `approved`/`completed`，也不关闭 open `AuditIssue`；复审抛出异常、缺少有效评分或复审期间正文被并发修改时，不提交终态副作用、不写入伪造评估、不推进状态，也不会覆盖作者新保存的正文。修复稿经 `saveWorkingContent` 置为 `generating` 后，若后续复审、资产同步或终态提交（含 `recordAssessment`）因异常或版本冲突中止，必须按条件围栏回收瞬态 `generating` 状态——当前正文仍为本次修复稿时回落到 `needs_repair`，正文已被作者并发更新且仍停留在瞬态 `generating` 时仅释放为 `pending_review`（空正文为 `pending_generation`），绝不覆盖作者新正文或已更新的非 `generating` 状态。自动流水线与生产内核沿用原稿相等的 unchanged 规则，不增加候选复审。

手动修复读取问题时，仅非空的显式 `reviewIssues` 优先；空数组不能屏蔽 `auditIssueIds`。没有可用条目时沿用只读审校发现问题，不能用空数组让真实问题消失。真实补丁失败保持 `ChapterPatchRepairFailedError` 身份，以 422、稳定错误码和可本地化说明返回；不改变全局自动导演的问题策略。非空升级原因即使与重写开关矛盾，也应保留为失败说明，不能投影成“无需修改”；空白原因在规范化后视为空。格式解析或校验错误只给用户简明的原稿保留与重试提示，完整错误及章节、阶段信息保留在日志中；已有模型配置和连接错误指引继续保留。

## 长篇生产内核的迁移边界

`server/src/modules/production/` 先提供独立的长篇领域决策，不接管当前入口。外部只能通过模块门面消费；导演归属、预算、模型调用和数据库均由后续应用层端口注入。V1 继续使用原章节运行时，短篇保留自己的生产逻辑；共用质量和编辑保护约定通过独立 common 门面逐步收敛。

纯决策必须与进度持久化分开：原稿直提先生成显式选稿动作，修复候选先复验和选择；两条路径都保存选稿哈希与原因，之后才能提交。修复额度不能跳过已有候选稿的安全核对。重复阶段结果和选稿动作保持幂等，冲突结果拒绝，人工编辑后不允许旧结果覆盖。

人工保护正文的停机合同：自动生产（purpose 为 automatic）在 prepare / commit 等阶段遇到人工编辑或已锁定的正文时抛 `ProtectedProductionContentError`；`runUnit` 清除活动阶段后原样上抛，不转成普通 outcome，由导演内核批次步（`productionKernel/batch/step.ts`）捕获并转成 `pause_for_manual` 停机信号。改这条链路时不得把该错误降级为静默保留或普通失败，否则自动生产可能覆盖人工定稿，或让停机原因失去可见入口。

领域回放只消费已给定的结构化结果，不调用模型、不读数据库。它证明规则可重复执行，不能证明跨进程互斥、真实调用不重复或数据库提交成功；这些需要应用层以持久预约、输入指纹和真实版本围栏验证。新旧流水线同样本的决策差异仍须在入口切换前单独确认。

## 失败模式

- route、director 或旧 service 直接 import `ChapterQualityGateService` / `ChapterContentFinalizationService`，说明外部开始深链到 runtime 内部。
- runtime package builder 引入数据库或服务单例，说明纯函数构建层重新混入 IO。
- pipeline adapter 复制生成或定稿逻辑，说明批量执行路径重新分叉。
- 章节状态已进入 `pending_review`、`needs_repair` 或完成事件已发出，但当前 content hash 没有 `timeline_finalization/stable|degraded` 成功检查点，说明终态边界被绕过。
- Runtime 内除 `ChapterLifecycleService` 外再次出现 `prisma.chapter.update` 生命周期写入，说明状态所有权重新分叉。
- coordinator 重新增长到 700 行以上，说明门面再次吸收了内部职责。
- 服务端或客户端开始深层导入 `shared/types/chapterRuntime/*`，说明兼容门面被绕开，未来 Schema 重组会扩散到业务模块。

## 相关模块

- `server/src/services/novel/runtime/ChapterRuntimeCoordinator.ts`
- `server/src/services/novel/runtime/ChapterStreamGenerationOrchestrator.ts`
- `server/src/services/novel/runtime/ChapterQualityGateService.ts`
- `server/src/services/novel/runtime/ChapterContentFinalizationService.ts`
- `server/src/services/novel/runtime/ChapterPipelineRuntimeAdapter.ts`
- `server/src/services/novel/runtime/lifecycle/ChapterLifecycleService.ts`
- `server/src/services/novel/runtime/lifecycle/README.md`
- `server/src/services/novel/runtime/chapterRuntimePackageBuilders.ts`
- `shared/types/chapterRuntime.ts`
- `shared/types/chapterRuntime/README.md`

## 自动续写的拼接边界

续写上下文的初稿片段使用 `summaryStrategy: "tail"`，预算不足时从开头裁剪，保留真实结尾。共用写作链在拼接前只处理可验证的原文重叠，先去重再核算新增字数。完全重复或超出额度时保留初稿。换词复述、同一决定二次收尾和有意呼应由结构化章节验收区分，局部重复沿用原有修文与质量债流程。
