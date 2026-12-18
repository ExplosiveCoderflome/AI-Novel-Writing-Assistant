# 卷规划工作流

## Background

卷规划位于故事宏观规划和章节执行之间，负责把整本书的承诺拆成卷级阶段。它不能只回答“分几卷”，还必须回答每卷为什么值得单独存在、承担什么阶段回报、如何保护前期推进秩序，以及后续卷保留多少可调度空间。

目标用户多是写作新手。卷战略如果和卷骨架、节奏板、章节任务脱节，用户很容易把旧骨架误认为已经同步，或者在高风险策略下继续拆章，最终让后续章节反复失焦。因此卷规划需要同时维护数量决策、作者控制权、质量门禁和下游资产一致性。

## Decision

### 首次打开卷工作区

开书任务和页面可能同时请求初始化同一本书的卷工作区。回填旧大纲时以同一本书的版本号作为唯一约束，只有取得该版本号的事务才写入卷与章节。并发请求重新读取已保存的卷 ID，避免把各自临时生成的 ID 交给后续确认操作。已有空草稿也占用版本号，回填须另建下一版。

### 自动导演的卷数与预算边界

开书和 V2 导演台可填写 `userPreferredVolumeCount`（1–24），留空交给 AI 推荐。该选择保存于运行输入快照，并传入现有卷战略数量约束及骨架数量约束，避免战略推荐多卷而骨架只建立一卷。

新书一次建立推荐数量的卷骨架，节奏板和拆章预算按工作区的实际卷数分配。例如 80 章、4 卷时，空卷的基础预算为每卷 20 章；正文授权仍仅生成近期章节窗口，不提前铺满全书目录。已有作者单卷或多卷结构走战略恢复和复用，启动时填写卷数不授权静默改写；重规划需要作者显式操作。

当前卷规划采用 **动态结构区间 + AI 策略判断 + 骨架生成** 的两段式工作流：

```text
故事宏观规划 / 书级合约
-> 卷数与 hard/soft 指导
-> 卷战略 strategy
-> 卷战略审查 critique
-> 卷骨架 skeleton
-> 节奏板 / 拆章 / 章节执行
```

卷数决策不再以固定每卷章节数除法为核心。章节预算只用于给出结构区间，最终卷数由模型结合阶段承诺、卖点切换、局面升级、阶段兑现和卷末牵引来决定。

## Current Rule

动态卷数区间由 `VolumeCountGuidance` 提供：

- `< 30 章`：允许 `1-2` 卷，适合极短结构。
- `30-59 章`：固定 `3` 卷，分别承接开局、转向与终局；第三卷必须承担整书收尾。
- `60-119 章`：推荐 `3-4` 卷，保护三段式或四段式结构。
- `120-249 章`：推荐 `4-6` 卷。
- `250-499 章`：推荐 `6-9` 卷。
- `500-899 章`：推荐 `9-14` 卷。
- `900-1499 章`：推荐 `14-20` 卷。
- `1500+ 章`：推荐 `18-24` 卷。

`allowedVolumeCountRange` 是技术和手动固定范围，当前上限为 `24`。`decisionVolumeCountRange` 是 AI 自动分卷时应遵守的结构决策区间。静态 Prompt Registry、Prompt Workbench 和真实运行路径必须共享同一个上限，不允许一个路径仍停留在旧的 `16` 卷上限。

### Strategy Output Capacity

卷战略的结构化输出容量必须随预期卷数增长。运行时以作者固定卷数为最高优先级；没有固定卷数时，使用动态结构区间的上限估算本次输出规模。短篇仍保留 `1800` token 的下限，长篇按每卷增加额度，并限制在 `5200` token 以内。

这不是用 JSON repair 补齐被截断的结果：repair 只能修复已有的结构，无法可靠补造尚未输出的卷。卷战略必须把每卷职责、阶段回报、升级焦点与不确定项完整生成后才能进入 critique 和 skeleton。为让预算集中在结构而非剧情细纲，卷级字段和书级说明字段使用短文本合同；Prompt 和 schema 必须同步维护这些长度边界。

