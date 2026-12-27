# 角色对话层：以角色主体性承接作者意图

## Background

作者创作时需要的不是一组“让角色执行 A/B/C”的选项，而是能与角色直接交谈、试探其真实立场的空间。多选提案会把角色降格为剧情配置项：作者替角色选完行为，角色的欲望、恐惧、误判和反抗便失去作用。

角色对话层把交流保留为自然语言对话，并将角色思路线作为回应的主观依据。它服务创作，不是泛聊天，也不是写入正史的快捷编辑器。

小说角色对话属于项目级通用角色对话协议中的 `novel_influence` 主体；基础角色库和拆书角色复用会话体验，但分别按只读与原文证据边界运行，详见[通用角色主体与跨来源角色对话](./universal-character-conversation.md)。

## Decision

每个角色维护独立的 `CharacterDialogueSession` 与回合记录。作者可以自然说话、追问、劝说或质疑；角色以自身身份回应，可以拒绝、误解、隐瞒、反问或保持沉默。作者消息不是事实，更不是必须执行的剧情命令。

一次对话回合最多沉淀一条 `CharacterDialogueInfluence` 草稿。它描述这段交流后角色可能形成、强化或松动的主观行动倾向。作者可一键选择“带入后续创作”，但不需要在多个 AI 选项中挑选。未确认的草稿不会进入正文上下文。

## Current Rule

| 内容 | 边界 |
| --- | --- |
| 角色对话 | 非正史创作过程；受角色思路线、硬事实、关系、资源和信息边界约束。 |
| 对话影响 | 作者确认后的有限章节软引导；不覆盖 `character_hard_facts`。 |
| 正史事实 | 只能由既有章节生产和状态链确认；对话不能直接修改。 |

激活的影响默认从下一未完成章节起覆盖三章。相同角色的重叠有效影响只保留最新一条，旧影响标记为 `superseded`。正文未承接时保留到窗口结束，再标记为 `expired`；这些状态绝不阻塞章节、自动导演或全书重规划。

导入原稿以当前启用目录和显示顺序为准。默认范围、出场检查、确认与过期处理共享同一份章节进度。停用或归档记录即使保留了正文和较大的原章号，也不能推进影响范围。原稿目录读取异常时停止本次处理，保留原状态，近期事件也不再从全书章节表补读。仅在确认没有原稿项目时读取普通章节。

### 回复与影响评估拆分、重试及分级路由

- **回复优先落盘与独立重试**：`CharacterDialogueService.sendTurn` 先保存作者与角色回合，再执行独立的结构化影响评估（`character.conversation.influence`）。评估失败或超时不破坏已保存的对话记录；作者可通过 `POST /api/character-conversations/sessions/:sessionId/influence/retry` 对指定回合单独重试评估，不重复发送或改写原对话，同一角色回复回合按 `sourceCharacterTurnId` 去重。带 `asOfChapter` 的历史对话在发送回合、影响评估重试和 HTTP 入参中都必须继续传递该截止章；历史模式下不得回退最新角色卡的身份、阵营、立场、性格，也不得用当前角色名渲染关系，缺失时写明历史缺口。
- **AI 结构化过滤与分级**：由 Prompt 语义判断日常闲聊、明确否定或意图模糊（返回 `shouldSuggest=false`），禁止用关键词规则替代。需要沉淀影响时输出 `impactTier`：
  - `short_term`：短期章节窗口行为/情绪/张力软提示，按窗口激活并进入后续章节上下文；
  - `medium_term`：附带中期关系重点（`mediumTermRelationFocus`）与阶段目标（`mediumTermStageGoal`），提示作者按需同步角色动态或分卷规划；
  - `long_term`：涉及路线、世界观或结局转向时生成 `longTermBookEditPrompt`，引导转交 AI 改书助手先预览跨阶段影响再决定是否修改。
- **回合溯源与未体现原因**：新建影响草稿在 `evidenceJson` 中向后兼容编码 `sourceAuthorTurnId`、`sourceCharacterTurnId`、`sourceAuthorQuote`、`sourceCharacterQuote` 与分级元信息（零数据库破坏性迁移）。章节后置回填若判定 `defer`（暂未体现），在 `resolutionEvidenceJson` 写入 `unappliedReason` 与 `deferredChapterOrder` 并保持 `status = "active"`，在「本章变化」面板如实展示来源摘录、激活时间与未体现原因，永不阻断生产或重规划。

## Chapter Contract

`GenerationContextPackage.characterDialogueGuidances` 只注入同时满足以下条件的影响：已激活、章节序号在窗口内、目标角色真实参与本章。writer 必须把它理解为“作者与角色对话后确认的软性行为倾向”，而非客观事实或剧情命令。

章节后置承接只归属 `novel.chapter.artifact_delta.extract@v1`。它输出 `characterDialogueInfluenceResolutions`，由 `ChapterArtifactDeltaService` 校验影响 ID、状态和窗口后标记 `applied` 并记录正文证据；判定 `defer` 时记录 `unappliedReason` 供作者回看。不得为角色对话增加第二条章节后置 LLM 链路。

### 原句对白校验、跨链路复用与版本指纹边界

