# 知识库与上下文组装

## 背景

长篇小说生产需要长期记忆：世界观、角色、拆书结果、知识库文档、写法资产、章节历史和连续性状态都可能影响后续规划与正文。早期如果每个模块各自上传、索引、检索或拼接上下文，会造成重复向量化、检索范围不一致和 prompt 输入不可审计。

知识库和 Context Broker 的目标是让资料成为可复用资产，并让每次 AI 调用明确知道自己使用了哪些上下文、丢弃了哪些上下文、为什么丢弃。

## 决策

知识库文档是长期资料资产，不是一次性上传输入。RAG 检索、绑定资料和上下文组装应通过统一服务和 Context Resolver 处理，Prompt 模板不直接查数据库。

默认检索规则遵循“显式选择优先、绑定资料次之、未绑定的公共启用文档兜底”，同时保留业务实体自身的内部上下文。已明确绑定给其他小说或世界观的文档不会在无绑定兜底时串入当前作品。若业务调用显式限定 `ownerTypes`，检索服务必须尊重该范围；未包含 `knowledge_document` 时，不得自动混入知识库文档。

## 当前规则

- `知识库` 是向量化资料的独立管理入口，负责文档、版本、索引任务、健康状态和 Embedding/RAG 配置。
- 上传资料应形成 `KnowledgeDocument` 和版本概念；在线检索只针对当前激活版本。
- 归档知识文档是可恢复状态，不删除 `KnowledgeDocumentVersion` 原文；归档会移出默认检索、资料选择和拆书入口，并在 RAG 已启用时排队清理已有分块。
- 文档上传、版本切换和归档恢复只有 RAG 已启用时才能标记为 `queued` 并创建索引任务；RAG 关闭时统一保留 `idle`，不得制造没有消费者的永久排队状态。手动重建是作者明确要求处理该资料的动作：即使检索此前被暂停，也应先恢复检索、启动 worker，再创建重建任务。
- 桌面版受同一 RAG 运行时设置控制，不得在打包启动时强制写入关闭状态。旧版遗留的关闭值不得让手动重建静默成功；提交后必须有可见的排队、进度或失败反馈。
- 小说或世界观存在绑定知识文档时，相关生成链路优先使用绑定文档；小说本身没有绑定但关联了世界观时，会继而使用该世界观绑定的启用文档。
- 用户显式传入 `knowledgeDocumentIds` 时，只检索这些文档。
- 面向具体小说或世界观检索且无显式选择、无直接/关联世界绑定时，仅兜底**未绑定给任何作品或世界**的全局启用公共知识库文档，禁止跨书召回已绑定给其他作品或世界观的资料。仅在未指定小说/世界范围的全局知识库搜索中，才会搜索所有启用文档。
- 业务调用显式传入 `ownerTypes` 时，`ownerTypes` 是硬范围。只有未传 `ownerTypes`、显式包含 `knowledge_document`，或显式传入 `knowledgeDocumentIds` 时，知识库文档才参与检索。
- 小说/世界观自身的 RAG 内容仍保留，并与知识库检索结果融合排序。
- 拆书发布文档可以携带结构化预分块 `preChunks`。这些分块必须把 `structuredData` 里的题材、卖点、目标读者、优势、短板、人物功能和章节锚点转成统一 facet，字段名只能使用 `genreTags / sellingPointTags / targetReaders / strengths / weaknesses / characterRole / chapterAnchor`。
- `KnowledgeChunk.metadataJson` 记录 facet 和 anchor 原始结构；`KnowledgeChunk.facetKeys` 记录可过滤的 `|key=value|` 文本；`KnowledgeChunk.chapterAnchor` 记录章节序号字符串。Qdrant payload 与本地 chunk 元数据必须使用同一组 facet 字段名，避免向量过滤和关键词过滤分叉。
- 下游需要按拆书维度精确召回时，应优先调用 `HybridRetrievalService.retrieveByFacet({ query, facets, ...scope })`，而不是在各业务服务里手写 `facetKeys` 过滤条件。facet 命中为空时，检索服务保留无 facet 回退，避免历史 chunk 因缺少 facet 而完全不可召回。
- `HybridRetrievalService.retrieve({ facets })` 应同时把 facet 过滤传给向量检索和关键词检索。老 chunk 没有 facet 时，带 facet 的检索可能为空；此时必须回退到无 facet 过滤的召回，保证旧资料不会被完全屏蔽。
- RAG 召回应按采样率写入 `RagRetrievalTrace`，用于后续诊断召回质量。trace 只保存 query digest、按配置截断的 query preview、检索范围、候选数量、最终 hits 摘要、各阶段耗时和 fallback / reranker 标记；hits 只能保存 chunkId、rank、score、owner，不保存 chunk 正文。
- 召回 trace 的 query 持久化由 `RAG_RETRIEVAL_TRACE_QUERY_PERSIST_MODE` 控制，生产环境可切到 `digest_only` 降低原文泄露风险。采样率由 `RAG_RETRIEVAL_TRACE_SAMPLE_RATE` 控制，保留周期由 `RAG_RETRIEVAL_TRACE_RETENTION_DAYS` 控制，过期数据由 `RagRetrievalTraceRetention` 清理。
- RAG 检索顺序是：向量召回与关键词召回并行、RRF 融合、可选 reranker 重排、可选叙事距离衰减、截取 finalTopK。reranker 只能是增强阶段，不能成为基础召回的硬依赖；外部 endpoint 超时或失败时必须 fail-open，继续使用融合结果。
- reranker 默认关闭，启用条件由 `RAG_RERANKER_ENABLED`、`RAG_RERANKER_ENDPOINT`、`RAG_RERANKER_MODEL`、`RAG_RERANKER_TIMEOUT_MS` 和候选数量配置控制。默认候选数量按 `min(max(finalTopK * 5, 30), 80)` 计算，避免把所有候选都送入交叉编码器。
- reranker trace 必须记录 `rerankerUsed`、`rerankerMs`、输入候选数、输出候选数和失败摘要。`rerankerUsed=false` 只能说明本次未使用或 fail-open，不能直接解释为基础检索失败。
- 上下文化检索默认关闭。开启后，索引阶段为每个 chunk 生成 `contextPrefix`，并构造 `searchText = contextPrefix + chunkText` 用于 embedding；原始 `chunkText` 仍作为返回正文和用户可读证据。
- `contextPrefix` 必须通过 Prompt Registry 中的结构化 prompt 生成，RAG service 不得内联业务 prompt。前缀只补足小说、世界、章节、角色、知识文档标题、事实类型等检索定位信息，不得添加输入资料中不存在的新剧情事实。
- 第一版上下文化信息不改数据库表结构：`contextPrefix / contextVersion / contextSourceHash / searchText` 写入 Qdrant payload，并同步放入 `KnowledgeChunk.metadataJson`。关键词检索可在 `chunkText` 与 `metadataJson` 中查找查询词；启用上下文化后需要重建索引才会生效。
- RAG 质量改动必须有固定评测集做前后对比。评测至少覆盖角色事实、世界规则、章节连续性、风格设定和知识文档五类查询，输出 Hit@K、MRR、Context Precision、Context Recall 和 reranker 平均耗时。
- Prompt 模板只声明需要哪些上下文；Context Broker / Resolver 负责读取、预算、过滤、摘要和组装。
- RAG 与上下文组装的失败要在 preview 或 trace 中可解释，不能静默丢 required context。
- `ContextPolicy.reservedGroupBudgets` 与 `PromptContextRequirement.reservedTokens` 为关键上下文组（如写作的 `rag_context`、拆章的 `previous_beat_chapters` 与 `recent_execution_contracts`）提供独立保底预算：即使 `required` 块已超出主预算，这些组有内容时仍按保底额度保留或安全截断，不再被挤成 0；无内容时占 0 tokens。
- `HybridRetrievalService.vectorSearch` 与 `GenerationContextAssembler` 不得静默吞掉检索异常；检索失败必须记录结构化警告，并通过 `buildContextBlockWithStatus` 区分 `disabled / injected / empty / degraded_error` 写入上下文门控决策与诊断。