遇到 `STRUCTURED_OUTPUT:incomplete_json` 且原始内容尾部截断时，先检查本次预期卷数、实际 `maxTokens`、字段长度合同和模型输出上限。不要仅增加 JSON repair 次数，也不要在服务层手工补齐缺失卷；否则会把不完整的策略伪装成可继续的规划资产。

紧凑全书的终局判断必须使用**全书绝对章序**，不能把第三卷内的第 10 章误判成全书第 10 章。章节拆分时应累加前序卷的章节预算；只有达到 `endingRequiredBy` 的最后一个节奏段才进入终章合同，禁止再创建必须续写的新主线。

## Author Control

已有卷草稿和用户固定卷数都属于作者控制权：

- `userPreferredVolumeCount` 优先级最高，schema 必须硬锁 `recommendedVolumeCount`。
- 小说初始化产生的单卷占位工作区不代表作者选择，自动卷战略不得据此锁定卷数。
- 卷战略恢复与导演资产盘点共用初始化占位判定。占位卷视同空工作区，必须继续战略、评议和骨架生成，不得把占位卷数写回用户偏好；已有作者卷仍按原补缺边界保留。
- 只有调用方明确声明沿用草稿时，`respectedExistingVolumeCount` 才进入 fixed count，而不是只作为上下文软提示。
- 当用户明确恢复系统建议，才回到 `decisionVolumeCountRange` 内自动判断。

这条规则保护旧项目和用户手动结构。AI 可以解释风险，但不能在“沿用草稿”的路径中擅自改卷数。

## Strategy And Skeleton Consistency

`strategy` 和 `skeleton` 是不同层级的资产：

- strategy 负责卷数、hard/soft 范围、卷级职责和不确定性。
- skeleton 负责具体卷骨架字段、章节范围和可编辑卷工作区。

重跑 strategy 后，旧 skeleton 不再可信。系统必须清空旧 `volumes`、节奏板和相邻卷再平衡结果，让用户明确重新生成卷骨架。不能让“新战略 + 旧骨架”短暂并存，否则新手会误以为骨架已经按新战略同步。

局部工作区更新必须保留未提交的字段。只有请求显式携带 `volumes: []` 时，才表示清空卷骨架；保存审查结果、节奏板或其他局部资产时，省略 `volumes` 必须沿用现有卷和章节列表，避免一次局部保存误清空整本规划。

## 工作区保存的序号完整性

活动卷工作区的共享写入入口必须在读取或写入持久行之前校验 incoming 文档：卷序号在同一本书内唯一，章节序号在同一卷内唯一。不同卷可以各自有第 1 章，不能做全书范围的章节序号去重。

预检失败时给出冲突的卷序号，或具体卷名和章节序号，不移动旧行、不覆盖工作区、不自动删除或改号。自动改号可能改变章节引用和后续执行范围，不能用来掩盖生成或历史快照产生的不一致。

旧行临时移到负序号只是解决合法重排时新旧位置冲突，不解决 incoming 文档自己重复。停车、逐行更新、版本状态和兼容投影仍必须处于同一 `runVolumeWorkspaceTransaction` 中；失败由事务回滚，不能将唯一约束报错直接推断成半写入。历史坏规划的来源与修复需另行诊断，不因增加预检而假定已经恢复。

## Critique Boundary

卷战略审查不是纯展示信息。它的边界是：

- `low` / `medium` 风险：允许继续生成 skeleton，但 UI 应展示风险和建议。
- `high` 风险：阻断 skeleton 生成，要求用户重新生成或修订 strategy。
- 自动导演路径在 strategy 后执行 critique，再进入 skeleton；如果 critique 返回高风险，服务端 readiness 和 scope 检查会阻止继续推进。

第一版不引入自动修订 strategy 的新 prompt。后续如果增加自动修订，应保持顺序为：

```text
strategy -> critique(high) -> revise strategy -> critique -> skeleton
```

不要把 critique 做成“能看不能用”的半成品，也不要让高风险策略直接进入卷骨架。

## Story Macro Dependency

