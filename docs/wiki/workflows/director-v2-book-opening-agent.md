# V2 导演对话式开书向导（Book Opening Agent）

## Background

本项目的首要用户是零基础写作新手，往往脑海里只有一句模糊想法，难以一开始就填完题材分类、推进模式、卷数规模和候选方向对比表单。与此同时，旧版 Creative Hub 不再承担 V2 小说生产入口，需要一个原生接入 V2 自动导演的对话式从零开书入口，让新手通过 2～4 轮自然对话就能沉淀出可一键立项的完整开书方案，并直接进入 `/lab/director/:novelId`。

## Decision

1. **独立对话开书模块**：在 `server/src/app/director/bookOpeningAgent/` 建立清晰归属的后端模块，复用 `AgentConversationStore`、`agentReplyLive`、`streamAgentReply` 与 `streamStructuredPrompt`，无需新增数据库表或破坏性迁移。
2. **双栏渐进式方案沉淀**：前端路由 `/novels/opening-chat` 采用左侧流式对话 + 右侧「实时开书方案」的双栏低边框布局。模型每轮按 `replyText -> quickReplies -> brief -> readyToLaunch -> missingNotes` 顺序输出，前端实时流式展示回复与思考过程，并在每轮完成后渐进合并并刷新右侧方案卡。
3. **严格复用 V2 正式立项入口**：点击「就按这个开书，进入导演台」时，后端通过 `buildOpeningConfirmRequest` 将收敛后的 `BookOpeningBrief` 与用户最终确认的书名、章数、语言、世界观策略和运行模式映射为 `DirectorConfirmRequest`，直接调用 `launchNewDirectorBook(confirmRequest, sessionId, "original_opening")`，创建 `directorVersion = "v2"` 作品并启动 `open_run`。

## Current Rule