## 知识库入口的产品表达

知识库面向作者时应表达为“可复用的创作资料书架”，而不是要求用户持续操作的索引控制台。首屏优先帮助用户识别资料内容、当前可用性以及如何继续用于创作；健康状态正常时使用轻量摘要，不重复展示操作建议。

索引进度、失败原因和需要用户处理的异常必须就近可见。召回测试、重建索引、启停、归档等维护能力应完整保留，但在正常状态下按需展开；Embedding、RAG 配置和任务诊断继续放在独立页签，不能压过资料浏览与创作入口。

### 检索配置的连接测试边界

连接测试针对表单草稿，和保存设置、运行时健康检查、索引任务分离。测试失败不能覆盖正在使用的配置，也不能调用会更新全局 `ragConfig` 的设置加载流程。后端通过 `services/rag/connectivity` 提供独立能力，HTTP 入口继承 RAG 的访问鉴权。

- Embedding 测试使用填写的服务商、模型、地址和密钥发起一次短文本向量请求，并验证返回非空有限数值向量。原配置地址按选中服务商已启用的保存地址、环境地址、默认地址依次解析；测试地址留空沿用原配置，不得回退到其他服务商。
- 复用密钥前必须比较测试地址与原配置的 URL origin（协议、主机及有效端口，使用 URL API 规范化默认端口；路径变化不影响同源）。仅同源时允许复用已保存或环境变量密钥，原配置地址无法解析时禁止复用。跨源只发送用户为新地址明确填写的密钥；免密服务可不带密钥测试，需鉴权的模型提示填写，Qdrant 返回鉴权失败时提示检查 Key。不能用新填写的地址反向替换原配置地址进行同源比较。
- Qdrant 测试依次读取 `/readyz` 与 `/collections`，检查服务就绪及集合读取权限，不创建集合或写入资料。测试成功不代表写入权限、集合维度和完整检索链路通过。数据库 URL 和 Key 一起只读加载，以环境 URL/Key 作缺省，同样执行 origin 判断；勾选清除密钥优先于填写、保存及环境密钥，始终按无密钥测试。
- 每次测试按配置超时执行，但最多等待 30 秒且不重试。不得跟随重定向转发密钥，不得把上游正文、异常原文或密钥返回前端。
- 前端分别维护两个测试状态，等待时防止重复提交；相关输入变更或组件卸载时中止旧请求，旧结果不能作为新配置的成功依据。测试结果只说明本次草稿连接，不代表设置已保存。