### 参考创作的规划依据

分卷策略、卷骨架和节拍表直接读取小说中已采用的参考创作承接合同。共用的格式化函数保留题材锚点、主线骨架、冲突与回报节奏，供各卷持续引用同一套承诺。开书文本里的参考摘要只服务于开书上下文。

章纲、路线窗口和章节细化按全书章号读取开篇方向。卷内节奏段的序号从本卷开始计算，组装整卷拆章提示时须换算为全书章号，明确的路线窗口章槽直接使用槽位章号。第 4 章起仍可参考钩子、冲突和回报节奏。缺少有效合同的作品照常规划，续写原作沿用既有约束。

卷战略最应该消费的上游是故事宏观规划：主线卖点、长期对立、推进回路、成长路径、关键兑现点和不可破坏约束。

当前 Prompt Context Policy 中 `macro_constraints` 仍是 preferred block，因为历史项目可能缺少故事宏观规划。规则是：

- 有 Story Macro 时，每卷 `roleLabel` 必须能映射到主线卖点、冲突升级、成长路径或结尾风味。
- 无 Story Macro 时，策略必须降级为更保守的结构，并在 `uncertainties` 中说明缺少主线骨架带来的风险。
- 不允许在缺少 Story Macro 时臆造精细主线阶段。

如果未来产品流程强制所有新项目先生成 Story Macro，可以再把 `macro_constraints` 升级为 required。

## Hard / Soft Planning

hard 和 soft 是卷级规划深度，不是质量高低：

- `<= 3 卷`：全部 hard，保证短中篇结构完整。
- `4-6 卷`：前 `3-4` 卷 hard。
- `7+ 卷`：前 `3-6` 卷 hard，后续 soft。

hard 卷锁定前期承诺、卖点、推进秩序和节奏稳定性；soft 卷保留后续卷的方向和阶段职责，但不提前写死所有细节。

## Beat Sheet Slot Contract

节奏板采用 **固定职能槽位 + 本卷动态短标题**：

- `key` 必须使用系统槽位：`open_hook`、`first_escalation`、`midpoint_turn`、`pressure_lock`、`climax`、`end_hook`；可选扩展位为 `early_complication`、`late_complication`。
- `label` 是稳定职能名，例如「开卷抓手」「首次升级」，供校验、恢复和 UI 分组使用，不允许自由发明。
- `title` 是本卷定制短标题，例如「夜市夺印」，由 AI 按卷骨架动态生成。
- UI 展示优先使用 `职能 · 短标题`；旧数据没有 `title` 时回退为职能名。
- 节奏分段本身仍是卷内 AI 动态规划；hard/soft 只决定卷级规划深度，不直接决定 beat 切分。

这条规则避免两种失败：职能名完全写死导致题材模板感过重，以及职能名完全自由导致后续按 beat 重生、校验和导航失稳。

### 短卷节奏板的槽位与覆盖合同

适用范围：节奏板生成的注册 Zod schema、Prompt 与 postValidate，以及复用覆盖校验的拆章入口。目标不超过 8 章时，仅强制 `open_hook`、`climax`、`end_hook`；可以用 4 个节拍覆盖全程，中段的升级与转向职责可合并，不要求同时单列 `first_escalation` 和 `midpoint_turn`。已确认单卷完结时，`end_hook` 兑现结局，不要求续卷钩子。

短卷允许不同职能共享同一章，因此覆盖应按从第 1 章开始的连续并集计算，不能将每条跨度长度直接累加当作总章数。例如 `1,2,3,3,4,4` 是覆盖 4 章的 6 个节拍，应通过；目标 4 章却延伸到第 12 章、或跳过中间章节，必须拒绝。超过 8 章的卷保留原必需职能规则与跨度合计检查，例如目标 54 章、跨度 `1-30` 与 `20-54` 合计 65，仍须拒绝重叠放大。

注册资产的静态 schema 无法读取本次输入，按输出跨度上界识别短卷；postValidate 必须再使用输入中的实际目标章数执行 schema 和覆盖校验。不能仅放宽 postValidate 而保留生成 schema 的五职能限制，也不能只依赖输出自报跨度判断实际目标，否则会分别误拒短卷或放宽长卷。