- **失败提示**：开书对话遇到已识别的模型服务错误，失败轮同时保存可读提示和受控的 `errorUiMessage`，界面按显示语言渲染。失败轮的元数据不构成开书方案，不参与历史对话组装。没有描述符的旧记录保留原提示。
- **会话作用域与持久化**：每场对话使用 `scopeKey = JSON.stringify(["director-book-opening", sessionId])` 存入 `AgentConversationTurn`。`listSessions` 先通过前缀 `groupBy` 按最近活跃时间选取最近 30 个会话（`BOOK_OPENING_LIST_SESSIONS_LIMIT = 30`，自 v0.9.11 的 15 个上限扩展以适配多会话管理），再完整统计这批会话的轮次，避免长会话挤掉近期会话或轮次计数偏小。
- **入口恢复与会话隔离**：裸 `/novels/opening-chat` 在最近会话读取结束后恢复最近未立项对话；没有可恢复会话时创建新身份。参考开书与灵感直达（`?inspire=1`）必须使用新的会话身份。身份在进入时写入 URL，保留参考 ID 与贴近方式，不等首次发送。方案面板只读当前会话；其他会话的方案只能通过显式导航查看，不能把其内容借给当前会话立项。
- **开场 AI 灵感接入**：新会话空态区保留 3 条零等待静态示例，同时复用 `/novels/director/idea-inspirations`（`novel.director.idea_inspiration@v3`）提供 5 角度 AI 灵感生成与换一批，支持单点直接发给开书助手或先填入输入框微调；开书首页「直接给我几个想法」改为携带 `inspire=1`、`writingLanguage` 与已选题材/推进方式/参考书跳转至新会话并自动触发生成（触发后从 URL 移除 `inspire` 避免刷新重复调用）。
- **流结束与持久化顺序**：方案合并与轮次提交在 `agentReplyLive.during` 的完整回调内完成，`AgentConversationStore.startReply` 等待回调或失败状态保存后才发送终帧。`during` 自身只负责流内容采集与订阅清理，并不发送 `done`。终帧触发的读取必须能看到已提交方案或已保存失败状态；不能把模型停止输出当作业务提交完成。用延迟提交与提交失败场景验证这个合同。
- **短篇与长篇边界**：AI 通过结构化 `narrativeForm` 判断作品形态，不使用关键词兜底。短篇方案没有长篇章数、每章目标字数和前 30 章承诺，由右侧入口携带故事方向、作者约束、创作语言与参考拆书转到短篇创作，服务端拒绝将其立项为 V2 长篇。长篇的方案、确认输入和最终请求统一使用至少 12 章；读取旧的 10/11 章会话时只规范章数，保留对话与方案。
- **书级每章目标字数约束（#425）**：长篇开书对话与右侧方案面板支持设置 `defaultChapterLength`（500–10000 字），立项时写入 `Novel.defaultChapterLength` 并随 `open_run` 的 `launchInput` 透传（在导演台「更多写作设置 → 作品设置」也可随时修改并在 `beforeOpen` 事务内持久化）。章节边界与执行合同生成时，以「单章已手改的 `targetWordCount` > 书级 `defaultChapterLength`」为锚点，通过 `constrainChapterTargetWordCount` 将模型产出的章节字数收束在 ±15% 区间并按比例缩放 `sceneCards`；写作上下文装配（`GenerationContextAssembler`）在单章无目标字数时同样回退到 `novel.defaultChapterLength`，保证后续规划、写作与验收共用同一篇幅口径而不覆盖作者单独定制的单章字数。
- **短篇参考方式承接**：分流链接显式传递 `referenceClosenessMode`，短篇入口将其保存为参考选择的 `closenessMode`，进入任务与确认后的参考快照。不能用未消费的 `referenceMode=adaptation` 代替贴近方式，也不能只靠故事摘要传递作者的明确选择。
- **渐进合并与目录白名单校验**：`mergeBookOpeningBrief` 在每轮只覆盖模型新产出的非空字段，保留前几轮已敲定的内容；`genreId` 与 `primaryStoryModeId` 必须严格匹配数据库真实 `NovelGenre` / `NovelStoryMode` 目录（允许按名称回退匹配真实 ID，拒绝编造 ID）。
- **宽松解析与严格落盘的收束边界**：`streamStructuredPrompt` 在结构化输出解析阶段通过 `relaxGeneratedContentSchema` 放宽字符串长度限制，因此模型可能合法返回超过 `BOOK_OPENING_FIELD_LIMITS` 的字段（尤其是参考承接方案 `referenceCarryoverSummary`、定位 `positioning` 或 `quickReplies` / `missingNotes`）。`mergeBookOpeningBrief` 与 `buildOpeningTurnPayload` 必须在调用严格 Schema 校验前按共享常量 `BOOK_OPENING_FIELD_LIMITS` 截断文本并清理空项，避免单字段超长导致整轮成功输出被判失败或落盘后无法被 `parseOpeningTurnPayload` 读取；不直接放宽共享 Schema 上限，防止超长文本流入下游导演立项输入。
- **失败原因可定位**：对话轮次异常失败时，服务端必须记录日志并通过 `formatBookOpeningTurnFailure` 将真实原因（含字段超限/格式校验错误或运行时报错摘要）写入失败轮次的 `replyText`，前端在 `status === "failed"` 时只在错误提示区展示一次，不与正文区重复渲染。
- 上游模型错误和本机 Agent 错误随失败轮次保留 `errorUiMessage`。本机错误只保存 `settingsPages:localAgents.errors.*` 下的受控提示，登录状态、积分不足、限流和不完整回复的处理入口见[模型兼容性](../prompts/model-compatibility.md)。禁止保存 CLI 的原始输出或自动重发消息。
- **防重复立项**：成功立项后，`launchedNovelId` 与 `launchedTitle` 会写回最新已完成轮次的 `resultPayloadJson`；若再次触发同一会话的 `launch`，直接返回已创建小说路由 `/lab/director/:novelId`。
- **立项重试补存承接合同**。小说已创建且合同字段为空时，重试可在首个导演任务启动前补存仍匹配拆书和贴近方式的已采用合同。启动时校验开书输入和小说使用同一份合同。已保存的合同和已创建的导演任务快照继续沿用。
- **确认承接合同恢复**。确认请求显式提供的承接合同优先；请求省略时，只从任务 Seed 恢复结构合法、已采用且与当前续写/参考拆书来源匹配的合同。贴近方式沿用合同，显式不一致按共享合同校验拒绝。未采用或来源不匹配的 Seed 合同不能进入 V2 小说或运行输入。
- **立项前隔离试写一场戏（T14 + T15）**：在正式创建小说前，作者可在开书向导右侧打开「立项前试写一场戏」弹窗，基于当前已成型方案试写 300–600 字关键场景，自由切换叙事视角（第一人称 / 第三人称限知 / 第三人称全知）、叙事节奏（快节奏强钩子 / 稳健均衡 / 慢热重氛围）、目标篇幅、语气微调与指定开场切入。试写记录独立存储在 `AgentConversationTurn` 的 `scopeKey = JSON.stringify(["director-book-opening-trial", sessionId])`（与主对话前缀 `["director-book-opening",` 严格隔离，绝不混入 `listSessions`，绝不写入 `Novel`、`Chapter`、`Character`、`NovelWorkflowTask` 或 `DirectorNextRun`），支持保留最近 5 版（保护已采用版本）、双版并排对比、单版删除与一键清空。采用某版试写后，仅将该版的视角、节奏、语气与写作定调摘要作为指南注入 `buildOpeningConfirmRequest`（长篇 `styleTone` + `idea`）与短篇分流链接，绝不将试写样段硬写成正式第 1 章正文；立项后禁止继续在该会话新增试写或变更采用状态。试写 Prompt 统一注册为 `novel.director.book_opening_trial_scene@v1`（`prose` 字段首位输出，配合 `AgentReplyLive` 实时流式展示）。
- **Prompt 契约**：`novel.director.book_opening_agent@v2` 必须保持纯 JSON-Schema 可序列化（可选字段统一 `.nullable().optional()`，禁止 `z.preprocess`），配置 `repairPolicy` 防止结构化修复清空 `brief` 或 `quickReplies`，并在 `promptAssetLoaderEntries.ts` 注册。
- **历史压缩与增量方案 Prompt（#590 / #591）**：
  - 历史压缩（`buildBookOpeningHistory`，#590）：仅保留最近 4 轮已完成对话的完整问答（助手回复上限 600 字），更早已完成轮次仅保留作者需求（上限 200 字），总字符预算 6,000 字且绝不截断最新一轮作者诉求；发送消息时直接复用 `existingRows`，避免同轮次重复查询历史。
  - 增量方案 Prompt（`novel.director.book_opening_agent@v3`，#591）：与 `v2` 并行注册在 `promptAssetLoaderEntries.ts` 与创作流示例库，通过 `BOOK_OPENING_PROMPT_VERSION=v3` 切换（默认仍为 `v2`）。`v3` 要求模型仅输出本轮新增或修改的 `brief` 补丁字段（未变化字段省略 = 保持上一轮值），继续由 `mergeBookOpeningBrief` 安全合并进完整方案。