## 示例

推荐做法：

- 世界观向导允许直传 txt，也允许选择已有知识库文档；创建后把选择写入世界绑定。
- 小说生成时读取小说绑定知识文档、内部世界观和章节历史，再按预算组装上下文块。
- Prompt Preview 展示选中块、丢弃块、缺失 required group 和 resolver error。

禁止做法：

- 每个生成服务单独拼“如果有文档就搜文档，否则搜全局”的规则。
- PromptAsset 的 `render()` 内直接查数据库。
- 上传同一资料后让多个模块各自保存一份不可追踪文本。

## 失败模式

- 检索结果不符合当前小说：检查是否有显式文档筛选或小说/世界绑定覆盖了全局默认。
- 世界观分层生成混入无关小说文档：检查调用方是否只需要 `world` / `world_library_item`，以及 RAG 服务是否错误忽略了显式 `ownerTypes` 范围。
- Prompt 输入过大：检查 Context Broker 的预算、摘要和 dropped block 记录。
- 知识库健康正常但生成没引用资料：检查 resolver 是否接入当前 workflow、prompt 是否声明 context requirement。
- 旧版本内容仍被检索：检查激活版本和 chunk rebuild 是否对齐。
- 归档文档恢复后无法召回：检查恢复动作是否把索引状态置为 `queued`，以及对应重建任务是否成功完成。
- facet 检索完全无结果：先检查发布时的 `preChunks` 是否进入 RAG job payload，再检查 `KnowledgeChunk.facetKeys` 和 Qdrant payload 是否都写入同一 facet 字段；如果是历史 chunk 没有 facet，应确认检索服务触发无 facet 回退。
- 拆书发布后结构化结论召回不准：检查 `bookAnalysis.publish.facets` 的字段映射是否把结构化字段映射到正确 facet，不要在消费方临时发明新的 facet 名。
- 召回质量难以复盘：检查 `RAG_RETRIEVAL_TRACE_SAMPLE_RATE` 是否为 0、`RagRetrievalTrace` 是否有近期记录、`timingsJson` 是否包含 vector / keyword / fusion / reranker / decay / total 六项，以及 facet 命中为空时 `fallbackTriggered` 是否写为 true。
- trace 中 `rerankerMs` 恒为 0、`rerankerUsed` 恒为 false：检查 reranker 是否启用、endpoint 是否为空、候选是否为空；如果 `scopeJson.rerankerError` 有值，说明本次已按 fail-open 使用融合结果。
- 开启上下文化后召回没有变化：检查索引是否已重建、Qdrant payload 是否含 `contextPrefix/searchText`、`KnowledgeChunk.metadataJson` 是否含相同字段，以及 `contextVersion` 是否与当前配置一致。
- 上下文前缀引入错误事实：检查 `rag.contextual_chunk.prefix@v1` 的 prompt 输出和输入 metadata，前缀只能归纳定位，不能新增设定；必要时提高评测集中对应查询的覆盖。
- reranker 提升不稳定：先用固定评测集比较启用前后的 Hit@K / MRR，再检查候选数量是否过小、候选中是否已经缺少正确 chunk；不要用 reranker 掩盖基础召回范围错误。
- 历史 trace 数据无限增长：检查服务启动时是否调用了 `ragRetrievalTraceRetention.start()`，以及 `RAG_RETRIEVAL_TRACE_RETENTION_DAYS` 是否设置合理。