## Incremental Chapter List By Beat

节奏板仍按整卷生成，拆章默认按单个 beat 增量生成，执行合同继续按单章 JIT 补齐。这样可以让新手先拿到当前节奏段的可写章节，开始细化或开写，而不必等待整卷所有章节标题一次性生成完。

手动工作台的主路径是：如果当前聚焦 beat 尚未完整生成章节，就生成该 beat；否则生成第一个未完整 beat。`full_volume` 仍保留为高级 / 批量操作，用于一次补齐本卷全部章节标题。

`single_beat` 生成成功后只校验目标 beat 的局部覆盖，并把该 beat 合并进 `VolumePlanDocument`，保留其他已生成 beat。未生成 beat 可以继续空缺，卷状态使用 `chapter_list_partial:*` 表示本卷拆章尚未全量完成；这不是执行阻断，已经 sync 的章节仍可细化和开写。

### 整卷拆章的持久化断点

V2 仅规划的整卷拆章和手动高级整卷请求（`chapter_list` / `volume`，默认或显式 `full_volume`）在服务端启用中间保存。每个完整 beat 校验通过后，经既有 `onIntermediateDocument` 与工作区事务保存 `chapter_list_partial:*`；单 beat 内未完成的模型响应不保存。断点只保存规划资料，不同步覆盖正文，不登记为完成产物。

中间文档同时保存本次实际采用的节奏板，包括按目标预算缩放后的章节跨度。恢复时，已保存章节数代表进度而非卷权重，不能按新章数重新分配目标卷预算或重新缩放节奏段，否则原先完整的 beat 会被误判为不完整。完整前缀识别据此跳过已保存 beat，从首个未完成段继续；所有 beat 都保存但最终校验或相邻卷再平衡失败时，继续校验和再平衡，不重复调用拆章模型。

V2 恢复仍使用原 Run 的 resume、控制版本、租约和人工暂停规则；手动工作区在失败后重读已保存规划，再次生成时复用前缀。最终完整性检查和最终保存保留，`#220` 的空正文 draft 重试与本断点机制各自维持原职责。

### 显式预计章数是拆章规模约束

导演启动合同里的 `estimatedChapterCount` 是全书规模的权威口径，不是参考值：

- `full_volume` 拆章必须把启动合同的预计章数经步骤适配层透传到卷生成服务；漏传时拆章会退回书级旧值，规模约束在入口处失效。
- 预算推导（`deriveChapterBudget`）在存在显式预计章数时直接以它为全书预算，不与书级旧值、已有章节数取大；只有缺少显式值时才走旧的取大兜底，#173 的均分份额保护只作用于无显式值路径。
- 已保存的节奏板跨度与显式预算不一致时，拆章按各 beat 原跨度占比把本卷分配量等比缩放（每个 beat 至少保留 1 章承载其职能），不按原跨度照单全收，也不直接报错让用户重生成节奏板。
- 缩放只发生在拆章生成的有效节奏板上，不回写已保存的节奏板产物；后续步骤仍以章节列表本身为准。

### Cross-Beat Title Integrity

章节标题唯一性属于整卷的确定性数据完整性规则，而不是只在当前 beat 内展示的质量建议。每次 `single_beat` 生成必须遵守以下边界：

- 已完成 beat 的标题只能作为一次承接摘要出现，不能同时进入“前序摘要”和“锁定摘要”。锁定摘要只保留目标 beat 之后已经存在的章节，避免把前序标题重复注入模型上下文。
- 冲突强度曲线在拆章阶段只提供章节序号、强度和变化方向，不携带已有标题，防止模型把曲线当作可复述的标题模板。
- 当前 PromptAsset 把其他 beat 的标题作为结构化保留集合。若模型输出与保留集合冲突，必须进行语义重试；重试耗尽后仍冲突时直接失败，不能把原始输出降级保存。
- 每个中间合并结果与最终合并结果都要进行整卷标题完整性校验（重复、基础质量硬伤），校验失败不得触发中间工作区持久化、章节同步或正文生产；标题集中度按下一节的分级口径判定，不适用这条一票否决。