- **可选参考拆书仿写模式（Opt-in）**：
  - 正常原创开书不绑定参考拆书；前端可以显式传 `referenceBookAnalysisId: null`。服务端清空参考元数据，纯原创 Prompt 不注入参考材料。
  - 当挂载已成功的 `BookAnalysis` 时，支持两种结构化贴近方式：`same_genre_skeleton`（同题仿写，默认：锁定同题材赛道与主线阶段骨架，替换人物、世界观与专名）与 `structure_only`（结构借鉴：只学习节奏、钩子与写法）。
  - `referenceBookAnalysisId` 与 `referenceBookTitle` 必须由服务端从已成功的 `BookAnalysis` 记录核验后写入，禁止信任模型编造 ID；用户取消挂载时显式传 `null` 清空参考状态。
  - 发消息与立项复用 `reference.ts` 的解析边界：字段缺省沿用已保存选择，`null` 或空值解除绑定；显式选择不存在或未完成的拆书时拒绝请求，不能静默沿用旧作品。解绑或切换作品、贴近方式后清空旧承接说明，防止旧参考计划污染新输入。
  - 前端按会话 ID 隔离组件状态。未提交的参考选择优先于服务器旧方案；消息请求与立项请求必须传递同一选择。只有本页提交的新轮次成功完成后，才交回已保存方案作为选择来源，以接收 AI 对贴近方式的结构化调整。历史切换不能继承前一会话的选择或解绑标记。
  - V2 对话开书直接立项，参考选择保存在会话方案，并通过 `NovelReferenceService.buildV2OpeningReferenceBlock` 固定进运行的 `launchInput.storyInput`；不能从小说缺少独立模式字段推断为同题仿写。表单向导则同时传递已采用承接方案与参考方式。
  - 旧候选流程的 HTTP 输入、任务快照和恢复请求必须完整传递参考 ID、小节、贴近方式与已采用方案；资源推荐、首次生成、换一轮和定向修正使用 `director/reference` 的统一上下文。`structure_only` 不施加原书题材锁定；切换方式后不能采用其他方式的旧承接方案。
  - 候选阶段的参考方案在确认立项前仍可编辑：只有显式采用方案的 bootstrap 请求可以更新已采用方案与贴近方式，服务端从方案推导方式并将二者原子保存，不能通过放宽所有初始化请求的不可变校验来实现。保存必须比较读取时的快照并要求任务尚未绑定小说，避免并发确认或更新被覆盖。任务一旦保存 `directorInput` 或绑定 `novelId`，这组启动字段即冻结；普通候选生成、细化和重试只能沿用匹配的已保存方案，旧请求不得恢复旧选择。