## 冷启动依赖边界

Prompt Runner 的默认上下文提供者会加载 RAG 和章节生产能力。反向依赖 Runner 的 RAG 上下文化服务、续写服务必须在真正执行模型调用时加载 Runner，或通过函数端口注入；不能在模块顶层再次静态加载它。否则冷启动可能在类尚未完成导出时创建单例，出现构造函数缺失或循环初始化。

验证时分别直接加载上下文化服务、RAG 作业查询和续写服务；只从完整 HTTP 应用加载会因导入顺序掩盖问题。延迟加载不改变 PromptAsset、上下文预算、结构化输出或模型调用路径。

## 相关模块

- `server/src/services/rag/`
- `server/src/services/knowledge/`
- `server/src/services/bookAnalysis/bookAnalysis.publish.facets.ts`
- `server/src/services/novel/runtime/GenerationContextAssembler.ts`
- `server/src/prompting/`
- `client/src/pages/knowledge/`
- `client/src/pages/worlds/`
- `client/src/pages/novels/`

## 来源文档

- [知识库与向量化管理模块改造历史方案](../../archive/outdated/knowledge-module-plan-implemented-reference.md)
- [提示词工作台、上下文装配与统一步骤运行时方案](../../plans/prompt-workbench-context-and-step-runtime-plan.md)
- [README 当前能力说明](../../../README.md)

## 世界与标题的创作要求

世界概念、参考改造、属性、骨架和标题使用同一份结构化创作要求。服务端按题材 ID 从父级到子级合并说明，遇到重复节点停止，旧请求仍能直接传入说明。世界骨架对缺少核对结果或仍有冲突的回答只允许再核对生成一次，JSON 不完整或数量错误不触发这次重试。小说标题从本书读取定位和全书目标，区分作者锁定、AI 建议与未决项。模型负责判断语义冲突，属性、骨架和标题在有要求时须返回核对结果，缺失或存在冲突时不得采纳。

## 统一小说上下文只读门面（NovelContextReader）

- **位置**：`server/src/services/novel/context/`（类型契约位于 `shared/types/novel/contextReader.ts`，由 `shared/types/novel.ts` 保持兼容导出）。
- **六大独立只读领域**：`readCreativeIntent`（创作意图、阶段级红线与分层约束）、`readWorldFacts`（世界硬规则与禁止方向）、`readStoryFacts`（按章截止的已发生事实与已确认正文摘要）、`readCharacterKnowledge`（单角色截止视角与他者秘密隔离）、`readNarrativeState`（规划/浮现/已回收分离的伏笔与未决冲突）、`readAuthorPreferences`（严格按书隔离、不把单章临时要求提升为书级规则的作者偏好）。
- **维护边界**：不执行模型调用、不持有可写副本、不一次加载整本书；仅对现有 Prisma 权威表做按需只读投影并返回来源、版本、完整度与缺失原因。
- **创作约束分层与来源优先级**：区分硬性要求（已发生事实、明确创作禁区、锁定角色设定）、章节核心职责与弹性引导（节奏、写法与留白，允许如平静晚餐等非反转章节保留空间）。`readCreativeIntent` 过滤空字符串后再执行回退链，避免 `StoryMacroPlan` 默认空串（`EMPTY_DECOMPOSITION`）遮蔽 `author_locked` 的 `authorStatement` 或备选核心冲突；未确认的 `ai_suggested` 项（含 `avoid`、`protagonist_end_state`、`final_conflict`、`authorStatement`）不得硬化为全书禁区或终局方向。`readWorldFacts` 仅采纳 `author_locked` 的 `BookGoal.avoid`，并在 `NovelWorld` 缺少结构化内容（如空 `{}` 或 `null`）时保留 `coverSummary` 并回退旧 `World` 平铺字段、`structureJson.rules.axioms` 与 `taboo`；已绑定世界但尚无有效规则时标记 `completeness: "partial"` 并记录缺失原因。
- **阶段级红线（stage-scoped red lines）解析与消费契约**：
  - 全书级读取（未传 `chapterOrder` / `chapterOrders`）：`data.forbiddenRules` 严格保留全书级硬禁区（不把阶段级红线无标签扁平化进 `forbiddenRules` 或 `scope: "book"` 的 `tieredConstraints`），全部阶段红线放在 `data.stageScopedRedLines`。
  - 单章级（`chapterOrder`）与多章范围级（`chapterOrders`）读取：将章号合并去重升序后按路线图映射 `matchedStageIds`。命中单一阶段时将该阶段红线原始文本并入 `forbiddenRules` 与 `tieredConstraints`（`source: "book_contract_stage", scope: "chapter"`）；跨多阶段时以 `[stage:<stageId>] <text>` 显式标注阶段边界；`data.stageScopedRedLines` 仅保留覆盖阶段（无覆盖时省略，避免泄露其他阶段或重复拼接）。缺少路线图或 `estimatedChapterCount` 无法映射阶段时，不盲目扁平化为裸文本，保留 `stageScopedRedLines` 供下游带标签兜底。
  - 统一消费辅助函数：`formatStageScopedRedLine`、`collectCreativeIntentForbiddenRules` 与 `buildUnifiedAvoidanceDirective` 自动将尚未出现在 `forbiddenRules` 中的 `stageScopedRedLines` 格式化为 `[stage:<stageId>] <text>`（与 `bookContractRedLines.ts` 保持一致），确保全书级消费不丢失阶段约束、也不误判为全书永久禁令。