历史卷若已存在重复标题，标题修复必须逐 beat 重生，确保每次生成都能看到其他 beat 的保留标题。修复保存时通过 `syncToChapterExecution` 同步标题和规划字段，并保持 `preserveContent: true`、`applyDeletes: false`；已有正文是受保护资产，标题修复不得改写正文。

标题修复由导演命令队列串行执行。命令被领取后任务会进入运行态，这是当前修复命令自己的生命周期标记，运行时不得再把该状态误判为另一条并发任务；真正的并发保护应只由队列的活动命令约束负责。

单段生成默认不触发相邻卷 rebalance。只有本卷通过 `full_volume` 完成，或用户 / 导演显式要求校准相邻卷时，才运行相邻卷再平衡，避免每拆一段都扰动后续卷规划。

章节同步必须继续保护已有正文：自动保存走现有 `syncToChapterExecution` 路径，并保持 `preserveContent: true`、`applyDeletes: false`。重生某个 beat 时，已有正文章节默认锁定，系统只能更新无正文的规划字段。

### 拆章进度契约

拆章复用 `onPhaseStart` 阶段通知，并携带 `chapterProgress`（目标卷、完成章数、总章数、说明）。总量来自节奏板实际分配的章数；一个节奏段生成并通过中间标题校验后才计入完成量。整卷续跑把已完成的前缀节奏段计入起点，单段重生则从该段的零章开始。模型调用中的等待时间不能换算成虚构百分比。

手动生成通过原生成接口的 `Accept: text/event-stream` 接收这些通知；普通 JSON 请求保持原契约。完成帧必须在最终校验、必要的保存与章节同步成功后发送，不能把批次章数到达总量视为保存成功。前端沿原拆章操作链传递进度，在章节导航中显示进度条与保存状态；V1 自动导演沿用任务的 itemLabel / progress 投影。连接中断只报告中断，不自动重复发起生成。

V2 的整卷拆章步骤将同一通知写入本次 Run 的 `chapter_list_progress` 事件，携带步骤启动时的控制版本。读取投影只接受运行中的 `volume_chapter_list` 且版本相同的最新通知，通过 `DashboardView.chapterListProgress` 在本书导演台的当前阶段下展示；切换阶段、暂停、结束或重试后，旧通知不能冒充当前进度。批次章数不写产物台账、不增加阶段完成数，也不触发资料跟随跳转；到达总量仍显示校验保存中，只有原有保存和落账成功才完成阶段。手动工作区的局部 SSE 状态不能作为 V2 的进度来源，否则自动运行时用户只能看到阶段数。

导演内核仅允许 `steps/planning/volumeChapterList.ts`、`application/factsLoader.ts` 与 `domain/projection.ts` 以 `import type` 使用共享的 `VolumeChapterListProgress` 数据契约，避免为同一通知维护两套字段定义。此许可不包含 `volumePlanning` 中的规划函数、业务服务或运行时策略；架构边界测试须同时限制消费文件与类型导入形式，不能为展示进度放开整个共享模块。

### 章节标题多样性校验分级

背景：拆章提示词层对标题多样性问题有语义重试，重试耗尽后会降级接受原始输出；但合并卷层（`volumeChapterListGeneration`）曾对整卷标题做任意问题即抛错的断言，把提示词层的降级又拦了回来。当模型的标题分布稳定地贴在阈值上方（例如 10 个标题恒定产出 4 个「X的Y」、上限为 3 个）时，重试与恢复只是用同一分布反复重掷，整本书会确定性卡死在拆章步。

决策：标题校验按严重程度分三级，由 `chapterTitleDiversity.ts` 的 `assessChapterTitleDiversity` 统一判定，`getChapterTitleDiversityIssue` 只取问题文案、行为保持兼容：

