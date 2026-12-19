# V2 导演台全书规划契约、三层世界边界与统一运行机制

## 编辑与保存边界

全书目标编辑以进入编辑时的快照为准。保存整份目标或清空时必须提交该快照，首次创建时传 `null`。单项锁定、解除或清空只提交原条目和目标来源。服务端核对原值后按原 JSON 条件更新，冲突返回 409 并保留草稿。整理与保存期间冻结表单，超长草稿必须由作者缩短后再提交。

新生成的结局方案必须提供非空路线差异及 2–4 段阶段预览。旧数据仍按兼容格式读取。正文编辑和生成共用阶段计算与红线筛选逻辑，全书视图保留所有阶段规则。

保存张力曲线时逐项核对打开编辑器时的强度与来源，在同一事务中检查章节归属、有效正文与规划，任一冲突均拒绝整批修改，避免正文和当前分卷版本脱节。

## 背景

在 V2 长篇自动创作链路（`bookOpeningAgent` → `story_macro` → `book_contract` → `world_setup` → `character_setup` → `volume_strategy` → `book_edit_agent`）中，曾出现五类级联故障：

1. **首轮 AI 推测被硬化为全书定案**：作者在开书向导只聊 1 轮就启动规划时，模型自动补全的篇幅、开篇地点与终局方向被无差别当成作者硬要求传给下游。
2. **开篇世界切片被扩写成全书禁令**：世界准备默认 `openingOnly: true`，只生成前 3–5 章的局部势力与地点；而旧版 `NovelWorldInstanceService` 与 `NovelWorldSliceService` 存在 `worldId`（`World.id` vs `NovelWorld.id`）、`updatedAt`（SQLite `CURRENT_TIMESTAMP` 本地时区解析 vs ISO UTC）和 `storyInputDigest` 三重失配，导致生成后立即触发重算，模型用 3–5 章局部世界回答“本书边界”，把开篇起点写成了“全书禁止离开”的全局禁令。
3. **跨环节运行机制分裂**：开书与宏观规划缺少统一的运行机制决策（`mechanics`），世界生成自行声明“不设战力等级”，而角色生成因上下文预算为 `0` 丢弃全部 `preferredGroups`（包含 `world_stage`、`book_contract`、`macro_constraints`），全员写出炼气/筑基境界，导致世界观与角色卡自相矛盾。
4. **局部满足感透支全书**：缺少跨阶段变化维度与阶段路线（`roadmap`），第一阶段目标与全书终局简单重复。
5. **AI 改书无法跨阶段联动且过期切片残留**：改书快照缺少全书路线、统一机制与切片范围，改书后只改世界总览文本，既不提示书级约定与角色联动，也不清理旧的 `storyScopeBoundary` 缓存。

## 已有作品的检查依据

作品信息页检查规划时，全卷现行摘要和末两卷高潮单独进入必选上下文，保存的策略仅用来对照。已有作品推荐结局时同时读取作者锁定项、剩余篇幅和近期有效正文，注明摘录范围。原稿停用章与未写章不参与。开书前推荐不读取已有作品。

## 决策

围绕“**变化有依据、推进有差异、结局有兑现，且全书规则单一真相源**”建立 V2 全书规划契约，同时严格坚持 **AI-First（禁止按题材关键词硬编码扩图或升级模板）** 与 **零破坏性表结构迁移（兼容所有旧书）**：

1. **区分作者明确指定与 AI 暂定假设**：在 `BookOpeningBrief` 扩展 `mechanicsSummary` 与 `aiAssumptions`；当 `readyToLaunch === false` 提前开书时，`launch.ts` 显式标注 AI 暂定项为可调整默认项，禁止下游将其硬化为封闭舞台禁令或不可突破的红线。
2. **全书统一运行机制与阶段发展路线（Single Source of Truth）**：在 `StoryConstraintEngine` 内以版本兼容方式沉淀 `mechanics`（`mode: none | soft | ranked | custom`、`domain`、`ruleSummary`、`appliesTo`）与 `roadmap`（`stageScopeMode: expanding | fixed_stage | episodic | flexible`、`bookBounds`、`openingScope`、`futurePossibilities`、`changeAxes`、`stages`），由 `StoryMacroPlan` 产出并统一透传至 `BookContract`、`world_setup`、`CharacterPreparation` 与全部 `volume` 规划提示词。
3. **三层世界边界与切片缓存一致性**：
   - `novel.world.generate_from_theme` 保持快速开书（开篇只生成精简势力/地点/规则），但要求 `profile.summary` / `profile.identity` 保留全书长期骨架（除非作者明确锁定固定单舞台，如同一间旅馆/密室）。
   - `StoryWorldSlice.metadata` 显式携带 `sliceScope`（`opening | stage | volume | book`）与 `sourceWorldId`；`NovelWorldInstanceService` 与 `NovelWorldSliceService` 统一使用 `novelWorldId`、UTC ISO 时间戳（含 `parseWorldTimestamp` 兼容历史 SQLite `CURRENT_TIMESTAMP`）及 `buildCanonicalStoryInputDigest`。
   - 开篇/阶段切片在提示词和格式化输出中明确标注为“当前阶段范围（非全书上限）”，禁止因暂未出场推断全书不存在。
