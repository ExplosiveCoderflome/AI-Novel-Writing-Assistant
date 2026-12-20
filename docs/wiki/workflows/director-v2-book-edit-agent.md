# 新版导演整书修改助手（Book Edit Agent）边界与规则

## 背景

在长篇自动创作过程中，新手和进阶作者经常希望用自然语言对整本书进行局部或跨层调整，例如修改主角性格与阶段目标、调整分卷高潮、改写未写章节大纲，或为后续所有章节增加一条长期风格/节奏要求。如果把这些修改分散在各个只读详情页或仅限确认门（`waiting_gate`）打开的对话框里，作者很难在创作任意时刻统一表达意图。

## 决策

在新版导演（V2）工作台提供常驻的整书修改助手（**AI 改书助手**），采用「AI 结构化规划（Change Plan）+ 服务端权威差异校验 + 用户逐项确认落盘 + 持久纠偏指令自动注入」架构：

- 对话记录复用 `AgentConversationStore`（`scopeKey = ["director-book-edit", novelId]`）与 `agentReplyLive` 实时流，不引入平行会话表。
- 持久纠偏指令（`BookSteeringDirective`）与待生效安全边界队列（`QueuedBookEditBatch`）分别以受保护的独立工件 `DirectorNextArtifact`（`type = "steering_directives"` / `type = "book_edit_queue"`，`scope = "book"`，`protectedUserContent = true`）按版本号追加保存，不依赖破坏性数据库迁移，也不会被导演规划步骤覆盖。

## 当前规则

### 支持的修改对象与安全边界