- `blocking`：标题重复、第一人称、过长、梗概式标题等基础质量硬伤。任何阶段（包括中间合并）都直接失败。
- `severe`：单一表层骨架覆盖半数及以上标题（「X的Y」占比 ≥50%，或任一骨架超过 50% 上限）。最终合并时仍硬失败。
- `marginal`：骨架超出其上限至多 1 个且占比低于半数（「X的Y」上限为三成，10 章允许 3 个、4 个即边际；相邻同骨架连续 4 章且该骨架总占比低于半数同理）。最终合并时接受当前列表，并把发现作为质量债务记账。

执行规则：

- 集中度是整卷属性，只在最终合并判级；中间合并只拦 `blocking`，因为局部集中可能被后续 beat 稀释。
- 导演 V2 恢复一个已存满所有节奏段、仍标记为 `chapter_list_partial` 的卷时，若最终判定为 `severe`，原样重检会无限重现同一错误。恢复调用 `novel.volume.chapter_title_repair`，按已存摘要只为受影响且未绑定正文的章名生成替换。按章序校对返回结果，重新执行整卷标题与节奏覆盖校验，全部通过后才结束部分保存状态。保留原章 ID、人物排班及执行合同，供写手继续读取。
- 边际放行通过 `VolumeGenerateOptions.onChapterTitleDiversityDebt` 回调上抛，导演拆章步骤把它转成 StepResult 质量债务（code `CHAPTER_TITLE_DIVERSITY`，action `continue_with_warning`），进入既有质量债务仓储；保存后的标题仍可被 `getChapterTitleDiversityIssue` 检出，标题提醒与快速修复入口照常工作。
- 提示词口径必须与校验数字一致：「X的Y / X中的Y / 在X中Y」最多约三成（10 章最多 3 个）、任一单一骨架不超过一半、相邻同骨架最多连续 3 章。不要在提示词里混用两套数字。
- 不要把边际带宽放宽到半数及以上：占比过半意味着整批标题的句法多样性已经塌陷，必须重写而不是记账。

### 章节标题润色（可选槽位与手动精修）

`novel.volume.chapter_title_repair` 仍保持只读并专责兜底修补 `severe` 句式失衡；针对作者希望自定义章节标题风格、或在拆章后进一步打磨平淡章名的诉求（Issue #409），系统独立新增可编辑槽位资产 `novel.volume.chapter_title_polish@v1`：

- **可编辑槽位**：在提示词工作台开放 `chapterTitle.polishStyle`（标题风格与吸睛要求）与 `chapterTitle.avoidPatterns`（避坑与禁用套路），支持全局或单书覆盖，中英文自动切换默认规则。
- **AI 自主判断**：由模型按每章既定摘要输出 `needsPolish`，已有张力与区分度的章名原样保留，仅润色平淡或重复章名；严禁在服务层用硬编码关键词表覆盖模型决定。
- **默认关闭与非阻断**：`polishChapterTitles` 在对话开书与 V2 导演台启动项均默认关闭（不额外增加默认模型调用）；开启后同时覆盖整卷拆章与 JIT 章节路线窗口，仅润色本次新生成的未写章名，若润色调用失败则记录警告并回退原章名，绝不阻断自动导演。
- **手动触发保护边界**：卷规划工作台提供「润色未写章名 / 润色本段未写章名」手动入口（`POST /api/novels/:id/volumes/:volumeId/polish-chapter-titles`），执行以下并发与一致性契约：
  - LLM 润色调用前记录基线 `activeVersionId` 及目标章节的 `title` / `summary`，仅对未写正文的章节发起模型请求。
  - 模型返回后进入单次卷工作区事务重读最新激活版本与 `Chapter` 行：若激活版本已切换（`version_switched`），整批放弃落盘并原样保留新激活版本；逐章校验若目标章在等待期间已写入正文（`drafted_concurrently`）、标题已改动（`modified_concurrently`）或摘要已改动（`summary_modified_concurrently`），跳过该章并记入 `skippedOrders`，不覆盖其他章节的并发编辑。
  - 仅在有实际生效补丁时，于同一事务内同步更新卷工作区与未写正文的 `Chapter.title`（任一步失败整事务回滚，避免大纲与正文标题分裂）；前端结合 `polishedCount` 与 `skippedOrders` 区分全部完成、部分跳过、全部跳过和无需改动，并在存在跳过时刷新工作区状态。

