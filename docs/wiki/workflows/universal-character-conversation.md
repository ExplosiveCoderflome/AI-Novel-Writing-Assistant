# 通用角色主体与跨来源角色对话

## Background

项目中的小说角色、基础角色库和拆书角色都需要被作者理解与交谈，但它们的事实来源不同。若为每一种角色单独实现聊天、上下文和记忆，角色能力会重复扩张；若把它们强行合并为同一份正史资料，又会让原文证据、跨书模板和小说运行状态互相污染。

## Decision

角色对话统一通过 `CharacterSubjectRef` 与 `CharacterSubjectProjection` 接入，统一的是交互协议，不是领域事实表。每个来源 Adapter 负责把已授权的来源资料投影为身份、当前语境、硬边界、主观状态、证据和交互策略；会话模块不直接把不同来源的数据混写。

| 主体来源 | 交互策略 | 可以影响的范围 |
| --- | --- | --- |
| 小说角色 | `novel_influence` | 作者确认后，作为有限章节窗口内的软性正文引导。 |
| 基础角色库 | `read_only` | 仅帮助理解稳定人格；不修改模板或任何小说。 |
| 拆书角色 | `evidence_interview` | 仅帮助理解原文人物；不修改原文、拆书结论或小说正文。 |

`drama_character` 保留为协议扩展位，在没有明确项目上下文和写入边界前不开放入口。

## Current Rule

- 通用会话记录角色主体引用、作用域、来源快照、交互策略、章节锚点、回合证据与不确定性说明。
- 拆书角色必须选择章节锚点；只允许读取带章节编号且不晚于该锚点的证据。证据不足时角色应说明无法确认，不得补写原作秘密、动机或后续情节。
- 拆书角色的外形快照属于逐章原文证据：当基础角色档案缺少可靠章节锚点时，可作为访谈的锚点与证据来源；快照必须带证据，不能仅凭生成图片或摘要进入访谈。
- 对话回合证据的 `chapterOrder` 只可使用来源中明确存在的正整数章节号。基础角色库等无章节来源必须使用 `null` 或省略该字段；结构修复会继承该 PromptAsset 的证据规则，不能把 `0` 修成虚构章节。
- 基础角色与拆书角色的会话历史可以保存，但对话本身不构成模板更新、角色同步或状态提案。
- 小说角色沿用既有的影响确认、正文注入和 `artifact_delta` 承接链。其他主体不得生成 `influenceDraft`。
- 小说内角色对话采用**两段式分离架构**（`CharacterDialogueService.sendTurn`）：
  1. **纯角色扮演回复**（`character.conversation.reply@v1`，默认温度 `0.8`）：只输出 `{ characterReply, uncertainty }`，禁止在同一次生成里混入导演分析表、原始 `storyMacroPlan` JSON 或未来关系规划（`nextTurnPoint`、`relationshipMainline`）；对话历史按最新时间倒序取近期完整轮次再按确定性时间/角色顺序还原（避免长对话截断最新轮次）；通过 `voiceContext.ts` 注入题材年代底色、角色嗓音质感、本书 `StyleBindingService` 语感与去 AI 味规则，并从章节后置 AI 抽取（`characterMindDeltas.spokenQuotes` → `CharacterMindSnapshot.evidenceJson`）读取经当前章节正文逐字核验的本人对白样例（禁止按名字邻近正则猜说话人，正文被改写或删除后旧样例自动失效）。
  2. **先保存回复、再独立评估影响**（`character.conversation.influence@v1`，低温 `0.25`）：先落库本轮作者与角色消息（显式错开时间戳并记录精确 `characterTurn.id`，并发轮次按精确 ID 关联回复与 `uncertainty`，严禁取会话 `.at(-1)`），再由独立评估器用互斥 Schema（`shouldSuggest` 为真必带 `influenceDraft`、为假必为 `null`）给出三态结果 `influenceAssessmentStatus`（`suggested` / `none` / `failed`）。评估失败不丢失已保存回复，普通闲聊返回 `none` 且 `influence: null`，绝不把上一轮旧草稿冒充为本轮新建议。
  3. **只读不改时间戳、全量待处理查询与精确 ID 并发保护**：通用会话镜像（`mirrorLegacySession`）只同步尚未建立关联的 `CharacterDialogueInfluence` 行，普通读取绝不改动已有建议的 `updatedAt`；`pendingInfluences` 独立全量查询 `status = "draft"`，不受历史记录条数限制；前端在勾选替换冲突时快照当时确认的冲突 ID 集合（冲突列表刷新变化时自动取消勾选要求重确认），服务端在事务内使用原子条件更新并仅替换已确认的冲突 ID；旧工作台与 V2 统一语义：`draft` 走激活/忽略，`active` 走显式撤回（`withdraw`），禁止无 ID 忽略。
- V2 导演台角色抽屉将「角色档案 / 和角色聊聊 / 调整后续状态」收口为同一入口。小说角色尚未生成独立思路快照或尚未开写第 1 章时，允许按已确认设定与最新正史局面交谈；确认对话影响前必须执行作用域预检（`checkCharacterDialogueInfluenceScope`）：
  - 核对目标章节范围是否已过期、是否与已有 `active` 影响重叠（重叠时要求作者明确确认替换）；
  - 基于 `readChapterAppearancePlans` 核对目标章段是否安排了该角色出场：若未安排出场，明确提示并引导作者调整至下次出场窗口或转交 AI 改书助手调整章纲，避免因 `GenerationContextAssembler` 仅按参与角色注入而静默失效；
  - 已激活（`active`）但尚未体现的影响允许作者随时撤回，且不改动已写正文；已体现（`applied`）的影响在 V2 章末变化报告（`readChapterChangeReport`，零额外模型调用）中随原文证据回显，并支持定位到对应段落。
- 同名角色不自动视为同一角色；跨书、角色库和拆书来源的会话记忆必须按主体作用域隔离。
- 旧小说角色对话会话通过幂等镜像映射到通用会话，保留原记录和影响链，迁移不删除历史表。

## Failure Modes

- 把拆书角色的推断写回原文或新小说正史，会破坏来源边界。
- 让基础角色对话自动更新模板，会把一次探索误当成稳定设定。
- 让拆书角色使用锚点后的证据，会向作者泄露后续剧情。
- 让非小说主体的对话进入 writer 上下文，会把研究与模板资料污染当前章节。
- 按角色姓名共享会话或记忆，会误合并不同作品中的同名人物。

## Related Modules

- `server/src/services/characterConversation/`
- `server/src/prompting/prompts/character/characterConversation.prompts.ts`
- `server/src/services/novel/characterDialogue/`
- `server/src/services/bookAnalysis/bookAnalysisCharacter/`
- `client/src/components/characterConversation/`

## Source Documents

- [角色对话层：以角色主体性承接作者意图](./character-dialogue-layer.md)
- [拆书工作流](./book-analysis-workflow.md)
- [叙事引擎工作台长期蓝图](../product/narrative-engine-studio.md)