4. **角色生成分层上下文预算与必需硬约束块**：所有使用上下文块的角色生成与修复提示词恢复正预算（6,000–8,000 tokens），并在 `characterPreparation.contextBlocks.ts` 中新增精简必选块 `essential_constraints`，保证运行机制、当前生效世界硬规则、世界舞台要点、书级红线与禁止复用人名即使在紧预算下也不会被静默丢弃。
5. **AI 改书跨阶段快照与原子切片失效**：`BookEditSnapshot` 透传全书路线、统一运行机制与当前世界切片范围；当改书修改 `world` 的 `summary`、`identity`、`coreConflict` 或 `rulesSummary` 时，在同一事务内原子清空 `NovelWorld.storySliceJson`、`storySliceDigest` 与 `Novel.storyWorldSliceJson`，避免旧的开篇限制在改书后继续生效。
6. **全书方向作为独立必选上下文块**（2026-12-17）：“透传”只写进了可选的宏观规划块，且路线排在块尾。书级合约（预算 1400）中 V2 又把整段开书输入同时作为 `logline` 和 `idea_seed` 两个必选块，路线在任何对话长度下都进不了模型；分卷策略（预算 1800）在主、副流派模式加多个角色时只剩第一阶段。结果是升级阶梯与分卷把开篇局部目标写成全书终局。现由 `whole_book_direction` 必选块单独携带成长路径、结尾风味与 `roadmap`（书级合约 `novel.director.book_contract@v2`、分卷策略 `novel.volume.strategy@v3`、分卷审查 `novel.volume.strategy.critique@v2` 与分卷骨架 `novel.volume.skeleton@v4`），宏观规划块不再重复这些内容；V2 书级合约的 `logline` 改用小说简介；开书方案的结局方向作为独立的“结局方向”行进入故事输入；`idea_seed` 保留换行，超预算时只截掉尾部行。

## 当前规则