### 统一写入守卫与版本快照恢复预览（Issue #415 阶段 1）

为防止异步 AI 生成、规划重生成、局部重写、AI 改书、后台账本补全和版本恢复静默覆盖作者修改，系统建立统一写入守卫领域契约（`shared/types/writeGuard.ts`、`server/src/services/novel/writeGuard/`）：

- **统一守卫评估**：`evaluateWriteGuard` 按目标类型、目标 ID、字段、来源版本（激活规划版本 ID、内容哈希或更新时间）、预期基准值、人工锁定与正文保护状态统一返回 `apply | skip | conflict | pending_confirm` 与标准跳过原因，并由 `summarizeWriteGuardOutcomes` 汇总为 `WriteGuardSummary`。跳过项不计入成功数，并附带前后差异及 `canRegenerate` 标记。
- **规划重生成并发合并**：`generateVolumes` 落盘前通过 `volumeRegenerationGuard.ts` 在事务内重读最新激活版本、已写正文及大纲保留字段；激活版本切换时整批阻止跨版本覆盖，同版本内等待期间的作者无关修改完整保留，冲突字段自动跳过并在来源页提供重新生成入口。
- **局部重写与 AI 改书、后台补全**：局部重写预览携带 `sourceVersion`（含 `contentHash`、`updatedAt`、`manualLocked`），保存端支持 `expectedContentHash` 校验；AI 改书与后台账本补全复用统一守卫汇总并在冲突错误 details 中返回 `writeGuardSummary`。
- **版本快照 v2 与只读恢复预览**：`NovelSnapshot` 兼容扩展 `meta`（来源、范围摘要、关联激活规划版本、独立大纲修订 ID、世界切片摘要）；恢复前通过只读接口 `GET /api/novels/:id/snapshots/:snapshotId/restore-preview` 展示受影响章节、人工锁定项、关联卷规划、大纲绑定、世界切片及受影响角色声线原句；执行恢复时默认跳过未变动项与人工锁定章节，并先自动创建 `before-restore-...` 备份。
- **来源页汇总边界**：已应用、已跳过和待确认明细只在创作来源页（分卷章节列表、AI 改书面板、版本历史）汇总并触发重新生成；运行记录（任务中心）继续保持只读状态与来源跳转，不承载写操作。

### Auto-Director Readiness Projection

自动导演使用两个投影语义，不把它们混成一个旧的 `chapterListReady` 判断：

- `beatChapterListReady`：当前执行窗口需要的 beat 已经生成并可 sync / 细化 / 开写。
- `volumeChapterListComplete`：本卷 beat 全部生成完成。

全书或卷级自动推进可以在 `beatChapterListReady = true` 且 `volumeChapterListComplete = false` 时进入当前 beat 的章节细化和执行；当前窗口完成后，恢复点应回到 structured outline，继续生成下一个未完成 beat。这样长卷不会因为后半卷标题还没生成，就阻塞第 1 段的正文生产。

`resolveStructuredOutlineRecoveryCursor` 需要识别第一个未完成 beat，并在允许 partial ready 的自动执行路径中只选择已完成 beat 覆盖的章节。checkpoint 修复和继续运行逻辑必须保留 `volumeChapterListComplete = false` 的事实，避免把当前 beat 执行完误判为整卷 / 全书 workflow completed。

### Change Impact Scope

角色注入、局部修订和卖点调整遵守“未写范围最小扰动”：

- 已有正文覆盖的 beat 标记为 `locked_with_draft`，默认不重拆、不改写正文。
- 已生成章节但没有正文的后续 beat 标记为 `stale`，适合重排参与者、补接新角色或刷新规划字段。
- 尚未生成章节的后续 beat 标记为 `pending`，默认动作是把变化接入后续未写段。