| 修改类型 (`targetType`) | 允许范围 | 写入与保护边界 |
| --- | --- | --- |
| `book_goal` | 全书终局说明、故事格局规模与 7 项全书目标维度（支持来源 `author_locked` / `ai_suggested` / `open`） | 走字段级 `before` 乐观校验与 `Novel.bookGoalJson` 并发保护；写入前将旧全书目标归档为受保护的 `DirectorNextArtifact`（`type = "book_goal_revision"`），兼容尚未设定目标的老书。 |
| `book_roadmap` | 全书发展路线的舞台演进模式、全书长期格局与阶段路线（保留已写早期阶段，收束或重排未写阶段） | 走 `beforeFingerprint` 乐观校验与 `StoryMacroPlan.updatedAt` 并发锁，仅更新 `constraintEngineJson.roadmap` 并保留 `mechanics` 与既有约束；写入前将旧路线归档至 `DirectorNextArtifact`（`type = "book_roadmap_revision"`）。 |
| `book_contract` | 书级阅读承诺、爽点节点、升级阶梯、关系主线、创作红线（含 `[whole_book]` / `[stage:<stageId>]` 范围标签） | 走字段级 `before` 乐观校验与 `BookContractService.upsert`，自动触发爽点台账同步事件。 |
| `character` | 角色定位、角色分类（`castRole`）、性别（`gender`）、与主角关系、性格、背景、目标、秘密、底线、口吻等档案字段 | 禁止在此改名（引导使用「修改姓名」安全流程）；`castRole`/`gender` 走枚举校验、事务乐观锁、RAG 重建索引与 `character:changed` 事件。 |
| `volume` | 分卷标题、摘要、主承诺、升级方式、成长、高潮、下卷钩子 | 走活动规划版本与 `VolumePlan` 乐观锁、`syncVolumeArc` 及派生大纲刷新；覆盖前自动保存一份 `status = "frozen"` 的旧版 `VolumePlanVersion` 快照以支持回看与恢复。 |
| `chapter_plan` | 单章的标题、摘要、作用、任务单和避坑要求 | 已写章必须先展示正文影响。确认时核对预览对应的正文版本。采纳只写章纲，正文由作者另行审阅。 |
| `world` | 作品绑定世界观（`NovelWorld`，若仅绑定共享库世界 `World` 则自动派生为本书独立的 `NovelWorld` 副本，不改动共享库世界）的名称、概述、世界定位、基调氛围、核心冲突、核心规则 | 走字段级乐观校验与内容快照条件更新（兼容历史 SQLite `CURRENT_TIMESTAMP` 档案并保留真实 409 冲突保护）；先解析 `structuredDataJson` 再同步更新 `bindingContractJson`；当修改 `summary`/`identity`/`coreConflict`/`rulesSummary` 时，同事务原子清空 `NovelWorld.storySliceJson`、`storySliceDigest` 与 `Novel.storyWorldSliceJson`，防止旧开篇切片范围残留。 |
| `world_force` | 在作品世界观中新增（`action: add`）或调整（`action: update`）势力/组织条目 | 直接写入 `structuredDataJson.forces` 并同步更新 `storySliceJson.activeForces` 与 `bindingContractJson`，世界设定页、势力图谱与写章上下文立即可见。 |
| `character_create` | 新增角色档案（含姓名、定位、角色分类 `castRole`、性别 `gender`、与主角关系、职能、性格、背景、目标、秘密、口吻） | 走同名冲突校验、事务落库、RAG 重建索引与 `character:changed` 事件，支持即时生效与安全边界排队；提示词要求同时配套产出 `character_relation` 连线。 |
| `character_relation` | 新增（`action: add`）或调整（`action: update`）两位角色间的关系（支持引用已有角色，或引用同一方案内 `character_create` 刚新增的角色） | 服务端在快照解析阶段将同轮新角色映射为 `pending_char:<opId>` 并自动补齐 `dependsOn` 前置依赖；落盘时在同一事务内先建角色再解析真实 ID 写入关系（亦支持先建角再补连线的分步采纳），未建角即强行应用时返回 409 引导提示而非外键报错。 |
| `payoff_ledger` | 新增或更新伏笔与回收台账（标题、摘要、作用域、状态 `setup/hinted/pending_payoff/paid_off/failed/overdue`、计划回收窗口与状态说明） | 走 `executors/ledgerExecutors.ts` 字段基线 `before` 与 `updatedAt` 乐观锁更新，前端同时刷新 `directorWorkspaceLedgers`。 |
| `resource_ledger` | 新增或更新关键道具/线索/资源台账（名称、摘要、类型、叙事作用、状态、持有角色及知晓状态） | 走 `executors/ledgerExecutors.ts` 基线校验、角色归属核验与乐观锁落盘，解决正文与台账状态脱节问题。 |
| `chapter_plan_structure` | 在指定分卷中插入（`insert`）或删除（`remove`）单章未写章纲 | 强安全守卫（`executors/outlineRangeExecutor.ts`）：仅允许操作严格大于 `maxWrittenOrder` 的未写章节，绝不改动或顺移任何已写正文章号；顺排后续未写章号并通过 `persistActiveVolumeWorkspace` 原子持久化。 |
| `outline_range_replan` | 整体重排指定分卷内一段连续未写章节 `[fromChapterOrder..toChapterOrder]`（可增减章数） | 整段范围必须严格大于 `maxWrittenOrder` 且无已写正文。确认时核对本次会覆盖的字段，保留未选中的独立改动。旧预览缺少字段基线时需要重新生成。 |
| `steering_directive` | 新增或移除持久化「后续创作纠偏指令」 | 随时可独立应用、开关或删除（即使导演正在运行也不阻塞），自动注入后续章节细化与正文写作上下文。 |

### 快捷工作流动作（`suggestedActions`）

- 当作者在对话中明确要求执行工作流级动作（启动某范围章节续写 `start_chapter_writing`、暂停当前运行 `pause_active_run`、为已有角色安全改名 `open_character_rename`）时，模型可产出经服务端校验的 `suggestedActions`。
- **绝不静默自动执行**：所有快捷动作都渲染为方案卡片中的一键确认按钮，由作者点击后直接走 V2 导演权威命令通道（`submitDirectorCommand`）或一键打开目标角色的安全改名面板。

### 深度思考开关（`reasoningEnabled`）