## Failure Modes

- **Schema 无法被 `toJSONSchema` 序列化**：会破坏结构化修复链路；单测 `bookOpeningAgent.test.js` 已锁定 `toJSONSchema(bookOpeningAgentOutputSchema)`。
- **模型编造题材或推进模式 ID**：若直接透传给 `createNovel` 会触发外键错误；`mergeBookOpeningBrief` 会将不在目录中的 ID 置空，同时保留自然语言名称供开书描述使用。
- **方案尚缺核心字段时误触开书**：前后端双端校验 `workingTitle` 与 `logline` 非空后才允许启动立项。
- **参考条与立项结果不一致**：先比较发送与立项请求中的显式参考字段，再检查已保存会话和 `reference.ts` 的解析结果；不要通过清空历史对话或重置数据库掩盖状态问题。
- **切换参考方式后报启动契约不可变**：检查显式采用入口是否选择了候选参考更新选项、方案与贴近方式是否一起保存，以及任务是否确已确认。回归必须在同一任务上连续执行初始化、采用新方案和再次初始化，单独验证快照序列化无法覆盖这条路径。
- **AI 实况显示完整 JSON 却反复判失败且右侧无方案（#401）**：属于结构化解析放宽长度后被本地严格 Schema 拒绝的典型症状；`mergeBookOpeningBrief` / `buildOpeningTurnPayload` 已统一按 `BOOK_OPENING_FIELD_LIMITS` 收束并在失败路径保留真实报错原因。

## Related Modules

- 共享契约：`shared/types/director/bookOpeningAgent.ts`
- Prompt 资产：`server/src/prompting/prompts/novel/director/bookOpeningAgent.prompt.ts`、`server/src/prompting/prompts/novel/director/bookOpeningTrialScene.prompt.ts`
- 后端模块：`server/src/app/director/bookOpeningAgent/`（`brief.ts`、`reference.ts`、`trial.ts`、`launch.ts`、`service.ts`、`router.ts`、`index.ts`）
- V2 立项适配器：`server/src/app/director/newBook.ts`
- 前端页面：`client/src/pages/directorNext/openingAgent/`（`BookOpeningAgentPage.tsx`、`BookOpeningBriefPanel.tsx`、`BookOpeningTrialDialog.tsx`）
- 入口链接：`client/src/pages/novels/autoDirector/StageIdea.tsx`、`client/src/pages/home/components/HomeNextActionPanel.tsx`
- 单元测试：`server/tests/directorNext/bookOpeningAgent.test.js`、`server/tests/directorNext/bookOpeningTrialSceneSqlite.test.js`、`client/tests/bookOpeningTrialScene.test.js`

## 手动创建与续写交接的维护边界

- 手动创建与导演开书共享小说创建白名单。具体目标平台的兼容校验和画像快照在写入小说前完成，平台、画像版本和快照随小说原子保存。画像读取失败时保留草稿并返回失败，不留下缺失平台的已建作品。已关联作品的手动任务重放只返回原作品，不再更换平台或重新推荐资源。
- 自动导演 V2 的 `original_opening` 新建（包括续写开书）将目标平台交给共享小说创建能力。重放既有小说时保留已有快照；仅在快照缺失且已有明确平台选择时补齐平台、画像版本和快照。创作室交接不经过这段补写逻辑。
- 目标平台切换守卫只豁免手动创建的待确认状态。所有通道的排队和运行状态、其他通道的待确认状态仍阻止切换。不要通过修改手动任务终态绕过守卫。
- 创建请求中的厂商、模型、温度和入口只用于资源推荐与用量归因，不属于小说持久化字段。旧调用方未指定模型时继续使用现有 planner 路由，温度继续遵守推荐服务的上限。
- 续写规划从保存的来源构建有界事实摘要。宏观规划和字段重生成必须实际读取来源，世界、角色与卷规划还需检查已有宏观规划、书级合同和阶段上下文，不能只靠简介或格式化函数测试证明承接。原创且未绑定参考的全自动写作路径不新增续写内容。
- 可预期的创建资源与续写来源校验使用明确的 AppError 状态和逐项中英文提示。通用描述不能覆盖具体失败原因，未知错误和上游模型错误仍沿用全局错误处理。