- **禁止按题材关键词写死叙事形态**：开放递进（`expanding`）、固定单舞台（`fixed_stage`，如全程一间旅馆的悬疑）、日常单元（`episodic`）与弹性舞台（`flexible`）均由 AI 结合故事语义自主判定，测试必须同时覆盖开放舞台与固定单舞台反例。
- **所有 `NovelWorld` 写入必须使用 UTC `Date`/ISO 时间**：禁止在 raw SQL 中再写入 SQLite 无时区 `CURRENT_TIMESTAMP`；历史旧档读取统一经 `parseWorldTimestamp` 转为 UTC，保存冲突校验在 `applyPlan.ts` 通过内容快照条件更新兼容旧档且保持真实并发 409 拦截。
- **角色生成提示词不得将 `maxTokensBudget` 设为 `0`**：凡声明了 `preferredGroups` 或调用 `renderSelectedContextBlocks` 的提示词资产，必须配置正数预算并将关键规则沉淀到 `essential_constraints`。
- **全书级规划提示词必须携带 `whole_book_direction` 必选块**：书级合约、分卷策略与分卷审查不能只靠可选块传递全书路线。必选块超预算时仍会全部放入，并挤掉后续可选块，因此新增必选内容前要按真实篇幅核算预算。单行压缩的长文本超预算时只剩标题，需要截断的长输入应保留换行。
- **区分 `ending_flavor`（结局气质）与具体结局方向（#443 P0-1）**：`bookContractInput` 不再把 `StoryMacroPlan.decomposition.ending_flavor` 塞进 `candidate.endingDirection`，仅提取故事输入中显式的「结局方向」行（`ending_flavor` 继续由 `whole_book_direction` 单独传递）。带「AI 暂定参考，非作者硬锁定」或英文 tentative 标记的结局行只留在故事原文里，不提取为明确结局方向。预览审查标签统一正名为「结局气质」。V2 工作台通过 `readDirectorWorkspace` 投影书级基础信息、只读 `roadmap`、`macroCurrentPhase` 与 `endingFlavor`，并同步纳入 `workspaceStatus` 变更指纹。`constraintEngineJson` 的生产形状是 `{ constraints, engine }`，路线在 `engine.roadmap`；读取必须走 `extractBookRoadmapFromConstraintEngineJson`（兼容旧档顶层 `roadmap`）。作品信息页的「当前阶段」：无已写章节时默认第一阶段，已有进度但预计章数为空时不高亮；有预计章数时按已写章数除以预计章数标出。`state.currentPhase` 默认是 0，正文写作不会推进它，不能当作创作进度。
- **全书目标 `BookGoal` 持久化与作者锁定安全边界（#443 P0-2 / P2）**：`Novel.bookGoalJson`（PG 与 SQLite 同步非破坏性可空列，老书为空视为未设定）作为全书目标单一持久化来源，结构见 `shared/types/director/bookGoal.ts`（`authorStatement`、`scaleLabel`、`scaleWarning` 与 7 项带 `author_locked | ai_suggested | open` 来源标注的条目）。受管提示词 `novel.director.book_goal.organize@v1` 与 `novel.director.book_ending_options@v3` 结合本书剧情与篇幅动态给出 2–4 个结局方向（禁止固定题材/格局档位模板），并附带每个方案的核心路线差异（`routeDifferenceHighlight`）与 2–4 段阶段路线预览（`stageRoadmapPreview`，向后兼容省略该字段的旧载荷）；开书面板与作品信息页均支持一键打开「多结局方案阶段路线对比」并列查看与选用，点选或微调 AI 推荐只把对应条目标成 `ai_suggested`，作者原话来源记为 `ai_suggested`，等作者自己写下结局或再锁定才变成 `author_locked`。`launch.ts` 移除写死的默认结局模板。`enforceBookGoalSourceSafety` 在作者未明确确认时不会把 AI 文案升格为 `author_locked`，并保留既有 `author_locked` 条目的原文，不接受模型改写。开书在还没有导演运行时重试，会按最新选择更新 `bookGoalJson`。`bookGoalJson` 已纳入 `materialsRevision` 变更指纹并投影至 `materials.bookGoal`。全书目标整理与结局推荐读取路线时同样走 `extractBookRoadmapFromConstraintEngineJson`，不能只认顶层 `roadmap`。工作台保存后刷新 `directorBookWorkspace`。
- **全书目标 `book_goal` 下游全链消费与分级必选块（#443 P0-3）**：由 `server/src/prompting/prompts/novel/bookGoalContext.ts` 统一格式化与构建 `book_goal` 上下文块（`id: "book_goal"`、`group: "book_goal"`、`priority: 99`、`required: true`、`allowSummary: false`），并接入 5 条下游链路与对应升版本提示词：宏观规划与单字段重写（`novel.story_macro.decomposition@v2`、`novel.story_macro.field_regeneration@v2`）、书级合约（V1/V2 均透传，`novel.director.book_contract@v4`）、分卷策略/审查/骨架（`novel.volume.strategy@v4`、`novel.volume.strategy.critique@v4`、`novel.volume.skeleton@v5`）、改书助手快照（`BookEditSnapshot.crossStageContext` + `novel.director.book_edit_agent@v4`）以及完稿终审（`finalReview/manuscript.ts` + `finalReview/inspection.ts` + `novel.director.final_inspection@v3`，同步纳入 `sourceHash` 失效计算）；同时在对应提示词 `preferredGroups` 与 `contextGroupLabels.ts` 声明 `book_goal`（非必填分组，老书无目标不报错，工作台可正常预览）。`book_goal` 与 `whole_book_direction` 明确分工：前者只放作者目标与 `author_locked` / `ai_suggested` 分级（严格省略 `open` 项，且不把 `authorStatementSource: "ai_suggested"` 升格为锁定），后者只放成长路径、结局气质与 `roadmap` 阶段路线；无 `bookGoalJson` 的老书或全留白目标不生成 `book_goal` 块，避免污染上下文或触发重算。对应上下文预算同步上调以保证与 `whole_book_direction` 并存不挤压。回归覆盖见 `server/tests/directorNext/issue443BookGoalDownstreamSqlite.test.js`。
- **全书规划一致性检查与分阶段创作红线（#443 P1-1 / P1-2）**：
  - 分卷策略审查升级至 `novel.volume.strategy.critique@v4`，增补末卷终局承担、开篇反派/开篇舞台是否被无依据拉长、各卷是否逐卷逼近终局三项 AI 语义检查（不写章数阈值，并尊重固定单舞台与克制格局），长篇结构说明同步明确为 `staged continuation toward the whole-book goal`。新增只读端点 `POST /api/director-next/novels/:novelId/book-goal/check-planning`（`server/src/app/director/bookGoal/planningCheck.ts`），对尚无 `strategyPlan` 但已有真实分卷的作品从已保存分卷派生只读策略投影；前端作品信息页提供「检查全书规划」与「让 AI 提出调整方案（转交改书助手）/ 保留当前规划」。
  - `shared/types/bookContractRedLines.ts` 定义 `{ text, scope: "whole_book" | { stageId } }` 分阶段红线结构与确定性解析/筛选工具：兼容旧纯字符串按 `whole_book` 读取，全为 `whole_book` 时沿用纯字符串数组存储，含阶段红线时存储结构化 JSON；`novel.director.book_contract@v4` 要求 AI 区分全书与阶段红线并禁止按章号写死「N 章前不得……」；`CanonicalStateService` 在传入 `chapterOrder` 时按 `roadmap` 确定性筛选，只向章节上下文注入全书红线与当前阶段红线；改书助手（`novel.director.book_edit_agent@v4`）通过 `[whole_book]` / `[stage:<stageId>]` 前缀无损读写，工作台「故事与世界」展示对应适用范围标签。回归覆盖见 `server/tests/directorNext/issue443P1PlanningCheckAndRedLinesSqlite.test.js`。
