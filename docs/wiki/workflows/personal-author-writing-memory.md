# 个人创作记忆与跨书偏好继承边界

## 背景

原有作者偏好（D3）规则虽然定义了 `author_long_term` 作用域，但全部持久化在挂靠单部小说的 `CreativeDecision` 表中：删除原作品会导致长期偏好随之丢失，也没有独立的个人档案管理入口、便携导入导出，且章节规划、正文写作、二稿精修、整章安全重写与统一上下文读取等链路尚未接入跨书继承。

随着个人 Agent 形态演进，作者在不同作品和不同模型之间最需要长期保留的，是属于“作者本人”的创作底色、长期雷区和审美偏好记忆，同时不能以牺牲单书隐私隔离或硬事实约束为代价。

## 决策

- **与写法引擎、反 AI 规则清晰分工，拒绝重复配置**：
  - **写法引擎**（`/style-engine`）负责可切换的文风与笔法皮肤（句式、语域、节奏、范文提取）。
  - **反 AI 规则**（`/anti-ai-rules`）负责全局 AI 腔拦截与自动改写护栏；在章节编辑与正文阅读中标记 AI 痕迹时，支持直接勾选或一键升级加入全局 `AntiAiRule`（`POST /api/anti-ai-rules/from-feedback`）。
  - **我的创作记忆**（顶部右上角滑出抽屉 + `/author-memory`）只聚焦属于作者本人的 `合作习惯 / 故事品味 / 表达偏好`（`memoryKind`），支持随时随手记一条、一键忘掉，并支持从章节编辑的「不喜欢的语言 / 反例」中剥离私密原文后一键沉淀进来。
- **单书覆盖策略同样零破坏迁移**：使用 `AppSetting` 键 `author.novelPreferencePolicy.v1:<novelId>` 保存每本书的继承策略（`default | enabled | disabled`）以及单书屏蔽清单（`mutedPersonalRuleIds`、`muteWritingIdentity`、`mutedRedLines`），无需改动数据库 Schema，SQLite 与 PostgreSQL 行为完全一致。
- **显式授权、严格隔离、永不越权**：
  - 全局默认继承 `defaultInheritForNovels` 初始为 `false`，确保既有作品与历史测试不被静默影响；作者可在左侧「资产 → 个人创作记忆」或顶部栏快捷入口（`/author-memory`）一键开启全局默认继承，或在任意作品的「作者偏好」页单独开关或屏蔽具体条目。
  - 在某本书内直接新建或从候选提示条确认 `author_long_term` 规则时，系统写入全局个人记忆并自动将当前作品的继承策略切为 `enabled`（当此前为 `default` 且全局默认关闭时），既让作者立即看到当前作品生效，又不静默影响其他作品。
  - 跨书档案严禁保存任何私密正文片段（`examples`），导出 JSON / Markdown 同样剥离 `sourceNovelId` 与 `sourceNovelTitle`。
  - 优先级严格保持：`once (5) > scene (4) > character (3) > book (2) > author_long_term (1)`，且全部个人偏好始终服从已发生事实、锁定角色设定与作者绝对禁区。

## 主动学习与待确认

- 章节手改、采纳或明确拒绝改写、选路线沿用已有偏好提炼请求。只将同书、可核对至少两条不同主动对照的本书级候选作为待确认观察。被动保留、模型自修和单次特例不作长期判断。
- 观察归原作品所有。待确认时仅保留抽象要求和来源位置，不保留前后正文及备注。确认本书偏好、存为个人记忆、否决必须竞争同一条记录。编辑页和我的记忆共享处置，不能重复确认。处置后保留去重标记。个人档案导出不包含学习记录。
- 在我的记忆确认长期偏好不修改任何继承或屏蔽开关。在书内明确选长期的原有行为保留。自动学习、保存和写作时采用是三个独立步骤。后续试写回看、反例和使用记录见[开发规划](../../plans/author-memory-learning.md)。

### 回看历史试写

- 我的记忆只列有试写的作品，作者选择后在本地从最近 32 条试写中核对至多 6 组，至少需要两道独立原题。重试按原题合并。明确盲选取已揭晓的对照，另写与重挑战需持有未撤回的精修凭据。已采纳优先，显式撤票、改票、未完成、过期、补题与失去原题的另写不参与。
- 作者先预览会用到的改前、改后片段和章节，每侧最多 320 字。原题、备注、投票理由、模型、题材、后文引证与整章均不发送。仅在明确确认后按预览绑定的规划模型执行一次私有请求，失败、取消及版本变化不自动重发。使用独立的内部快照记录请求占用和完成版本。
- 试写候选在原书内保留引用的记录和凭据校验值。确认前在事务中重查原试写和撤回记录，已变化时不写偏好。放弃记录仍可忽略。试写统计、盲选、正文与模型分配保持原样。

## 当前规则

- 所有消费作者偏好的主链路必须通过统一解析与格式化入口接入个人创作记忆：
  - 正文写作与修复：`GenerationContextAssembler`（`resolveEffectiveAuthorPreferences` + `formatResolvedAuthorPreferencesForPrompt`）
  - 章节规划：`planner/chapter/prepare.ts`（`mergePersonalMemoryIntoResolvedStack` + `formatResolvedAuthorPreferencesForPrompt`）
  - 二稿审改：`secondDraftAuthorPreferences.ts`
  - 整章安全重写：`SafeChapterRewriteAiService.ts`
  - 统一上下文读取：`authorPreferencesReader.ts`