- **已接入消费者**：
  - 全书级带标签消费：标题生成（`TitleGenerationService.generateNovelTitles`）与关联小说的世界初稿生成（`worldDraftGeneration.createWorldDraftGenerateStream`）通过 `buildUnifiedAvoidanceDirective` 自动纳入 `[stage:<stageId>]` 红线；全书理解（`BookUnderstandingService.readConfirmedBookUnderstanding`）在 `absoluteForbiddenRedLines` 中保留带标签阶段红线并同步返回可选 `stageScopedRedLines`；全书改书快照（`bookEditAgent/snapshot`）已在 `bookContract.absoluteRedLines` 中通过 `formatScopedRedLinesForBookEdit` 保留 `[whole_book]` 与 `[stage:<stageId>]`，`unifiedHardForbiddenRules` 仅补充额外的全书级硬禁区而不重复写入阶段条目。
  - 章节 / 范围级消费：`storyStateReader`（`author` 视角）在 `effectiveMaxChapterOrder >= 1` 时透传 `chapterOrder`；二稿精修（`SecondDraftService.generateSecondDraftPlan`）按实际可读章节（单章传 `chapterOrder`、多章传 `chapterOrders`）调用 `readCreativeIntent` 并经 `collectCreativeIntentForbiddenRules` 注入；剧情分支推演（`StoryBranchingService.exploreIsolatedStoryBranches`）按推演目标章范围（`forkAfterChapterOrder + 1` 至 `forkAfterChapterOrder + projectionChapters`）解析并注入对应阶段红线。

## 历史读取范围、原文优先查证与三层修改影响（F4）

- **轻量版本隔离决策（v1.0）**：不对全库引入整库事件溯源；对**正文与显式 `NovelSnapshot` 历史快照**执行严格版本隔离，对**章节摘要、角色认知与读者阅读记忆**采用“绑定来源章内容哈希（`computeProseHash`）的派生投影 + 修改标脏按需重算”。缺失指定 `revisionId` 时必须返回 `completeness: "incomplete"`，禁止用当前最新正文或最新角色档案冒充历史状态。
- **四重视角隔离（`StoryReadScope`）**：位于 `shared/types/novel/storyReadScope.ts` 与 `server/src/services/novel/context/storyStateReader.ts`，统一约束 `asOfChapter`、`boundary("before"|"after")`、`branchId` 与 `perspective("author"|"world"|"character"|"reader")`：
  - `reader` 视角仅可见截止范围内的已保存正文，禁止透传作者意图、书稿合同、任务单、场景卡、角色秘密与未来章节。
  - `character` 视角必须指定 `characterId`，仅可见本人截止范围内的经历与认知，禁止继承世界真相或其他角色秘密。
  - 实验分支通过 `branchId` 严格隔离，未采纳分支不得污染主线或跨分支可见。