- `server/src/llm/factory.ts` 对结构化调用默认关闭未显式声明的思考模式（`defaultStructuredThinkingOff`）。改书助手在输入栏提供可持久化的「深度思考」开关（默认开启），通过 `sendBookEditMessageSchema.reasoningEnabled` 显式传递给 `streamStructuredPrompt`，使支持思考的模型实时推送推演过程到 `AgentThinking`。

### 按需只读查证循环（On-Demand Research Loop）

为避免长篇场景下静态快照遗漏正文细节或伏笔关系，同时保持简单修改低延迟，改书助手采用两段式 AI-first 查证架构：

1. **查证规划（`novel.director.book_edit_research@v1`）**：轻量结构化调用，由 AI 决定是否需要超越当前快照额外查证（简单微调或单条纠偏指令直接返回 `needsResearch: false` 跳过，零额外开销）。
2. **并行只读工具（`researchTools.ts`）**：最多并行执行 4 个只读工具，并在 `agentReplyLive` 中实时展示查证进度：
   - `read_chapter_prose`：读取最多 3 章已写正文（超长时按关注点摘录）；
   - `read_foreshadowing_and_resources`：读取伏笔台账与角色道具资源；
   - `read_character_relations`：读取角色表面/隐秘关系与冲突张力；
   - `search_book_memory`：优先检索本书 RAG，未启用或无命中时自动回退到全书已写正文段落扫描。
3. **证据回显与降级保护**：查证结果注入主规划提示词的 `Verified On-Demand Book Evidence` 区块，并将 `inspectedSources` 持久化展示在方案卡片顶部（纯诊断类问答即使无修改项也保留查证记录）；查证阶段如发生异常，自动降级为仅基于快照继续回答，不阻塞主链路。

### 服务端权威基线、安全边界排队与已写正文保护

全书目标的原话和分项在预览时由服务端记录原文与来源。立即采纳和排队执行时均核对选中项的来源，文字未变但锁定状态已变也要重新预览。缺少来源基线的历史方案不能覆盖现有锁定项。未触及的其他条目按最新值保留。

- Prompt 资产 `novel.director.book_edit_agent@v4` 只输出目标 ID、`after` 与 `reason`，并在快照包含全书目标时主动守卫作者已锁定条目；所有 `before` 值、实体名称与章节序号均由服务端基于实时快照（`loadBookEditSnapshot`）权威计算，过滤无效 ID 与无变化项。
- 作者可从 `writtenChapterImpacts` 查看已写章节受哪些调整影响，并通过 `POST /book-edit-agent/prose-review` 进入逐段审阅与候选改写（按长句原文锚点优先定位目标段落，并兼容中英文单双引号差异；纯已写正文修订轮次会直接突出「进入逐段改写」主入口，共性文风/开篇问题同步建议添加 `steering_directive` 防止后续章节再犯）。预览后新增、替换或修改了相关正文时，重新预览后才能采纳章纲变更。
- 批量应用在同一事务核对所选基线、写入资料并保存采纳回执。章纲改动后，受影响的旧任务单和场景卡须重新准备。作者明确采纳过的任务单在重新准备时保留，场景卡按当前章纲更新。
- 审阅已保存正文时，可以参考新版章纲。审阅仍核对原执行回执的任务单和场景卡。开始写作仍须校验执行资料与当前章纲是否一致。
- **运行中安全边界自动排队（`mode: "queue_if_busy"`）**：当自动导演正在执行步骤（`readCharacterEditBoundary` 返回阻塞原因）时，用户勾选的结构化修改不再只能被 409 拒绝，而是存入 `book_edit_queue` 工件（不依赖排队资料的独立 `steering_directive` 仍立即生效；依赖排队资料的 `steering_directive` 会与前置资料一并进入安全边界队列）。`RunExecutor` 在每个步骤完成（`step_finished`）后的 `onStepBoundary` 钩子中按 FIFO 顺序自动出队落盘，并在出队时按最新已生效项重新校验未授权跳过的前置依赖：前置失败时阻断下游依赖批次，独立批次仍可继续；遇到可重试的瞬态边界阻塞（如后台同步、改名进行中）时保留 `queued` 状态等待下次边界自动重试，遇到真正的乐观锁、依赖缺口或重名冲突时再标记 `failed` 且不中断自动导演主链；队列与纠偏指令写入均在可串行化事务与行锁内重新读取最新版本号后合并落盘，避免并发丢失。