- 所有面向作者的 AI 开书与协作对话入口必须通过统一格式化入口 `assistantAuthorMemory.ts` 接入个人记忆（仅作默认参考，严格服从本轮新要求、已锁定全书目标与已写正文硬事实）：
  - **AI 对话开书**（`bookOpeningAgent/service.ts` + `bookOpeningAgent.prompt.ts` v2/v3）：在 `defaultInheritForNovels === true` 时带入 `合作习惯 / 故事品味 / 表达偏好`；首轮未定题材时对题材限定项显式标注适用题材，确定题材后过滤不匹配项。
  - **建书前试写**（`bookOpeningAgent/trial.ts` + `bookOpeningTrialScene.prompt.ts`）：仅带入 `故事品味 / 表达偏好`（跳过纯聊天合作习惯）。
  - **AI 改书助手**（`bookEditAgent/service.ts` + `bookEditAgent.prompt.ts`）与 **V2 阶段评审/精修/完稿讨论**（`ReviewConversation.ts` → 角色阵容、分卷大纲、章节任务、正文审阅与完稿检查对话）：按 `resolveNovelAssistantAuthorMemoryText` 读取本书生效偏好与个人记忆，严格尊重单书继承开关与屏蔽清单。
  - **独立大纲工作台对话**（`OutlineWorkbenchConversation.ts` + `localReview.ts`）：已绑定小说时按本书策略读取，未绑定小说时按全局默认开关读取。
  - **创作中枢与通用 AI 对话**（`answerComposer.ts`、`novelSetupGuidanceComposer.ts`、`novelSetupIdeationComposer.ts`、`routes/chat.ts`）：通过 `resolveOptionalAssistantAuthorMemoryForContext` 接入，绑定小说走本书策略，全局对话走默认开关。
- 按题材标签匹配规则：个人规则的 `genreTags` 为空（或含 `通用` / `all`）时对所有作品生效；非空时按作品题材名称大小写不敏感匹配，未匹配的规则不会注入该作品，并在书内面板明确标示“题材未匹配”。
- 新增或修改个人创作记忆的 HTTP 接口必须通过 `shared/types/novel/authorPersonalization.ts` 的 Zod Schema 校验，且所有面向用户的提示均提供 1:1 中英双语词条或 `uiMessage`。

## 示例

- **推荐做法**：作者在《悬疑甲》中反复把直白心理描写改成动作细节，在提示条中选择「跨书长期偏好（个人记忆）」保存；随后删除旧草稿或改用新模型开新书时，个人记忆依旧完整保留，并可导出为 JSON/Markdown 备份。
- **禁止做法**：将单部作品的原文修改前后例句写入全局个人记忆或导出文件；在未经作者开启全局默认继承或单书继承时，静默把一本书的偏好注入另一本书。

## 失败模式

- **个人规则在不同题材间互相打架**：写甜宠时套用了硬核悬疑的冷峻偏好。排查与处理：给特定题材偏好打上题材标签（如 `悬疑`），或在目标作品的「作者偏好 → 本书继承的个人创作记忆」中单独屏蔽该条规则，无需删除全局档案。
- **外部测试或静态渲染未包 Router 导致报错**：在 `AuthorPreferenceSection` 渲染跳转设置页链接时，若直接使用 `react-router-dom` 的 `<Link>` 会在无 `<Router>` 的单测中崩溃。必须通过 `useInRouterContext()` 在无 Router 时退回原生 `<a href>`。

## 相关模块

- `shared/types/novel/authorPersonalization.ts`
- `server/src/services/novel/personalization/personalAuthorMemoryStore.ts`
- `server/src/services/novel/personalization/assistantAuthorMemory.ts`
- `server/src/services/novel/personalization/AuthorPersonalizationService.ts`
- `server/src/services/novel/personalization/authorPreferenceManagement.ts`
- `server/src/routes/authorMemory.ts`
- `server/src/routes/styleEngine.ts`（`POST /api/anti-ai-rules/from-feedback`）
- `server/src/modules/novel/production/http/novelV1PreferenceRoutes.ts`
- `client/src/pages/authorMemory/AuthorMemoryDrawer.tsx`
- `client/src/pages/authorMemory/AuthorMemoryStream.tsx`
- `client/src/pages/authorMemory/AuthorMemoryPage.tsx`
- `client/src/pages/directorNext/workspace/editing/BookFeedbackRulesDrawer.tsx`
- `client/src/pages/directorNext/workspace/studio/AuthorPersonalMemoryPanel.tsx`
- `client/src/pages/directorNext/workspace/studio/AuthorPreferenceSection.tsx`

## 来源文档

- v1.0 开发计划（D3 方向）：`../../plans/v1.0-development-plan.md`

## 并发写入和原样恢复

个人档案与单书继承策略独立保存。写入时用本次读取的原始值做条件更新，首次创建依靠唯一键。已有内容无法解析时拒绝写入。

- 编辑规则时固定打开表单时的 `updatedAt`，PATCH 必须携带 `expectedUpdatedAt`。后台刷新不能替换编辑基准。服务端校验单条规则版本，冲突返回 409，客户端保留未提交内容。每次改写同一规则都要推进版本，包括同一毫秒内的更新、创建时合并和覆盖恢复。
- 编辑不得制造新的同维度、标题和正文重复项。覆盖恢复时单条匹配复用本机 ID。历史重复项按完整导出字段逐条核对，每个本机 ID 只用一次。无法一一对应时在写入前中止，避免错配单书屏蔽。导出仍排除本机 ID、源书信息和原文。
- 合并导入分别统计偏好与长期雷区的新增、重复和超限数量。雷区去重后最多保留 20 条，计数须和持久化结果一致。