- **原文优先查证（`lookupScopedProseEvidence`）**：先按 `StoryReadScope` 过滤范围再检索；元数据查询不加载全书正文，空章和仅空白章不得挤占 `recentFullChapterCount`。正文只按从后往前的批次读取，用来确认章节是否已有可检索原文；范围内没有任何已保存正文时必须写入 `missingReasons`，不得报 `complete`。在预算内保留近期章节全量正文以留住语气与潜台词，对远期事件按场景锚点回读原文并附带精确偏移、来源哈希与截断原因；未命中线索如实记入 `missingReasons`，禁止虚构补全。
- **三层修改影响分析（`analyzeThreeLayerChapterImpact` 与 `analyzeHistoricalChapterManualEditImpact`）**：修改前文后分别输出第一层确定性派生失效范围、第二层带原句引文与偏移的事实冲突、第三层标记 `needs_review` 且 `authorDecisionRequired: true` 的人物动机复核候选；绝不静默改写任何后文正文。普通编辑器（`ChapterEditorShell.tsx`）与导演阅读器内联编辑（`ChapterReader.tsx`）在手动保存历史旧章（非末章）成功后按需调用 `POST /api/novels/:id/v1/chapters/:chapterId/change-impact`，前端通过 `HistoricalChapterImpactBanner` 展示仅含原文证据的提醒，并支持忽略或一键带入改书助手 / 剧情分支推演（P0-3）。
- **派生资料标脏台账（`derivedArtifactInvalidation.ts`，Batch 1 / D2）**：当调用方显式传入 `persistInvalidation: true`（例如二稿采纳写回）时，第一层失效项会持久化到 `ChapterArtifactSyncCheckpoint`（`derived_invalidation:*` + `stale`），后续 `readScopedStoryState` 可返回 `staleProjections`；只读影响预览接口保持不落库。二稿撤回会按来源章清除对应 stale 标记；摘要、角色认知、时间线、读者记忆和章节 RAG 重算完成后，只把本次实际写入资料对应章节的标记收口为 `recomputed`。角色认知若只写入第 6 章快照，不得顺带清除第 5 章仍过期的 `character_mind_snapshot` 标记。
- **未绑定大纲的章节规划摘要不变性**：`prepareChapterPlan` 仅在存在历史 forward adjustment 时才按章序 `< chapter.order` 重选最近摘要；无历史绑定的全自动写作链路继续使用 `readChapterPlanInputs` 的默认 `createdAt` 摘要选择，避免改变未绑定大纲作品的默认上下文。

## 全书理解、独立读者模拟与作者个性化（Stage 4 · D2 / D1 / D3）

- **D2 全书理解与多视角认知矩阵（`server/src/services/novel/understanding/`）**：基于 `NovelContextReader` 汇总作者确认的全书意图与红线（`absoluteForbiddenRedLines` 保留 `[stage:<stageId>]` 标签，非空时同步返回结构化 `stageScopedRedLines`），并通过 `resolveEpistemicPerspectiveView` 严格按截止章与视角投影真相、怀疑与误解，同步支持角色历史别名还原，避免早期章节泄露未来真名或跨角色秘密。Batch 1 起支持可选 `asOfChapter`、按域返回 `adoptedDomains` / `missingReasonUiMessages`，以及只读的全书目标变更影响预览（`previewBookGoalChangeImpact` / `POST .../goal-change-preview`），预览绝不改写正文或台账。禁区比较只针对作品级目标禁区列表，不得把世界观禁忌或阶段红线并入同一比较域。「试读与精修」提供截止章选择，查询键与请求参数同步带上 `asOfChapter`，并提供目标变更预览入口。作者改过的字段即使被清空也要提交 `""` 或 `[]`，未改动字段继续省略。预览会统计全部待复核章节；列表最多返回 10 章时必须同时给出准确总数和截断说明。
- **D1 独立 AI 读者与读感曲线（`server/src/services/novel/reader/`）**：注册独立 PromptAsset（`novel.reader.chapter_cold_read@v1`、`novel.reader.curve_diagnosis@v1`），仅通过 `readScopedStoryState({ perspective: "reader" })` 读取截止范围纯正文与版本匹配的累积阅读记忆，严禁透传书稿合同、细纲、任务单、场景卡、角色秘密或未来章节；所有引文经 `verifyExactQuoteInProse` 确定性核验，拒绝意译与脑补，且不修改正文或台账。
  - 连续性：累积试读遇到没有已保存正文的缺章时停在缺章处，返回 `missingChapterOrders` 与 `continuityWarningUiMessage`，缺章之后的章节不承接此前记忆。请求范围末尾缺章同样拦截并提示，即使范围外还有更后的正文。越过缺章只能显式使用单章独立试读（`standaloneMode`，仅限一章、不读取也不提供累积记忆）。`d1_mini_cold_read` 仅接受第 1～10 章，超出直接返回 400。
  - 阅读记忆：逐章写入辅助类型 `DirectorNextArtifact(independent_reader_memory)`（不进入导演台账），按读者视角与章节分别保存，记录本章哈希、前章哈希与整条阅读链的上游哈希。任一上游正文变化、章节顺序调整或存在 `reader_memory` 标脏记录时判定过期；起始章之前只承接上一章的未过期记忆，范围内章节始终重新阅读。单章独立试读只写入独立记忆，不刷新累计记忆，因此同章过期的累计记忆仍会提示。核验原句跳转按与 `verifyExactQuoteInProse` 相同的重叠出现位置定位段落。
  - 历史版本：`revisionId` 试读只读快照正文，不读取、不写入阅读记忆，也不清除标脏记录；快照缺失返回 404，禁止退回最新稿。
