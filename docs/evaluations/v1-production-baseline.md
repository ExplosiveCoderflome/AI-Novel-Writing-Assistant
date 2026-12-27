# v1.0 生产链路、数据归属与运行基线盘点报告（F0.1–F0.2）

> 盘点日期：2026-12-25 · 基线提交：`29e155a558e5e0d8ec3ae9a7c195512953173107`（`origin/beta`，桌面版本 v0.9.10）· 盘点工作区：`test/v1-production-baseline`（只读盘点，未改生产逻辑、未操作用户库、未调用真实付费模型）。
> 对应计划：[Biz Novel Studio v1.0 开发计划](../plans/v1.0-development-plan.md#start) · 常驻边界已同步回写：[模块边界与文档治理](../wiki/architecture/module-boundaries.md)

---

## 1. 基线环境与自动化验证结果

在独立工作区（`HEAD = 29e155a558e5e0d8ec3ae9a7c195512953173107`，未设置 `ANW_TEST_SKIP_SQLITE_PRELOAD=1`）执行 [v1.0 开发计划第 2.4 节](../plans/v1.0-development-plan.md#start) 的完整构建与 13 项回归测试：

| 检查项 | 命令/测试集 | 结果 |
| --- | --- | --- |
| 共享模块构建 | `pnpm --dir shared build` | 通过（exit 0） |
| Prisma 客户端生成 | `pnpm --dir server prisma:generate`（加载 `src/prisma/schema.sqlite.prisma`） | 通过（exit 0） |
| 服务端构建 | `pnpm --dir server build` | 通过（exit 0） |
| 资料装配与生产阶段 | `generationContextAssembler.test.js`、`promptContextBrokerRuntime.test.js`、`novelProduction/productionStageExecution.test.js` | **10 / 10 通过**（0 失败，3.33s） |
| 调用、结构化与用量 | `llmDebugUsage.test.js`、`llmInvocationUsageRepository.test.js`、`llmInvocationUsageAttribution.test.js`、`structuredInvoke.test.js` | **35 / 35 通过**（0 失败，4.73s） |
| 验收缓存与运行时 | `novelProduction/acceptanceCache.test.js`、`chapterAcceptanceAssessmentService.test.js`、`chapterRuntimeCoordinator.test.js` | **48 / 48 通过**（0 失败，3.11s） |
| 保存、恢复与实况元数据 | `directorNext/v2Stage2ChapterSyncAndEvidenceSqlite.test.js`、`directorGenerationRuntime.test.js`、`production/application/livePromptRunnerMetadata.test.js` | **27 / 27 通过**（0 失败，9.89s） |

合计：**120 / 120 用例通过，0 失败，0 跳过**（向量检索在无 Embedding Key 的隔离环境下按预期降级到关键词检索）。

---

## 2. F0.1 · 子系统维护等级与最终决定权

| 子系统 / 目录 | 维护等级 | 最终决定权与边界说明 |
| --- | --- | --- |
| `server/src/app/director/`（除 `productionKernel/`）与 `server/src/modules/director/` | **主动维护** | V2 导演编排、工作台聚合、全书改书助手、对话开书向导与只读投影权威 |
| `server/src/services/novel/production/` + `server/src/services/novel/runtime/` | **主动维护** | 长篇正文生成、自动续写、质量验收、局部修复、定稿与唯一生命周期落库权威 |
| `server/src/prompting/` + `server/src/llm/` + `server/src/platform/llm/` | **主动维护** | Prompt Registry、Context Broker、模型路由、结构化执行、实况与用量基础设施 |
| `server/src/modules/timeline/`、`server/src/services/payoff/`、`server/src/services/novel/fact/` | **主动维护** | 时间线锚点与钩子、伏笔账本、剧情事实读取与同步权威 |
| `server/src/modules/novel/short-story/` + `creation-studio/` | **主动维护** | 短篇独立生产与修订链（复用 `modules/production/common`，不进长篇章节 runtime） |
| `server/src/services/novel/director/` + `workflow/` | **兼容维护** | V1 自动导演与历史任务恢复；按版本和代次隔离，不承载 V2 新功能 |
| `server/src/services/novel/NovelCoreService.ts` / `NovelReviewService.ts` | **兼容维护** | 旧服务兼容门面；新调用方须走 `NovelApplicationServices` 与 `novelProductionOrchestrator` |
| `server/src/modules/production/` + `server/src/app/director/productionKernel/` | **冻结维护** | 2026-12-11 起冻结，`PRODUCTION_KERNEL_V2_CHAPTERS` 默认 `false`；仅保留历史批次恢复兼容，逐步吸收纯函数小工具 |
| 漫画/短剧模块（`Drama*` / `Comic*`） | **兼容维护（暂缓增量）** | 保持既有功能可用，在小说正文质量主线验证前不扩大新增投入 |
| 独立 Agent 仓库 `ani-book-agent`（由创作中枢引导） | **实验性能力** | 外部独立运行时，不共享主项目数据库与生产权威 |

---

## 3. F0.1 · 八条生产路径源码级对照

以下逐条核实 `29e155a5` 实际执行符号，区分经过层与绕过层：

| 入口 | 维护等级 | 入口与编排符号 | 上下文与实际发送 | 验收、最终提交与后续同步 | 恢复与隔离 | 绕过/例外证据与对应测试 |
| --- | --- | --- | --- | --- | --- | --- |
| **1. 自动导演 V1** | 兼容维护 | `NovelDirectorAutoExecutionRuntime` (`services/novel/director/automation/novelDirectorAutoExecutionRuntime.ts:187`) → `novelService.startPipelineJob` → `NovelApplicationServices` → `novelProductionOrchestrator.runStage("chapter_execution", { mode: "pipeline_job" })` → `ChapterExecutionStageRunner` | 经 `NovelPipelineExecutor.ts:689` → `ChapterRuntimeCoordinator.runPipelineChapter` → `ChapterPipelineRuntimeAdapter` → `ChapterStreamGenerationOrchestrator` → `GenerationContextAssembler` → `ChapterWritingGraph` (`novel.chapter.writer`) | `ChapterContentFinalizationService.finalizeChapterContent` → `ChapterQualityGateService` → `ChapterAcceptanceAssessmentService` → `ChapterLifecycleService` 落库 → `ChapterTimelineFinalizationService` → `ChapterArtifactSyncService` | V1 任务由 `NovelWorkflowTask` + `GenerationJob` 按导演版本/代次恢复 | 走统一章节生产链；但用量仍双写旧表 `DirectorLlmUsageRecord`（`llm/usageTracking.ts:132`）。测试：`directorGenerationRuntime.test.js`、`directorVersionIsolationSqlite.test.js` |
| **2. 自动导演 V2（默认路径）** | 主动维护 | `app/director/productionComposition.ts:171` `chapter_batch` → `createKernelProductionStep` → 因 `PRODUCTION_KERNEL_V2_CHAPTERS` 默认 `false`，分派至 `legacy: createChapterBatchStepHandler` → `pipelineService.startPipelineJob` → `ChapterExecutionStageRunner` | 同路径 1（经 `NovelPipelineExecutor` → `ChapterRuntimeCoordinator.runPipelineChapter` → `ChapterWritingGraph`），由 `directorNext` 注入 `runId`、`chapterTokenLimit` 与 `issuePolicySnapshot` | 同路径 1；额外由 `withNonBlockingBatchStageSummary` 产生阶段复盘，落库 `DirectorNextArtifact` 与 `DirectorNextQualityDebt` | `DirectorNextRun` + `DirectorNextEvent`（`chapter_batch_job` 绑定 `jobId`）+ `directorEpoch` 围栏 | `productionComposition.ts:178` 校验授权范围内是否已有未完成正文，构成 [#647](https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/issues/647) 整章重写拦截点之一。测试：`directorNext/v2Stage2ChapterSyncAndEvidenceSqlite.test.js` |
| **3. 手动单章生成** | 主动维护 | `modules/novel/production/http/novelChapterGeneration.ts` (`POST /:id/chapters/:chapterId/generate` 与 `/runtime/run`) → `stepModuleRunner.runStep(chapter_execution)` → `DirectorCoreStepModuleRuntime.ts:354` → `NovelApplicationServices.createChapterStream` → `novelProductionOrchestrator.runStage` → `ChapterExecutionStageRunner` | `ChapterRuntimeCoordinator.createChapterStream` → `ChapterStreamGenerationOrchestrator`（`ChapterGenerationAttemptGuard` 定序与 `supersededSignal`）→ `GenerationContextAssembler` → `ChapterWritingGraph.createChapterStream`（`stage: "writer_draft"`） | `ChapterContentFinalizationService` → `ChapterAcceptanceAssessmentService` → `ChapterLifecycleService` → `ChapterTimelineFinalizationService` → 延迟资产同步 | 事务内核对 `contentHash` / `humanEditedAt` / `authorProvenance`；断连不回滚终态 | 完整经过统一编排与 runtime；客户端手改由独立 `ManualChapterService` 落库并触发 timeline finalization。测试：`chapterRuntimeCoordinator.test.js`、`chapterCommitFenceSqlite.test.js`、`manualChapterSaveSqlite.test.js` |
| **4. 批量生成（Pipeline）** | 主动维护 | `modules/novel/production/http/novelProductionRoutes.ts:119` → `novelService.startPipelineJob` → `NovelPipelineService.ts:26` / `NovelApplicationServices.ts:579` → `novelProductionOrchestrator.runStage("chapter_execution", { mode: "pipeline_job" })` → `ChapterExecutionStageRunner` → `NovelPipelineExecutor` | 同路径 1；逐章调用 `ChapterRuntimeCoordinator.runPipelineChapter`，受 `withChapterReviewRetryBudget` 约束 | 复用 `ChapterContentFinalizationService`；修复耗尽但正文可用时走 `degraded` finalization 并继续 | `GenerationJob` 状态机 + `NovelSnapshot`（`before_pipeline`） | 全量走统一链路。测试：`novelProduction/productionStageExecution.test.js` |
| **5. 字数不足自动续写** | 主动维护 | 嵌套在 `ChapterWritingGraph.enforceTargetLength`（`services/novel/chapterWritingGraph.ts:247`），由初稿生成完成后条件触发 | 复用同一 `chapterWriterPrompt`（`novel.chapter.writer`），`mode: "continue"`、`stage: "writer_extend"`，注入 `current_draft_excerpt`（`summaryStrategy: "tail"`）与 `resolvePromptContextBlocksForAsset`；使用 `continuationAfterOverlap` 拼接去重 | 拼接结果回到同一 `ChapterStreamGenerationOrchestrator` → `ChapterContentFinalizationService` 定稿 | 未独立落库检查点；若截断则抛 `outputTruncatedError` 不保存不完整草稿 | **已核实风险**：与 `writer_draft` 共用 `novel.chapter.writer`，触发 `promptRunner.ts` 两次调用 `recordChapterContextDeliveryReceipt`，按 `(novelId, chapterId)` 单行覆盖且 `.catch(() => {})` 静默吞错。测试：`chapterRuntimeCoordinator.test.js` |
| **6. 直接修复（单章修文）** | 主动维护 | HTTP `modules/novel/production/http/novelReviewRoutes.ts` → `stepModuleRunner` → `DirectorCoreStepModuleRuntime.ts:366` → `NovelApplicationServices.createRepairStream` → `novelProductionOrchestrator.runStage("quality_repair")` → `QualityRepairStageRunner` → `ChapterRuntimeCoordinator.createRepairStream` | `ChapterRepairStreamRuntime.ts:42` → `assembleChapterAuditContextPackage` → `prepareChapterRepairExecution`（补丁优先 / `no_change` / 重修）→ `streamTextPrompt` | `no_change` 不写库；有修改经 `ChapterLifecycleService` 与 `ChapterContentFinalizationService` 定稿并重跑验收与 timeline finalization | 校验 `baselineContentHash`，保护手改正文 | **例外发现**：兼容门面 `NovelReviewService.ts:14` 直调 `NovelCoreService.createRepairStream` → `NovelCoreReviewService.ts:117` → `ChapterRuntimeCoordinator.createRepairStream`，**绕过了 `novelProductionOrchestrator` / `QualityRepairStageRunner`**（但仍汇入 `ChapterRuntimeCoordinator`）。测试：`chapterRuntimeCoordinator.test.js` |
| **7. 短篇生产与修订** | 主动维护（独立） | `CreationStudioService.ts:603` / `ShortStoryStudioService.ts` → `ShortStoryProductionService.schedule`（`modules/novel/short-story/application/ShortStoryProductionService.ts:103`）与 `ShortStoryRevisionService` | 独立组装 `buildShortStoryWriterContextBlocks`，直调 `runStructuredPrompt`、`runShortStoryPlan`、`runShortStoryPatch`（使用 `shortStory.*` 资产） | 独立审校 `shortStoryFullAuditPrompt`，落库 `ShortStoryPlan`、`ShortStorySegment`、`ShortStoryRevisionJob`、`ShortStoryRevisionCandidate` | `NovelWorkflowTask(lane="creation_studio")` + `shortStoryExecutionId` 租约与 5 分钟心跳 | **有意隔离**：完全不经过 `NovelProductionOrchestrator`、`ChapterRuntimeCoordinator` 与 `ChapterLifecycleService`，仅复用 `modules/production/common`。测试：`shortStoryReviewSqlite.test.js`、`shortStoryRevisionRecovery.test.js`、`shortStoryLeaseRecovery533.test.js` |
| **8. 历史冻结内核恢复** | 冻结维护 | `app/director/productionKernel/batch/step.ts:20` `createKernelProductionStep` → `chooseProductionBatchImplementation`（历史已绑定 `kernel` 的批次或显式打开 `PRODUCTION_KERNEL_V2_CHAPTERS=true` 时进入 `runUnit`） | `modules/production/application` + `app/director/productionKernel/composition/` 原生适配器，独立 `describe` 完整有效输入指纹 | 独立事务提交 `ProductionChapterLifecycleService` + `ProductionUnitRun`（CAS `version`）+ 回填消费者 | `recovery/commands.ts`、`replan.ts`、`unusableDraft.ts` 与 `readModel/unknownClaims.ts` | 保持默认关闭、只读历史兼容；禁止向其同步新特性。测试：`productionKernelRecoverySqlite.test.js`、`productionKernelClosureSqlite.test.js` 等 19 个内核测试 |

### 冻结内核能力评估清单（F0.1 约定项）

| 冻结内核既有能力 | 源码位置 | 本轮处置建议 | 理由 |
| --- | --- | --- | --- |
| 纯函数状态转移与决策 | `modules/production/domain/decisions.ts`、`state.ts` | **借鉴思路** | 适合在 F1.5 决策回放中参照“决定与持久化分离”，不强行替换现行 runtime 状态机 |
| 决策回放结构 | `modules/production/domain/replay.ts` | **直接借鉴** | 零模型调用、零 DB IO 消费保存的结构化结果，与 F1.5 第二级回放目标完全一致 |
| 完整有效输入指纹 | `modules/production/infrastructure/services/prompts/` | **复用原则** | F1.4 验收请求准备与缓存身份统一复用 `prepareEffectivePromptExecution`，不再按正文哈希代替完整输入 |
| 配置与模型白名单快照 | `ProductionUnitRun`（`profile/policy/modelSnapshotJson`） | **按需吸收** | F1.3 调用证据与 F5 能力适配层借鉴其“记录解析后实际生效配置”原则 |
| 共用安全小工具与错误类型 | `modules/production/common/`（如 `ProtectedProductionContentError`） | **直接复用** | 现行短篇与导演已依赖此门面，继续作为跨模块共享安全契约 |
| 整套 `ProductionUnitRun` 双轨执行 | `modules/production/` + `app/director/productionKernel/` | **不采用（保持冻结）** | 避免双轨维护成本，严禁重启第二条长篇生产链 |

---

## 4. F0.1 · 代码健康度基线（`29e155a5`）

### 4.1 过去 200 次非合并提交高频修改前 15 文件（排除测试与生成文件）

| 排名 | 修改次数 | `29e155a5` 行数 | 文件路径 | 风险说明 |
| --- | ---: | ---: | --- | --- |
| 1 | 14 | 1,013 | `server/src/services/novel/runtime/ChapterAcceptanceAssessmentService.ts` | 最高频改动核心，F1.4 外提准备层防超 1200 行 |
| 2 | 10 | 1,465 | `client/src/pages/novels/components/chapterEditor/ChapterEditorShell.tsx` | **超 1300 行红线**，F3 优先拆分 |
| 3 | 10 | 1,063 | `server/src/services/bookAnalysis/application/BookAnalysisCommandService.ts` | 拆书高频入口 |
| 4 | 10 | 786 | `server/src/prompting/registry/promptAssetLoaderEntries.ts` | Prompt 注册聚合点 |
| 5 | 10 | 894 | `client/src/i18n/locales/zh-CN/serviceErrors.ts`（及 `en` 同步 10 次） | 错误码文案高频同步 |
| 6 | 9 | 1,410 | `server/src/prompting/core/promptRunner.ts` | **超 1300 行红线**，146 处反向依赖，F1.2 先拆诊断 |
| 7 | 9 | 845 | `server/src/llm/structuredInvoke.ts` | F1.2–F1.3 重点核对重试/修复/fallback |
| 8 | 9 | 803 | `server/src/services/novel/runtime/ChapterStreamGenerationOrchestrator.ts` | 流式定序与中断核心 |
| 9 | 9 | 477 | `server/src/services/bookAnalysis/application/BookAnalysisWatchdogService.ts` | 拆书恢复看门狗 |
| 10 | 8 | 936 | `server/src/modules/novel/short-story/application/ShortStoryProductionService.ts` | 短篇独立生产链 |
| 11 | 8 | 920 | `client/src/pages/directorNext/workspace/bookEditAgent/BookEditPlanCard.tsx` | 改书预览高频 UI |
| 12 | 8 | 812 | `server/src/services/payoff/PayoffLedgerSyncService.ts` | 伏笔同步核心 |
| 13 | 8 | 637 | `server/src/services/novel/chapterWritingGraph.ts` | 起草与续写核心图 |
| 14 | 7 | 634 | `client/src/pages/directorNext/DirectorNovelPage.tsx` | V2 导演主工作台 |
| 15 | 6 | 549 | `server/src/services/novel/runtime/ChapterContentFinalizationService.ts` | 定稿与终态提交核心 |

### 4.2 超长与临界文件盘点（`>= 1150` 行，排除测试与生成文件，共 23 个）

- **已超 1300 行红线（5 个业务源码 + 2 个多语言文案表）**：
  1. `client/src/pages/novels/components/chapterEditor/ChapterEditorShell.tsx`（1,465 行）
  2. `server/src/app/director/workspace/chapterChangeReport.ts`（1,436 行）
  3. `server/src/prompting/core/promptRunner.ts`（1,410 行）
  4. `shared/types/novel.ts`（1,323 行）
  5. `server/src/services/world/worldStructure.ts`（1,315 行）
  - *多语言文案表*：`client/src/i18n/locales/{zh-CN,en}/features/directorNext/messages.ts`（各 1,352 行）
- **1200–1300 行评估区（10 个）**：`ChapterArtifactDeltaService.ts`（1,287）、`RagIndexService.ts`（1,278）、`bookEditAgent/snapshot.ts`（1,276）、`world.prompts.ts`（1,265）、`NovelVolumeService.ts`（1,261）、`workspace/productionFlow.ts`（1,245）、`AutoDirectorCreatePage.tsx`（1,240）、`ChapterTextEditor.tsx`（1,237）、`ChapterReader.tsx`（1,228）、`novelSnapshotRestoreService.ts`（1,221）。
- **1150–1199 行预警区（6 个）**：`NovelEdit.tsx`（1,195）、`bookEditAgent/applyPlan.ts`（1,194）、`shared/types/directorRuntime.ts`（1,186）、`CharacterDialogueService.ts`（1,173）、`NovelPipelineExecutor.ts`（1,163）、`novelDirectorTakeover.ts`（1,159）。

> 注：以上行数为工作区物理行计数（`Get-Content`），与 [v1.0 开发计划](../plans/v1.0-development-plan.md) F3 实测口径统一，后续 PR 均以物理行数为准。

### 4.3 核心模块反向依赖数（被非测试源码 `import` 的文件数）

| 核心目标 | 反向依赖文件数 | 架构含义 |
| --- | ---: | --- |
| `shared/types/novel` | **535** | 全仓强依赖枢纽，必须保持原导出路径兼容，严禁机械改全仓 import |
| `promptRunner` | **146** | AI 执行最大枢纽，F1.2 拆分诊断必须零破坏兼容现有三入口签名 |
| `ChapterAcceptanceAssessmentService` | 12 | 仅限 runtime 内部与测试依赖，F1.4 准备层外提影响面可控 |
| `ChapterRuntimeCoordinator` | 11 | 章节执行对外门面，已稳定收口 |
| `PayoffLedgerSyncService` | 11 | 伏笔同步跨多处消费 |
| `GenerationContextAssembler` / `chapterChangeReport` | 各 8 | F2 统一读取层与 F1.3 证据投影的主要对接点 |
| `NovelProductionOrchestrator` | 7 | 统一阶段编排门面 |
| `NovelFactService` | 6 | F2/F4 剧情事实与历史范围改造核心 |
| `ChapterContentFinalizationService` / `ArtifactSync` / `ArtifactDelta` | 各 4 | 均收口在 `runtime/` 内部协作 |
| `ChapterLifecycleService` | 3 | 正文生命周期写入口已高度收敛 |
| `chapterContextDeliveryReceipt` | 2 | 仅 `promptRunner.ts` 写、`chapterChangeReport.ts` 读，极易在 F1.3 升级并保兼容 |

---

## 5. F0.2 · 七类核心数据权威归属清单

基于 `server/src/prisma/schema.sqlite.prisma` 与 `server/src/` 真实读写调用核实（不猜测，缺来源标“缺失/待补”）：

| 资料领域 | 权威表与关键字段 | 真实读取方（示例证据） | 真实最终写入者与允许覆盖者 | 章序与版本依据（现状缺口） | 派生资料、重建成本与失败处理 |
| --- | --- | --- | --- | --- | --- |
| **1. 正文与历史** | `Chapter`（`content`, `authorProvenance`, `humanEditedAt`, `generationState`, `chapterStatus`, `updatedAt`）；快照表 `NovelSnapshot`；兼容草案 `DirectorNextArtifact`、`ProductionUnitRun` | `GenerationContextAssembler`、`ChapterReader`、`bookEditAgent/snapshot.ts`、`ManualChapterService` | AI 生产链唯一写入：`ChapterLifecycleService.saveWorkingContent / markChapterStatus`；人工编辑：`ManualChapterService`；受控批量修改：`bookEditAgent/applyPlan.ts`、`characters/renaming/apply.ts`、`ManuscriptStructureService`；冻结内核：`ProductionChapterLifecycleService`（默认关） | **有**：`order`、`contentHash`（于 `ChapterArtifactSyncCheckpoint`）、`updatedAt`、`humanEditedAt`、`authorProvenance`。<br>**缺**：`Chapter` 表本身无单调 `revisionNumber` 与 `branchId`，历史稿依赖 `NovelSnapshot` 与外部快照 | `ChapterSummary`、`KnowledgeChunk`、差异视图可重算；正文丢失不可靠重生成冒充恢复。冲突时条件更新抛 `ChapterContentVersionConflictError` |
| **2. 全书意图与规则** | `Novel`（定位/平台快照/语言）、`BookContract`、`StoryMacroPlan`、`NovelIntentVersion`、`DirectorNextArtifact`（`book_steering_directives` 等） | `TitleGenerationService`、`GenerationContextAssembler`、`chapterWritingGraph.ts:27`（`loadWritingPlatformBlock` + `readBookSteeringDirectives`）、`bookEditAgent/snapshot.ts` | 开书/作品设置服务、`app/director/bookGoal/service.ts`、`bookSteeringDirectives.ts`、`NovelService` | `NovelIntentVersion` 有版本；`BookContract`、`StoryMacroPlan` 为单行覆盖，**缺细粒度变更理由与生效章序范围** | 各 Prompt 注入块可重建。冲突需提示作者，禁区不可被推断覆盖；**待核**：[#638](https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/issues/638) 推荐理由、[#635](https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/issues/635) 续写来源在建书后未完整进 V2 规划 |
| **3. 世界与人物** | `World`、`NovelWorld`、`WorldSnapshot`、`Character`、`CharacterTimeline`、`CharacterRelation`、`CharacterMindSnapshot`、`CharacterRenameOperation`、`CharacterCandidate`、`CharacterVolumeAssignment`、`CharacterFactionTrack`、`CharacterRelationStage` | `GenerationContextAssembler`、`CharacterDialogueService`、`bookEditAgent/snapshot.ts`、`NovelFactService` | 世界生成服务（`world.draft.generate`）、角色管理/动态同步服务、`characters/renaming/apply.ts`、`ChapterArtifactDeltaService` | `CharacterTimeline`、`CharacterMindSnapshot`、`CharacterRelationStage` 有 `chapterId` 关联；但 **`Character` 主档案为“当前最新快照”无历史修订列**，旧稿读取易读到最新状态 | 角色卡 Prompt 投影、展示统计可重建；改名操作通过 `CharacterRenameOperation` 持有写锁阻止并发导演写入 |
| **4. 剧情事实与资源** | `ConsistencyFact`、`NovelFactEntry`、`StoryStateSnapshot`（及 `CharacterState / RelationState / InformationState / ForeshadowState`）、`StoryTimelineEvent`、`ChapterTimeAnchor`、`CharacterResourceLedgerItem`、`CharacterResourceEvent` | `NovelFactService`、`GenerationContextAssembler`、`CharacterResourceLedgerService`、`modules/timeline/timeline.repository.ts`、`DirectorWorkspaceAnalyzer` | `ChapterArtifactDeltaService`、`ChapterFactExtractor`、`ChapterTimelineFinalizationService`（时间线唯一提交应用边界）、`CharacterResourceLedgerService` | 按 `chapterId` / 章序过滤（部分默认近期 15 章）；**缺稿本 `revisionId` 与 `branchId` 隔离**，旧章修改后历史派生可能漂移 | 向量索引（`KnowledgeChunk` / Qdrant）与快照可按稳定正文重算；缺少依据时须标不完整，不伪造历史 |
| **5. 伏笔与叙事状态** | `PayoffLedgerItem`、`TimelineHook`、`OpenConflict`、`AuditReport`、`AuditIssue`、`DirectorNextQualityDebt`、`StoryPlan`、`ChapterPlanScene`、`VolumeChapterPlan` | `PayoffLedgerSyncService`、`OpenConflictService`、`chapterChangeReport.ts`、`chapterContractPreview.ts`、`ChapterFactExtractor` | `PayoffLedgerSyncService`、`OpenConflictService`、`ChapterAcceptanceAssessmentService`、`ChapterTimelineFinalizationService`、`NovelVolumeService` | `PayoffLedgerItem` 区分 `setupChapterId / payoffChapterId / lastTouchedChapterId`；`OpenConflict` 区分来源类型。**缺“读者首次察觉”独立维度** | 进度与待办可重算；`PayoffLedgerSyncService` 已显式区分 `known / zero / unknown` 防止查询失败误标 `overdue` |
| **6. 偏好与创作决定** | `StyleProfile`、`StyleBinding`、`AntiAiRule`、`CreativeDecision`（及 `NovelHumanStyleFeedbackService` 写回 `StyleProfile` 的表达对照，上限 12 组） | `AntiAiPolicyResolver`、`StyleRuntimeResolver`、`GenerationContextAssembler.ts:199`、`NovelDecisionService`、`NovelHumanStyleFeedbackService` | `NovelHumanStyleFeedbackService.ts:152/253`、`NovelDecisionService`、`StyleBindingService`、`CharacterDynamicsMutationService` | `CreativeDecision` 绑定 `novelId`；表达对照复用 `StyleProfile` JSON，**缺“适用范围（单次/场景/人物/本书）、选择理由与撤销审计链”** | 风格提示投影可重建；删除偏好应仅使后续投影失效，不改动已定稿正文 |
| **7. 调用与费用** | **当前四套并行存储**：① `LlmInvocationUsageRecord` + `LlmInvocationPayload`（主用量与压缩载荷）② `DirectorLlmUsageRecord`（旧导演用量）③ `StructuredInvocationDiagnostic`（结构化诊断）④ `DirectorNextArtifact`（`chapter_context_delivery_receipt`） | `productionFlow.ts:1164`、`DirectorUsageTelemetryQueryService`、`chapterChangeReport.ts`（`readChapterContextDeliveryReceipt`）、`LlmLiveBroker` | `PrismaInvocationUsageRepository` / `InvocationUsageObserver`、`llm/usageTracking.ts:132`、`StructuredDiagnosticStore`、`chapterContextDeliveryReceipt.ts:98` | `LlmInvocationUsageRecord` 已有 `chainId / parentInvocationId / attemptNumber / runId / novelId / chapterId / stage / budgetTraceJson`；**缺 `sessionId / turnId / entrypoint / revisionId / contextFingerprint / inputFingerprint / selected&omittedBlocks`** | 汇总可从 `LlmInvocationUsageRecord` 重算；**不可用估值填平丢失记录**，缺载荷不可承诺真实重放 |

---

## 6. 盘点发现的待核项与架构缺口（直通 PR 1b 与 F1–F2）

1. **章节资料回执覆盖与静默失败（已源码确认，PR 1b 先写失败基线，F1.3 修复）**
   - `chapterContextDeliveryReceipt.ts:50` 主键固定为 `${novelId}:${type}:${chapterId}` 并 `upsert`；`chapterWritingGraph.ts` 的 `writer_draft` 与 `writer_extend` 均调用 `novel.chapter.writer`，必然互相覆盖。
   - `promptRunner.ts` 中 `void recordChapterContextDeliveryReceipt(...).catch(() => {})` 静默吞掉写失败异常。
2. **调用可观测性存在四套并行存储（F1.2–F1.3 统一收口，合并 #627/#629/#628/#587/#558）**
   - `LlmInvocationUsageRecord`、`DirectorLlmUsageRecord`、`StructuredInvocationDiagnostic`、`DirectorNextArtifact(receipt)` 加上内存 `LlmLiveBroker` 各自维护一套记录，重试/fallback/修复在实况与用量间缺少统一 `logicalCallId → attempts[]` 视图。
3. **验收缓存身份与实际验收执行各自准备输入（F1.4 合并为单一不可变准备对象）**
   - `acceptance/cacheIdentity.ts` 与 `ChapterAcceptanceAssessmentService.invokeAssessment` 各自调用 `resolvePromptContextBlocksForAsset` 及相关选项解析，存在重复解析与字段漂移风险。
4. **兼容修复入口绕过编排器（低风险现状，记录在案）**
   - `NovelReviewService.createRepairStream` 直调 `NovelCoreReviewService` → `ChapterRuntimeCoordinator`，绕过 `novelProductionOrchestrator` / `QualityRepairStageRunner`；虽然未分叉正文执行，但若后续在 StageRunner 增加审计或策略钩子会遗漏该路径。
5. **F4 历史版本与多视角读取的 Schema 缺口（为 F2→F4 边界决策提供依据）**
   - `Chapter` 无单调 `revisionNumber / branchId`，`Character` 与 `ConsistencyFact` 默认反映最新状态而非 `(revisionId, branchId, perspective)` 切片；因此 F4 应按计划采用“正文与显式快照严格版本化 + 派生认知/阅读记忆按来源内容哈希标脏重算”，避免直接推翻现有库结构。

---

## 7. F0.3–F0.4 · 《梅雨信箱》离线基线复现记录

在独立隔离 SQLite 上执行固定样本 `server/tests/evaluations/fixtures/rain-mailbox.json`（版本 `1.0.0`）与 `server/tests/chapterInvocationReceipt.test.js`（已登记到 `server/scripts/run-tests.cjs` `integrationTests`），仅通过 `promptRunner.setPromptRunnerLLMFactoryForTests` 替换外部传输，保留真实 `ChapterWritingGraph`、`resolvePromptContextBlocksForAsset`、上下文预算裁剪、回执写库与 `ChapterLifecycleService`：

- **运行命令**：`node --require ./scripts/testing/sqlite-preload.cjs --test tests/chapterInvocationReceipt.test.js`（在 `server` 目录，无密钥、无外网）
- **实测结果（3/3 通过，耗时 ~2.44s）**：
  1. **同章起草 + 扩写双次实发**：传输替身精确捕获 **2 次**调用，均走 `novel.chapter.writer@v12`（`stage=writer_draft`, `estimatedInputTokens=744` 与 `stage=writer_extend`, `estimatedInputTokens=840`）。`RAIN_KEY_02` 与硬禁区进入起草消息；未来标记 `RAIN_SECRET_20` 与跨书标记 `OTHER_BOOK_MARKER_B4` 未泄露。
  2. **现状覆盖基线（待 F1.3 修复）**：两次回执均以 `${novelId}:chapter_context_delivery_receipt:${chapterId}` 写入同一行，顺序完成时 `readChapterContextDeliveryReceipt` 只剩 `writer_extend`；可控延迟门控模拟逆序完成时，晚到的 `writer_draft` 覆盖了已落库的 `writer_extend`。
  3. **正文保护与反例验证**：作者手改 `r2` 后，携带 `r1` 哈希的迟到 AI 写入被 `ChapterLifecycleService.saveWorkingContent` 以 `ChapterContentVersionConflictError` 拒绝，保留 `r2`；同书异章（`rain-a-c4` vs `rain-a-c5`）、异书同章号（`rain-a` vs `rain-b` order 4）完全隔离；缺可选字段的旧回执安全兼容；注入 `directorNextArtifact.upsert` 异常时正文不回滚。
- **期望差异（PR 4 / F1.3 目标）**：保留 `readChapterContextDeliveryReceipt` 兼容摘要并按阶段顺序抗晚到覆盖；同时持久化每次逻辑调用与尝试的完整明细，将 `promptRunner.ts` 静默 `.catch(() => {})` 替换为脱敏告警与计数。