- **已有小说调整终局与版本归档（#443 P1-3）**：复用既有改书助手快照、预览与事务应用机制，不新增平行重规划流程。在 `shared/types/director/bookEditAgent.ts`、`novel.director.book_edit_agent@v4` 与 `server/src/app/director/bookEditAgent/executors/bookGoalExecutor.ts` 新增 `book_goal`（字段级乐观校验，兼容老书 `bookGoalJson = null`）与 `book_roadmap`（`beforeFingerprint` 乐观校验，保留既有 `mechanics` 与约束）操作，并在前端作品信息页「调整全书方向」提供输入新终局、可选先整理为结构化目标再一键送入改书助手生成联动影响预览的闭环。采纳应用时默认保护全部已写正文，并在同事务中归档旧版全书目标（`DirectorNextArtifact` `book_goal_revision`）、旧版发展路线（`book_roadmap_revision`）与改前分卷快照（`VolumePlanVersion` `status: "frozen"`），确保旧版本可回看。回归覆盖见 `server/tests/directorNext/issue443P1BookEditGoalOperationSqlite.test.js`。
- **全书卷级峰谷与高潮图（#443）**：在 `shared/types/director/bookPeakMap.ts` 与 `VolumeStrategyVolume` 上以零数据库迁移的可选字段形式扩展 `peakTier`（6 档语义：`buildup` 蓄力铺垫 / `minor_climax` 阶段小高潮 / `low_cost` 低谷代价 / `mid_turn` 中段大转折 / `final_climax` 终局大高潮 / `epilogue` 收束余韵）、`peakIntensity`（1–10）、`peakClimaxEvent`（一句话核心高潮事件）与 `peakSource`（`ai | user`），持久化在活跃 `VolumePlanVersion.contentJson`（通过 `PUT /api/director-next/novels/:novelId/book-goal/peak-map` 事务乐观锁保存，无策略版本但有分卷的老书自动派生基础策略版本，绝不改动已写正文；`readVolumeWorkspace` 同步兼容仅有 `strategyPlan` 尚无分卷骨架的文档）。重排分卷策略时 `mergeStrategyPlan` 保留同卷序的 `peakSource: "user"` 作者锁定项；下游形成「全书峰谷 → 分卷策略/审查/骨架（`novel.volume.strategy@v5`、`novel.volume.strategy.critique@v5`、`novel.volume.skeleton@v6`）→ 卷节奏板（`novel.volume.beat_sheet@v4`）→ 单章执行合同回报等级 `rewardLevel`（`novel.volume.chapter_task_sheet@v5`、`novel.volume.chapter_execution_contract@v6`）」三层贯通。前端主位落在「作品信息与全书目标」页与「分卷策略确认」视图（`BookPeakMapSection.tsx`），老书未保存档位时只读展示参考曲线，保存后转为正式契约。回归覆盖见 `server/tests/directorNext/issue443BookPeakMapSqlite.test.js`。
- **向后兼容旧书**：未包含 `mechanics`、`roadmap` 或 `sliceScope` 的历史小说保持只读兼容，打开页面不触发批量重算或自动改写。
- **宏观规划持久化与阶段索引契约**：
  - `StoryMacroPlan.constraintEngineJson` 是 `mechanics` 与 `roadmap` 的唯一持久化落点（无单独数据库列）；`StoryMacroPlanService.updatePlan` 未显式提交这两项时必须继承既有值，避免普通编辑或锁定/解锁字段意外清空。
  - 当故事引擎拆解不完整、无法同步重建约束引擎与 `phase_model` 时：`updatePlan` 对显式修改或清空 `mechanics`/`roadmap` 一律返回 400 `AppError`，防止新路线与旧阶段模型脱节；`decompose` 与 `regenerateField` 同步沿用既有 `constraintEngine` 而非覆写为 `null`。
  - 更新阶段路线导致阶段增删或重排时，`reconcileStateForConstraintEngine` 按旧 `currentPhase` 对应的 `stageId` 重映射索引（原阶段被移除时钳制到有效区间），同时 `formatBookRoadmapForBookEdit` 在展示端做防御性索引钳制并按阶段分配预算，确保远期阶段（含 6 阶段终局）的抉择、代价与完成依据不被截断。