为了在不引入额外数据库迁移的前提下防止正文改稿（例如把说话人从角色 A 改成角色 B，含跨段说话人归属）导致角色声线样本张冠李戴，`CharacterMindSnapshot.evidenceJson` 中的已归属原句按以下契约持久化与消费：

- **持久化格式**：`chapterArtifactDelta` 提取 `spokenQuotes` 时支持字符串及 `{ quote, attributionExcerpt }` 结构（由 AI 标明说话人归属所依据的逐字正文短句）；`voiceContext.encodeAttributedVoiceQuote` 编码为 `原句对白：「...」[v:<hash>]`（纯 JS 64 位 FNV-1a，无数据库迁移）。若 AI 提供了 `attributionExcerpt`，仅精确锚定该归属摘录实际命中的段落（同段 `[v:<h>]`、前段 `[v:<h>-p<prev>]`、后段 `[v:<h>-n<next>]` 或双向 `[v:<h>-b<prev>-<next>]`），未在正文相邻范围内核实到该摘录则 fail-closed 跳过；未提供 `attributionExcerpt` 时，含段内叙述/说话人的段落仅锚定本段，整段纯对白保守锚定紧邻前后段。
- **失效策略（fail-closed）与立即复验**：`CharacterDialogueService.loadVerifiedVoiceSamples` 仅采信与当前章节正文对应锚定指纹一致的原句；说话人归属段或对白改动后立即跳过并等待后续 AI 结构化重提归属（绝不用姓名邻近正则猜测说话人），修改未锚定的无关段落则保持有效。对历史无 `[v:...]` 标签的旧快照，若 `sourceChapter.humanEditedAt > snapshot.updatedAt` 同样保守跳过。此外，在手动编辑保存正文（`ManualChapterStore`）和版本快照恢复（`novelSnapshotRestoreService`）后会立即触发 `reverifyChapterVoiceSamples`，主动剔除已失效的声线原句（保留普通思路证据）并把受影响章节纳入同步提醒。
- **跨链路复用与剥离边界**：`[v:...]` 仅是内部校验标记。所有读消费端（`CharacterMindService`、`GenerationContextAssembler`、`CharacterInfluenceService`、`CharacterConversationService`）在读取 `CharacterMindSnapshot.evidenceJson` 供前端展示或注入 LLM 提示词前，都必须通过 `filterVerifiedMindEvidence` 统一处理——普通思路证据原样保留，已失效的归属原句直接过滤不透传，有效原句剥离 `[v:...]` 后作为 `verifiedVoiceQuotes` 复用至角色对话、正文生成（`chapterLayeredContextShared`）与角色一致性审校（`audit.prompts`）上下文。同章多处出现同一原句且无法唯一定位归属段时同样 fail-closed 暂不采纳。

## Product Surface

角色页的智能层以“对话主舞台 + 角色场景分析器”组织，不应把思路线、证据、信念和误判按表单顺序全部铺开。

- 主舞台承载角色消息、作者输入和对话影响确认，是用户完成一次创作交流的唯一主任务区。
- 场景分析器位于对话旁侧，默认只显示局势理解、谈话关注点、可能误读和受压反应，帮助作者理解角色为什么这样回应。
- 完整情绪、触发条件、信念与证据按需展开，避免新手在开口前被角色资料淹没。
- 小屏幕下场景分析器自然排在对话之后；不改变对话、正史与影响确认的业务边界。
- 对话主舞台使用全局 `FullscreenView`；全屏、退出全屏和 Esc 行为必须复用统一组件，不在业务页面另行实现。

### 工作台视觉层级

角色对话的视觉中心只能是谈话本身。通用工作台按“轻工具栏 / 对话主舞台 / 场景分析侧栏 / 创作承接提示”四层组织：工具栏只承载来源、范围和收起操作；角色回应使用阅读式文本流和轻量证据脚注；场景分析器使用留白、分区与细分隔线解释回应依据；仅小说角色在对话底部显示可确认的创作承接提示。

不要在这四层之内继续用大圆角、阴影、边框卡片包裹同一段内容。基础角色库、拆书角色和小说角色共享该视觉结构，来源差异只影响可用操作与上下文边界，不应演变为三套聊天界面。

## Failure Modes

- 让角色无条件服从作者，会使对话变成伪装的提示词输入框。
- 将作者话语直接注入正文，会把创作过程污染为故事事实。
- 允许角色越过信息边界回答，会泄露本不属于该角色的真相。
- 将“未承接”视为失败，会把局部角色探索错误升级为自动导演阻断。
- 为未参与章节的角色注入对话影响，会扩大上下文并制造抢戏。

## Related Modules

- `server/src/services/novel/characterDialogue/`
- `server/src/prompting/prompts/novel/characterDialogue.prompts.ts`
- `server/src/services/novel/runtime/GenerationContextAssembler.ts`
- `server/src/services/novel/runtime/ChapterArtifactDeltaService.ts`
- `client/src/pages/novels/components/characterWorkspace/CharacterIntelligenceTab.tsx`

## Source Documents

- [角色智能层：思路线 MVP](./character-intelligence-layer.md)
- [章节生产链](./chapter-production-chain.md)