- **D3 作者个性化偏好（`server/src/services/novel/personalization/`）**：
  - 存储与提取守卫：注册 `novel.author.preference_extract@v1`，规则持久化于 `CreativeDecision`（分类 `author_preference_rule`）；被动保留（`passive_retention`）、自动修复（`model_auto_repair`）及前后文本完全相同的空改信号绝不计入信号，主动修改/拒绝信号不足 2 条时不自动生成候选。
  - 编辑器手动改稿观测闭环（P0-2）：`editObservationQueue.ts` 在手动保存正文后提取实质改动段（忽略快照恢复、被动保留与重复指纹）；累计 `>= 2` 条主动信号后异步调用 `/v1/preferences/propose`。请求失败时保留队列并按退避重试，成功或作者忽略/确认后才消费。`AuthorPreferenceCandidateBanner` 展示改前改后样例，并由作者显式选择生效范围（下一章 / 场景 / 角色 / 全书）后再确认。另采集采纳建议、拒绝剧情建议与路线选择信号，严格与被动保留、模型自改分开。路线选择达到主动信号阈值后同样触发偏好归纳，失败时保留队列并退避重试。
  - 作用域确认与管理：`normalizeConfirmPreferenceScope` 与服务端 `assertAuthorPreferenceTarget` 对 `scene`/`character`/缺章号的 `once` **绝不静默扩大为全书**，缺目标标识直接拒绝。`listManagedAuthorPreferences`（`GET .../preferences/managed`）按层级列出全部有效规则，支持纠正、增删例外与随时撤销；撤销不改已写旧稿。已撤销规则不能再添加例外。
  - 作用域优先级与例外隔离：`resolveEffectiveAuthorPreferencesFromRows` 按 `once > scene > character > book > author_long_term` 排序。局部作用域必须显式匹配当前 `chapterOrder`、`characterId`/`characterIds` 或 `sceneTag`/`sceneTags`。规划与写章主链经 `deriveChapterSceneTags(sceneCards)` 透传场景标签，使场景级偏好能命中且不串用到无关场景。跨书复用默认关闭；导出剥离他书私稿例句。
  - 主链路注入与隔离边界（P0-1）：
    - `authorPreferencesReader` 将生效规则格式化为人类可读文本（禁止暴露原始 JSON 与已撤销规则），并排除未匹配当前 `chapterOrder` 的 `once` 规则；查询可携带 `sceneTag`/`sceneTags`。
    - 章节规划（`planner/chapter/prepare.ts`）：角色范围仍按出场角色收敛，并额外注入本章场景标签。
    - 写章主链（`GenerationContextAssembler` 等）：对齐 `resourceCharacterIds` 与本章场景标签后注入 `author_preferences`；`review` 阶段保持隔离。
    - 二稿精修（`SecondDraftService.generateSecondDraftPlan`）：按每章可读正文分别匹配章号、场景卡与正文中出现的角色，只注入命中的偏好，并保留场景 / 角色 / 单章范围说明。

## 二稿编辑、自适应导演、隔离分支与角色自主推演（Stage 5 · D7 / D4 / D5 / D8）