## 常见故障模式

- **角色境界/能力与世界规则打架**：首先检查 `llm.jsonl` 中 `novel.character.castAuto` 的 `droppedContextBlockIds` 和 `essential_constraints` 内容，再核对 `StoryMacroPlan.constraintEngineJson` 中的 `mechanics` 是否已正确传入。
- **世界刚生成就重复调用 `storyWorldSlice.generate`**：检查 `NovelWorld.id` vs `slice.worldId`、`NovelWorld.updatedAt`（是否存在无 `Z` 本地时区漂移）以及 `storyInputDigest` 是否均通过 `buildCanonicalStoryInputDigest` 计算。
- **AI 改书保存世界观报 409**：区分真实并发修改与旧档时间格式差异；确认 `applyPlan.ts` 是否命中字段快照条件更新且同事务内无外部并发改写。
- **分卷或升级阶梯一直停留在开篇舞台**：先看宏观规划的 `roadmap` 本身是否已经扩展到终局阶段；如果路线正确，再查 `llm.jsonl` 里 `novel.director.book_contract`、`novel.volume.strategy` 的已选块，确认 `whole_book_direction` 存在且没有被截断。回归覆盖见 `server/tests/directorNext/wholeBookPlanningContext.test.js`。

## 相关模块

- `shared/types/storyMacro.ts`、`shared/types/storyWorldSlice.ts`、`shared/types/director/bookOpeningAgent.ts`、`shared/types/director/bookGoal.ts`、`shared/types/director/bookPeakMap.ts`
- `server/src/app/director/bookOpeningAgent/`（`brief.ts`、`launch.ts`、`service.ts`、`router.ts`）、`server/src/app/director/bookGoal/`（`service.ts`、`router.ts`、`planningCheck.ts`、`peakMap.ts`）
- `server/src/services/novel/storyMacro/`（`storyMacroPlanSchema.ts`、`storyMacroConstraintEngine.ts`、`storyMacroPlanPersistence.ts`、`StoryMacroPlanService.ts`）
- `server/src/services/novel/worldContext/`（`NovelWorldInstanceService.ts`、`WorldContextGateway.ts`、`novelWorldProjection.ts`）
- `server/src/services/novel/storyWorldSlice/`（`NovelWorldSliceService.ts`、`storyWorldSlicePersistence.ts`、`storyWorldSliceFormatting.ts`）
- `server/src/prompting/prompts/novel/characterPreparation.prompts.ts`、`characterPreparation.autoFallback.prompts.ts`、`characterPreparation.contextBlocks.ts`
- `server/src/app/director/bookEditAgent/`（`snapshot.ts`、`applyPlan.ts`、`executors/worldCrossStageContext.ts`）

### 编辑与检查的版本保护

峰谷图保存仅提交变更卷。每卷必须同时携带开始编辑时的展示值、卷名和是否为参考曲线。服务端按同一规则生成当前视图，逐卷比对后再执行事务内的版本校验。工作台与保存接口优先使用当前版本内的卷。版本仅有策略时，两端都从本书有效分卷行补足卷名、高潮和章节，保留原策略，读取时不写库。不同卷可以独立提交，同卷原值、锁定来源或卷名发生变化时整批拒绝。旧客户端未携带基线时需要刷新页面。

规划检查报告绑定生成前的作品、规划、资料和章节版本。任一版本变化或无法确认时保留报告供对照，重新检查后才能带入改书助手。检查结果仅用于建议，不代替改书方案采纳时的写入保护。