### 跨阶段影响预览、归属分级与部分采纳重评估（Issue #415 阶段 2）

- **操作级元数据**：`BookEditOperation` 扩展可选字段 `scopeClass`（`author_explicit` 作者明确要求 / `ai_provisional` AI 暂定衔接 / `opening_local` 开篇局部 / `book_boundary` 全书边界）、`impactBasis`、`dependsOn`、`recommendedAction`（`apply` / `optional` / `preserve` / `review_prose`）、`preservedItems` 与 `stageRefs`；方案级扩展 `stageScopeMode`、`preservedSummary` 与 `dependencyWarnings`。
- **AI 语义判断 + 服务端权威校验**：由 `novel.director.book_edit_agent@v4` 结构化判断归属、依赖与保留项；`planImpactResolver.ts` 在服务端映射并去环 `dependsOn`、从 `StoryMacroPlan` 权威注入 `stageScopeMode`（保护 `fixed_stage` 不被擅自扩图、`expanding` 不把开篇误当全书禁令、`episodic` 保持核心主舞台稳定），并自动在 `preservedSummary` 显式列出已写正文默认保留与未触动的终局方向。
- **部分采纳重评估**：前端方案卡支持「采用推荐方案 / 全选 / 取消勾选」，实时检查勾选组合的缺失前置依赖并提供一键补选；服务端 `applyPlan.ts` 在部分采纳落盘后重新调用 `reevaluateBookEditPlanDependencies` 更新剩余操作的依赖状态（区分 `ready_after_partial_apply` 与 `missing_upstream`）。预览与取消操作不修改任何数据库资产。

### 持久纠偏指令注入点

启用状态（`enabled === true`）的纠偏指令通过 `formatActiveSteeringDirectivesForPrompt` 自动注入两条主链路：

1. **正文写作**：注入 `nativeWriterContext`（V2 内核）与 `chapterWritingGraph`（通用写章图）的 `writing_platform` 必选高优先级上下文块（`priority: 105, required: true`），避免被上下文预算裁掉。
2. **章节细化规划**：注入 `prepareChapterDetailPrompt` 的 `guidance`，使后续新生成的章节任务单与场景卡同步遵守纠偏要求。

## 失败模式

| 表现 | 排查方向 |
| --- | --- |
| 确认应用时返回 409 冲突 | 检查是否有活跃自动导演步骤正在运行，或目标设定在生成方案后已被其他操作修改；纠偏指令可取消勾选其他项后单独应用。 |
| 采纳已写章的章纲调整时提示重新预览 | 核对 `writtenChapterImpacts` 是否覆盖本次修改的已写章，以及预览中的正文是否仍为当前保存版本。 |
| 纠偏指令保存后下一章未生效 | 检查指令是否处于 `enabled: true`，以及对应写作路径是否调用了 `readBookSteeringDirectives`。 |

## 相关模块

- `shared/types/director/bookEditAgent.ts`：修改操作、方案、纠偏指令与接口契约。
- `server/src/prompting/prompts/novel/director/bookEditAgent.prompt.ts`：`novel.director.book_edit_agent@v4` 结构化规划提示词。
- `server/src/services/novel/steering/bookSteeringDirectives.ts`：持久创作纠偏指令的领域持久化与中英文 Prompt 格式化（由 `services/` 与 `app/` 单向依赖，避免反向耦合）。
- `server/src/app/director/bookEditAgent/`：快照构建、方案校验、事务执行器、按需查证工具、安全边界队列与路由。
- `server/src/app/director/productionKernel/composition/contexts.ts`、`server/src/services/novel/chapterWritingGraph.ts`、`server/src/services/novel/volume/generation/chapterPrompt.ts`：纠偏指令注入点。
- `client/src/pages/directorNext/workspace/bookEditAgent/`：导演工作台右侧改书助手抽屉与方案确认卡片。