- **D7 核心二稿可回退闭环与安全整章重写（`server/src/services/novel/editing/`）**：注册 `novel.editing.second_draft_plan@v1` 与 `novel.editing.safe_chapter_rewrite@v1`，单次精修硬限 20 章 / 120,000 字（超限返回带 `serviceErrors` 国际化键的 `AppError(400)`）。规划阶段先完成范围与上限校验，再按实际可读章号调用 `readCreativeIntent`（单章传 `chapterOrder`、多章传 `chapterOrders`）并经 `collectCreativeIntentForbiddenRules` 注入 `hardForbiddenRules`；二稿偏好按每章可读正文分别匹配章号、场景卡与出场角色后再注入。逐条核验 `targetQuote` 原句并绑定来源章内容哈希；批量采纳支持排除项、锁定保护与过期基线拒绝；采纳请求会携带当前排除项，即使排除勾选尚未写回会话，服务端也会把这些条目标记为已排除，并在单一事务内完成章节读取、`human_locked` 与基线哈希校验、条件 `chapter.updateMany`（限定 `id` + `novelId` + `updatedAt` + 非 `human_locked` 且断言 `count === 1`）以及携带撤回条目与凭据元数据的 `NovelSnapshot` 持久化（显式保留 `authorProvenance` 与 `humanEditedAt`），并发冲突时整批回滚并保留候选、返回双语 `uiMessage`；提交后影响分析失败降级为警告且不丢失已生成的 `undoReceipt`。撤回阶段同样在事务内以条件 `chapter.updateMany`（断言 `count === 1`）防护并发修改或锁定，按持久化的逐条修改从章基线重放未撤回项以支持同章非末项独立撤回（存在重叠依赖时显式阻断），并在写回 `NovelSnapshot.snapshotData` 时使用匹配原 `snapshotData` 的乐观并发条件 `novelSnapshot.updateMany`（`count !== 1` 时整批回滚并返回双语并发冲突），避免同批并发撤回不同章节时静默丢失 `secondDraftUndoneProposalIds`；重复提交或单条撤回后再整批撤回保持幂等跳过。Batch 4 起：`second_draft_session` 快照持久化未完成计划（含排除勾选与条目状态），`GET/PUT .../second-draft/session` 可在刷新/重启后恢复；采纳后给出多轮衔接提示并从 `second_draft_apply` 快照重建可撤回凭据列表。`second_draft_session` 与 `second_draft_apply` 属于内部工作区/撤回台账，版本历史、章节版本、导演历史快照计数与恢复/复制恢复入口必须排除，禁止当作可恢复书籍版本。会话列表只返回撤回凭据摘要（不含 `beforeContent`/`afterContent` 全文），撤回仍以快照内权威条目为准。#647 整章安全重写支持 AI 候选生成（调用模型前拦截 `human_locked`）与手动候选；上一章传结尾片段、下一章传开头片段；模型返回后若正文哈希已偏离调用前基线则拒绝重绑。附只读三层影响预览（`persistInvalidation: false`），确认后仍走同一原子写回与标脏台账，并支持完整撤回。
- **D4 V2 内自适应导演策略（`server/src/services/novel/director/adaptive/`）**：注册 `novel.director.adaptive_window_strategy@v1`，不另起 V3，仅在 V2 内按窗口风险为关键节点与安静日常章节建议不同规划/审校深度；每章建议经 F5 `validateAndNormalizeChapterExecutionPlan` 强校验预算上限、手改锁定与版本代次。
- **多窗口采纳与撤回（#691）**。二稿采纳先在写入事务内核对会话、计划、版本和已选原案，核对章序、原文和人工锁。排除、换计划、清空会话或建议内容变化时，旧窗口不能写回。计划状态、关联问题、正文和撤回记录须共同提交，任一条件写入失效均回滚。独立整章候选无需绑定扫描计划。下游影响分析仍在提交后运行，失败保留撤回入口和复核提示。
- **D5 隔离多路线剧情推演（`server/src/services/novel/branching/`）**：注册 `novel.branching.explore_routes@v1`，推演时按目标章范围（`forkAfterChapterOrder + 1` 至 `forkAfterChapterOrder + projectionChapters`）调用 `readCreativeIntent` 并经 `collectCreativeIntentForbiddenRules` 注入硬性禁区（含带标签的阶段级红线）。草案阶段主线正文与台账零写入，各分支通过 F4 `branchId` 隔离。旧 `/branching/merge` 仍固定返回 403。工作台显式启用 `saveDraft` 后，服务端将推演原案、分叉章精确哈希与版本存入独立的 `story_branch_draft` 工作区记录。禁止计入版本历史、恢复、检索或导演生产资料。可重开最近一次草案或放弃，旧客户端未启用保存时继续仅试演。
- **单段采纳（#691）**。`scene-target` 只读取当前作品中分叉后的已写章，逐段返回原文位置、精确版本和服务端试写。作者选定一段并核对前后文后，由 `apply-scene` 按服务端原案重新取材。仅允许试写原文替换一段，保留原缩进、换行及其他正文，禁止整章、摘要、空试写、锁定章及过期分叉或目标。复用二稿事务，在事务内复核分叉并将本次试演标为已用，同时记录选段位置、正文和撤回凭据。重复段落按位置撤回，最近凭据可在二稿精修中找回。未开放整条路线或多章合入。
- **D8 角色自主行动草案实验（`server/src/services/novel/agency/`）**：注册 `novel.agency.character_turn@v1`，硬限单次最多 5 名核心角色、最多 2 轮，每名角色仅接收自身档案与公开动向（严格隔离其他角色秘密），全程纯草案零落库写入。
- **HTTP 与工作台闭环及存量兼容（Stage 6 / R4）**：薄 HTTP 路由位于 `server/src/modules/novel/production/http/novelV1StudioRoutes.ts`（经 `novelRouteRegistration.ts` 挂载），前端在导演工作台按需懒加载「试读与精修」视图（`client/src/pages/directorNext/workspace/studio/`，整合 D1 读感曲线、D2 创作共识、D3 本书偏好、D5 隔离剧情推演与 D7 二稿精修/整章安全重写）；全部读写链路对无新字段的 v0.9.x 存量作品保持零强制迁移兼容。