UI 和导演事实摘要可以展示 `affectedBeats`、`staleBeatCount`、`lockedBeatCount`、`defaultImpactAction` 和 `advancedImpactActions`，但这些都是投影 / 决策摘要，不需要数据库迁移。只有结构级角色或全局卖点变化明显影响整卷战略时，才提示高级动作，例如重跑节奏板或卷战略。

### V2 卷内计划张力的受控编辑

导演 V2 的分卷页和节奏段页可以调整本卷计划冲突强度。这次保存只更新 `VolumeChapterPlan.conflictLevel` 与 `conflictLevelSource`，并同步当前激活 `VolumePlanVersion` 里的同一字段，让 V2 工作台和旧版节奏拆章看到同一条曲线。信息揭示、章纲、场景卡和已保存正文都不在这次保存里改写。不新增数据库字段。

- 已写正文的章节沿用 V2 工作台的正文判断：有非空正文即锁定，只含空白不算已写。请求里只要包含这类修改，整次保存拒绝，不部分写入。
- 手动改点记为 `conflictLevelSource = "user"`。把单章、当前节奏段或整卷交还 AI 时，必须携带当前已保存的 `conflictLevel` 且 `conflictLevelSource = "ai"`，才允许从 `user` 回到 `ai`。同一轮里先拖动再交还，按已保存强度交还；还没保存的拖动会撤销。空来源不能清掉已有的手动固定点。缺值保持 `null`，不能补成 0。
- 保存成功后返回本次改过的未写章纲，以及从最早变更章开始、尚未写正文且场景卡里已有读者体验合同的章节。界面只提示作者复核，不自动重写章纲或正文。
- 后续拆章和重规划继续走 `volumeRegenerationGuard.ts` 的 `manualLock`。AI 用另一个数值重写时必须保留作者锚点。
- 接口是 `PUT /api/director-next/novels/:novelId/volumes/:volumeId/tension-curve`。保存会推进分卷、章节计划和激活版本的更新时间，使 V2 工作台的规划版本号变化。

## Downstream Gap

卷规划的价值最终要进入章节执行。当前已存在 `VolumeWindowContext.keyMilestoneGuards` 字段，但卷规划服务尚未完整填充它。这个缺口会导致章节生成仍可能提前兑现后续里程碑或重复卷级高潮。

后续修复应让 skeleton 或 beat sheet 生成关键里程碑守卫，并在 `volume_window` 上下文中注入目标章节范围、事件、禁止提前兑现点和节奏说明。

## Related Modules

- `shared/types/volumePlanning.ts`：动态卷数区间、hard/soft 范围和作者控制权计算。
- `shared/types/volumeBeatSlots.ts`：节奏板固定职能槽位、别名归一与展示文案。
- `server/src/services/novel/volume/volumeGenerationOrchestrator.ts`：strategy、critique、skeleton 的运行顺序和 fixed count 传递。
- `server/src/services/novel/volume/volumeGenerationHelpers.ts`：scope readiness 与 strategy/skeleton 合并规则。
- `server/src/services/novel/volume/volumeWorkspaceDocument.ts`：工作区 readiness。
- `server/src/services/novel/director/recovery/novelDirectorStructuredOutlineRecovery.ts`：自动导演 structured outline 恢复点、partial beat-ready 投影。
- `server/src/services/novel/volume/volumePlanChangeDetection.ts`：卷级变更和后续 beat 影响范围投影。
- `server/src/app/director/volumeTensionCurve/`：V2 卷内计划张力的受控保存、已写正文拦截和复核提示。
- `server/src/services/novel/dynamics/CharacterDynamicsMutationService.ts`：角色动态变更后的后续未写 beat 影响记录。
- `server/src/prompting/prompts/novel/volume/strategy.prompts.ts`：卷战略 PromptAsset。
- `server/src/prompting/prompts/novel/volume/skeleton.prompts.ts`：卷骨架 PromptAsset。
- `server/src/prompting/prompts/novel/volume/beatSheet.prompts.ts`：节奏板 PromptAsset（固定槽位 + 动态短标题）。
- `docs/wiki/prompts/novel-generation-quality-guards.md`：卷级关键节点守卫缺口。
