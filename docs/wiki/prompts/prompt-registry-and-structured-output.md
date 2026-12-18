# Prompt Registry 与结构化输出

## 背景

项目是 AI-native 小说生产系统。意图识别、任务分类、规划、路由、工具选择、质量判断和修复建议都应依赖 AI 的结构化理解，而不是关键词和硬编码分支。

历史上，产品级 prompt 容易散落在 service 里，伴随本地 `JSON.parse`、try/catch 修复和局部 normalization。这样会让结构化输出、repair、语义重试、上下文要求和治理元数据无法统一审计。

## 决策

`server/src/prompting/` 是新增产品级 prompt 的唯一治理入口。产品级 prompt 必须作为 `PromptAsset` 注册，并通过统一 runner 执行。结构化输出使用 schema、JSON repair 和 semantic retry 处理；确定性代码只做输入校验、安全边界和已结构化输出后的处理。

## 当前规则

- `director.issue.assessment` 只负责把无法由确定性安全检查直接编码的问题结构化为稳定问题码、1～8 风险分、证据与建议动作。业务服务不得根据异常消息关键词或正则猜测问题类型；已知的空正文、明确重规划、保护内容和数据完整性信号可以直接提供稳定问题码，再由统一治理服务应用策略。
- 风险评估失败不能生成虚构分类。确定性调用方提供的问题码仍然有效；只有 `runtime.unclassified` 允许 AI 改判为更具体的稳定问题码。安全锁定规则在结构化评估之后执行，AI 建议不能越过全书继续规则或数据安全底线。

- 新增产品级 prompt 必须放在 `server/src/prompting/prompts/<family>/`。
- 新增产品级 prompt 必须在 `server/src/prompting/registry.ts` 注册。
- 新增产品级 prompt 还必须进入提示词管理目录，能够被检索、查看版本、预览实际上下文并执行受控测试；只完成 Registry 注册不等于完成提示词管理纳管。
- Prompt 工程完善的最高优先级是正文写作提示词，尤其是 `novel.chapter.writer` 及其直接依赖的章节写作上下文。规划、审校、修复、Workbench 和可视化工具的改动都应服务“能稳定产出可用正文”这一主目标；如果资源有限，优先保证正文写作 prompt 的上下文完整、角色硬事实准确、章节任务清晰、风格约束可控、章末钩子可执行。
- `PromptAsset` 必须提供 `id`、`version`、`taskType`、`mode`、`language`、`contextPolicy`、`render()`，结构化 prompt 还必须有 `outputSchema` 或等价校验。
- 提示词版本变化必须同时更新 `registry/promptAssetLoaderEntries.ts` 的声明键、固定版本的契约测试和工作台样例键。注册表运行时纠正旧声明只用于兼容，不能替代源码一致性；验收还应检查新版本的 `readCreationFlowTemplate` 能返回样例，而不只验证生成调用成功。相关短篇契约检查进入 Server Quality 门禁，避免绿色 CI 遗漏版本固定的失败用例。
- 创作语义判断必须 AI-first。角色身份承接、隐藏身份、题材理解、故事职责、质量风险、下一步动作、修复建议等产品语义，不得用正则、关键词表、固定字符串片段、字符比例或手写分支来判断或阻断流程；这类能力应进入 PromptAsset、结构化输出 schema、semantic retry 或 AI 评估链路。
- 确定性代码只允许处理结构契约和安全边界，例如必填字段、枚举归一、ID 是否存在、数组长度、权限和数据保护。确定性质量闸门可以指出“缺少 protagonist / gender / 必填字段”这类结构问题，但不能判断“是否承接了某个题材身份”“名字是否像功能位”“语言是否像英文残留”等创作语义。
- 结构化输出使用 `runStructuredPrompt`，纯文本使用 `runTextPrompt`，流式能力使用对应 stream runner。
- 角色资料影响检查由 AI 选择候选资料和涉及的正文段落。服务端用候选 ID 和段落编号取回本次检查的原文及更新时间，作为预览和保存校验的依据。正文建议进入核对清单，由作者审阅。
- JSON 解析、schema 校验失败由 repair policy 处理；JSON 合法但业务语义不合格由 semantic retry 处理。
- 同一结构化结果中承担不同职责的字段必须在 `postValidate` 中保护其最小差异边界。比如章节目标在去除空白后与章节摘要或本次修正前的章节目标完全相同时，目标输出无效：应把失败原因交给 `semanticRetryPolicy` 重新生成；重试仍失败时中止本次写入并保留已保存内容，不能让一个字段静默覆盖成另一个字段或沿用无效草稿。
- 自动导演关键路径优先使用职责单一的小型结构化合同。开篇世界切片、路线窗口和下一章执行合同应分别约束，不要为了减少代码步骤把整本世界、全角色、整卷章节和执行细节塞进一个巨型 JSON。拆分的目标是降低 repair 面积和首章前耗时，不是复制生产链。
- 自定义高级模板或业务上下文只能影响提示词正文。运行时必须在模板编译后强制追加 JSON skeleton、完整 Schema 和 repair 合同，用户模板不能覆盖这些结构安全边界。
- 所有通过 registry runner 执行的 PromptAsset 都必须产生 prompt quality telemetry，用于观察 repair 率、semantic retry 率、空输出率、上下文 token 预算、输出长度和耗时。业务服务不得绕过 runner 自行吞掉 postValidate 失败；语义失败应通过 `semanticRetryPolicy` 重试，或通过明确的 `postValidateFailureRecovery` 降级。
- 章节列表、卷级拆章这类规划 prompt 可以在结构化输出后增加轻量业务质量闸门，用于拦截空泛摘要、连续被动推进、第一人称长句章名、缺少主角主动行动或缺少阶段兑现 / 钩子的章节段。质量闸门只负责指出结构化结果的问题并触发重试，不能替代 AI 做章节规划，也不能用关键词分支生成章节内容。
- Prompt 中展示给模型的状态名、枚举名和示例必须与 schema 可接受值一致。上下文里如果存在历史别名或业务口语值，例如 `active` 表示已推进但未兑现，应在 prompt 明确转换规则，并在 schema preprocess 中做确定性归一，不能把同一类别名反复交给 LLM repair。
- 高频评估类结构化 prompt 必须同时具备完整 JSON skeleton、受限枚举表、非空示例和 schema preprocess。章节接收闸门、章节任务单质量门禁这类 prompt 不能只在自然语言里描述“可用 / 可修 / 阻断”，必须把 `status`、`verdict`、`issues.target`、`confidence` 等字段的合法值写入 system prompt，并在 schema 边界归一常见别名，例如 `acceptable -> accepted`、`pacing -> semantic`、`85 -> 0.85`。
- 抽取类 schema 如果用字符串承载“可读状态值”，必须在 PromptAsset 中明示数值也要按字符串输出，并在 schema 层对已经结构化的数值 / 布尔标量做确定性字符串化。典型场景是时间线 `stateChanges.before/after`：差评值、评分、倒计时等是剧情状态，不是计算字段，进入连续性账本时应保存为 `"19"`、`"5"` 这类可读文本，避免每次抽取都把合理数值输出推给 JSON repair。
- 聚合型结构化 prompt 必须列出所有受限 enum 字段，不能只列最容易出错的字段。章节资产抽取这类一次性输出多个子账本的 prompt，应同时约束 `updateType`、`resourceType`、`narrativeFunction`、`scopeType`、`syncPlan` 等字段；否则模型会用语义合理但不被 schema 接受的自然分类词，导致后台任务被 Zod 校验失败卡住。
- 结构化输出后的确定性归一只用于字段别名、枚举别名和兼容旧形状，例如把 `pacing` 映射为接收闸门的 `plot`、把 payoff `active` 映射为 `pending_payoff`、把字符串风险转成 `{ code, severity, summary }` 对象。不能用这种归一替代 AI 对剧情事实、风险等级或下一步动作的判断。
- 当结构化 Prompt 要求 AI 从候选目录中选择稳定 ID 时，目录必须明确区分“候选序号”和“真实 ID”，并要求原样返回真实 ID。若模型仍把纯整数候选序号写入 ID 字段，schema 应先把 JSON 数字确定性转成字符串，`postValidate` 再按本次已传入的有序候选数组做确定性映射；精确 ID 必须优先，零、负数、非规范整数、越界序号和任意未知值必须继续拒绝并进入 semantic retry。该映射只修复已经结构化的目录引用，不能根据名称、关键词或描述猜测选择结果。
- 章节接收闸门、时间线抽取和章节资产抽取都属于高频后台结构化 prompt，示例必须覆盖非空对象数组。`missingObligations`、`hooks/possibleHooks`、资源变化等字段不能只给空数组示例，否则模型在发现真实问题时容易自造字段或把对象压成字符串。
- 事实抽取类 prompt 不继承创作温度。时间线、章节资产 delta、接收闸门等用于审校或账本写入的调用应在 service 层钳制低温，避免自动导演高创造温度放大 schema drift。
- JSON repair 日志应保留 `promptId`、`schemaPaths`、`repairAttempt` 和 `validationError`。诊断 repair 率时先按 `promptId + schemaPath` 聚合，判断是 prompt 示例、枚举合同、上下文污染还是模型路由问题。
- 原生 JSON 格式是接口能力，不是模型名称能力。只有官方直连接口（或未覆盖的官方默认接口）可以按内置 provider profile 启用 `json_schema` / `json_object`；任何自定义或聚合 OpenAI 兼容地址即使模型名带有 `deepseek`、`glm`、`kimi` 等前缀，也必须先使用 `prompt_json`。模型路由连通性检测会实际验证协议与结构化格式，并把验证成功的格式保存为该路由偏好；禁止仅因新增型号或名称别名而把自定义接口升级为原生格式。
- JSON repair 必须接收目标 JSON Schema，不能只依赖原始校验错误推测字段结构。尤其在原始文本无法解析、`schemaPaths` 为空时，完整 schema 是修复模型恢复必填字段、嵌套对象和枚举合同的唯一可靠依据。
- 需要备用模型的结构化 Prompt 可以单独声明 `fallbackRepairPolicy`。主模型允许的修复次数与备用模型不必相同：备用模型本身是降级路径，默认先完成一次结构化尝试，只有明确需要时才重复发送完整上下文，避免在章节预算边界上重复消耗。
- repair 不应无限量回放损坏输出。遇到超长重复、乱码或退化内容时，应保留足够的前缀与尾部用于恢复语义，同时压缩中间异常内容，避免损坏文本继续污染修复上下文。
- 开书灵感、短方向候选这类“小结构、强创作上下文”的任务，通用 JSON repair 可能只恢复字段结构，却丢失用户已选题材、推进方式和方向差异。此类 PromptAsset 应限制采样温度与输出预算、给出完整非空数组示例；原始输出退化或结构损坏时，优先携带原始业务上下文重新执行已注册 Prompt，而不是让无业务上下文的 repair 补造一组新内容。传输错误不能用内容重试掩盖模型连接问题；结构化调用只可按“模型路由管理”的全局重试次数，对尚未取得可信输出的服务端错误、超时或连接中断执行有限重试，默认 1 次、最多 3 次。达到次数后才可切换已启用的备用模型或返回来源页恢复；每次重试必须沿用同一 Prompt 与结构合同，并在 AI 实况中留下独立调用记录，不能伪造成功或把它当作 JSON repair。
- 长列表与多层对象类 PromptAsset 必须同时控制字段长度、数组规模和调用级输出预算。仅声明“严格 JSON”不能防止模型把说明文字塞进字段或在闭合括号前持续生成；可以按卷、节拍或片段拆分的结果，应优先分段生成并持久化。
- 空模型响应不属于 JSON 或 schema 修复问题。普通和流式结构化入口在原生 JSON 模式返回空内容时，都应先用同一模型、同一 Prompt 和同一 Schema 降级到 `prompt_json`；降级后仍为空，按 `empty_response` 进入既有备用模型边界，不按网络错误反复重连，也不为同一策略链再加一轮整链重试。多种结构化方式都返回空时，错误仍是 `empty_response`，但说明必须写成渠道空响应，并点名实际试过的方式，避免看起来像格式或内容校验失败。空响应说明在拿得到证据时要带上结束原因、HTTP 状态，以及是只收到思考内容还是正文和思考都没有，用来区分上游空包和思考参数问题。只有思考且长度耗尽、正文长度截断分别归为 `reasoning_budget_exhausted`、`output_budget_exhausted`，真实传输异常才归为 `transport_error`。repair 没有原始语义可保留，禁止用空对象补造必填业务内容。
- 支持开关思考模式的模型执行结构化任务时，应由 provider capability profile 显式关闭思考模式，避免推理预算耗尽后没有最终 JSON。新模型别名接入时必须同步验证其思考开关、结构化 profile 和实际请求参数，不能只把模型名加入下拉列表。DeepSeek 当前官方名 `deepseek-flash` / `deepseek-pro` 与旧名 `deepseek-v4-flash` / `deepseek-v4-pro` 必须按同一套思考开关处理。
- GLM 4.5 及以上模型在官方兼容端点执行结构化任务时，必须通过 `thinking: { type: "disabled" }` 关闭思考。`enable_thinking: false` 是 Qwen 兼容参数，不能复用于 GLM；聚合或未知代理端点仍按自身已验证的能力处理。
- Semantic retry 必须把原始业务失败原因传回重试 prompt，并指明需要整体重排还是局部修正。章节列表、卷级拆章这类结果如果因为标题同构、章节功能重复、摘要空泛或结尾牵引不足被拒绝，重试指令应要求重排整组标题骨架和章节功能分配，而不是只替换被点名的一章。
- editable slots 只能开放低风险表达层内容，不能覆盖 schema、postValidate、taskType、mode、contextPolicy、工具目录、审批边界或 required context。
- Prompt Workbench 的「常用调整」只能把 `PromptAsset.slots` 呈现为可编辑项。`replace`、`token`、`append`、`choice` 和 `toggle` 可以映射成不同控件，但保存仍必须走 slot override；完整模板编辑只对声明 `advanced_template` 能力的正文提示词开放；contextPolicy 和 schema 始终不能自由编辑。
- Prompt Workbench 的上下文注入面板只读消费 `preview.context.blocks`、`selectedBlockIds`、`droppedBlockIds` 和 `summarizedBlockIds`。常用调整模式不常驻展示该诊断面板，因为用户不能在该模式调整上下文；完整模板模式通过“查看资料引用”展开上下文引用，用于插入稳定 token 和检查必需上下文。`chapter_mission`、`character_hard_facts`、`obligation_contract`、`style_contract` 等 required 或关键生成上下文必须显示锁定状态，不能在前端提供关闭 required context 的入口。
- 正文效果实验室是 `novel.chapter.writer` 的作者入口，不维护独立 Prompt 或生成链。它必须复用 Prompt Workbench 的本书模板、真实章节上下文、预览编译和受控测试接口；从章节编辑器进入时自动带入小说与章节，试写结果不得保存为章节正文或推进自动导演。
- Prompt Workbench 在“本书”范围下如果同时选择了小说和章节，预览必须优先使用该小说章节的只读上下文；只有没有真实章节或无法装配真实上下文时，才允许通过 `executionContext.metadata.extraContextBlocks` 提供示例资料块。示例块只服务预览，不保存为用户覆盖，也不能替代正式运行时的 Context Broker / resolver。
- `novel.chapter.writer` 的 Workbench 预览必须注入只读 `chapterWriteContext`，并通过默认 Context Broker 解析出 `book_contract`、`chapter_mission`、`timeline_context`、`previous_chapter_hook`、`character_hard_facts`、`obligation_contract`、`volume_window`、`participant_subset`、`local_state` 和 `style_contract`。预览按钮不得调用会补写章节计划、推进自动导演或修改小说数据的生成装配器；如果只能使用降级上下文，诊断信息必须说明来源边界。
- Prompt Workbench 的测试产出是预览之后的受控执行入口。它可以用当前未保存的 slot 草稿或高级模板草稿调用 LLM，并允许用户为这次测试选择 provider、model、temperature 和输出上限；但它仍必须先走注册 `PromptAsset`、Context Broker、slot/template 编译、结构化 schema 和 repair 策略。测试产出不得接受任意自由 system prompt，不得改写 `contextPolicy`、schema、postValidate、semantic retry 或 required context。
- 文本类 Prompt 的测试产出应通过 SSE 将模型增量直接展示给用户，减少长正文试写的等待感；流式请求仍使用同一份已编译的 Prompt、上下文和模型路由，结束后不得写入章节正文或推进生产链。结构化 Prompt 必须等待 schema 校验、repair 和语义规则完成后再展示最终结果，不能把未校验的 JSON 片段当作可信测试结论。
- `PromptAsset.contextRequirements` 中声明的每个 required group 都必须能被默认 Context Broker 解析，或在真实调用路径中通过 fallback blocks 明确补齐。像 `chapter_boundary`、`structure_obligations` 这类审校必需上下文，不能只写在 prompt 文案或前端示例里，必须有后端 resolver / context block 产出路径。
- Prompt Workbench 的官方版本库以代码注册的 `PromptAsset.slots` 为可信来源。官方当前版只能读取槽位默认值、hash、版本号和 changelog；不得把数据库里的自由编辑文本当作“官方 prompt”，也不得开放 schema、contextPolicy、required context、postValidate 或审批边界给用户覆盖。
- 正文写作高级模板是受控专家能力，允许正式正文生成 Prompt 在明确的作品范围覆盖 `system` / `human` 模板。它服务成熟用户对正文写作表达和上下文摆放的精细控制，不改变 `PromptAsset.id/version/taskType/mode`、schema、postValidate、contextPolicy 或正文输出形态。
- 正文写作高级模板的目标范围包括所有正式正文生成 Prompt，而不是永久限定在 `novel.chapter.writer`。长篇章节、短篇片段及后续新增的叙事正文 Prompt 都必须支持安全槽位编辑和高级 System / Human 模板编辑；尚未接入的 Prompt 属于能力缺口，应通过 PromptAsset 能力声明统一接入，不能继续在前端累加 Prompt ID 特判。
- 正文 Prompt 必须把平台写法作为正式可观察上下文。平台写法控制节奏、段落、冲突与回报密度、关系线权重和结尾牵引，不得覆盖人物硬事实、世界规则、当前任务或已确认情节。完整规则见《平台写法配置与正文 Prompt 可编辑合同》。
- 高级模板只能通过稳定 token 引用上下文、运行变量和槽位，例如 `{{context.chapter_mission}}`、`{{input.chapterTitle}}`、`{{slot.writer.tonePreference}}`。未知 token、未注册 context group 或非法 slot key 必须在预览或保存前被拦截，不能进入可启用版本。
- `novel.chapter.writer` 的 required context 在高级模板中仍是最低安全边界。用户可以决定 `book_contract`、`chapter_mission`、`timeline_context`、`previous_chapter_hook`、`character_hard_facts`、`obligation_contract`、`volume_window`、`participant_subset`、`local_state`、`style_contract` 的摆放位置；如果模板没有显式引用某个 required group，运行时必须在 human message 末尾追加必需上下文保底区块。optional group 只有被模板显式引用时才注入。
- `novel.chapter.writer` 最终发送给模型的上下文正文必须面向写作任务可读。`{{context.xxx}}` 和保底 required context 可以在模板、诊断和结构字段中保留原始 group key，但渲染到 human message 时，区块标题和主要字段应使用中文标签，例如 `timeline_context` 显示为 `时间线`、`Title` 显示为 `标题`、角色状态显示为 `目标 / 状态 / 情绪`。内部数据库 ID、风格规则 id 和 `effective_style_profile_id` 这类调试字段不得进入 writer-facing 正文上下文；如需排查，应保留在 diagnostics、日志或专用 meta 文本中。
- 高级模板版本历史属于本书覆盖数据，不是官方版本库。每次保存创建不可变版本并设为 active；回滚只切换 activeVersionId；恢复官方模板只把 mode 切回 `official` 并保留历史版本，真实生成随即回到 `PromptAsset.render()`。
- Slot override 的解析优先级固定为：本书覆盖或本书 `official_default` 标记 > 全局覆盖 > `PromptAsset.slots` 官方默认。旧数据中只有 `{ value, baseHash }` 的槽位视为 `custom`，保持兼容。
- Prompt slot 或高级模板新增持久化模型时，PostgreSQL 与 SQLite schema、迁移和桌面运行时迁移验证必须同步提交。只有 Prisma schema 而没有增量迁移，会让已安装桌面版启动正常但在首次保存时稳定报缺表错误。
- `official_default` 只表示“当前作用域明确采用官方默认值”。全局层保存官方默认值应删除该槽位覆盖；本书层保存官方默认值时，如果全局层存在自定义覆盖，必须写入 `official_default` 标记来遮蔽全局值；如果没有全局覆盖，则删除本书覆盖即可。
- “恢复官方当前版”必须通过官方恢复动作处理，而不是简单删除本书覆盖。删除本书覆盖的含义是回到继承链；在有全局覆盖时，这会重新继承全局值，不等于恢复官方默认。
- “保留我的设置”只能更新当前槽位的 `baseHash/baseVersion`，用于确认用户接受自己的覆盖与当前官方版本的差异；不能顺手改写官方默认值、schema 或上下文策略。
- 旧未纳管 prompt 路径被触碰时，默认先迁入 registry，再扩展能力。
- 推进模式库的“扩展”属于正式产品 AI 能力：它必须由注册 PromptAsset 同时读取选定根模式、现有同级模式和整库摘要，再输出可直接落库的完整 profile 候选。不能在前端按名称相似度或固定类别补齐，更不能把“扩展”退化为只换名称的子类生成。候选保存仍必须通过既有两级树、重复名称与 profile 校验。
- 小说封面 Prompt 的默认产品目标是“带准确书名的完整竖版封面”，不是无文字主画面。Prompt 必须同时提供唯一书名、简体中文准确渲染、清晰高对比度排版和禁止副标题/作者名/水印的约束；负面提示词只能拦截乱码、错误书名等文字质量问题，不能把“文字/书名”整体列为禁止项。

批准例外：

- `server/src/llm/structuredInvoke.ts` 内部 JSON repair。
- `server/src/llm/connectivity.ts` 这类连通性探针。
- 阶段性保留的 stream bridge，例如 `graphs/*`、`routes/chat.ts`、`services/novel/runtime/*`。

这些例外不是新增 prompt 的默认入口。触碰例外文件时，优先评估能否迁入 PromptAsset + runner；暂时不能迁入时，应补齐等价的 prompt telemetry bridge，避免形成不可观测的第二套 prompt 执行路径。

## 工作台的编辑与应用边界

### 背景与决策

作者需要先理解和调整写作要求，再决定将模板用在哪本小说。把阅读模板与选择小说绑定，会遮住主要编辑内容，也容易混淆默认要求、模板草稿和本书设置。因此工作台分别处理低风险设置、完整模板编辑和应用范围，不复制正文生产链。

开书前执行的提示词还没有小说 ID。此类资产可声明 `management.slotScope: "global"`，编辑器只提供「所有小说」范围，服务端用全局规则渲染。例如「开书候选书名」用可替换的文字段落承载取名方法、风格示例和首选标准。首次生成与重做标题组读取同一份设置，故事资料和输出字段由运行时提供。预览传入独立的示例候选，草稿只影响当次预览和测试，保存后才应用到后续命名。

同一提示词 ID 保留多个版本时，只按 ID 读取编辑定义要选最高的数字版本，显式指定版本仍读取该版本。否则先加载只读旧版会让新版在目录里显示可编辑，却在保存或正式生成时找不到对应规则。

### 当前规则

- 常用调整按注册槽位呈现写作方式、主要调整和补充要求。目录按 `slotSupported` 与 `supportsAdvancedTemplate` 展示可调整项，完整目录与搜索仍覆盖只读提示词。不得根据提示词 ID 在前端另建权限表。
- 读取完整模板的 GET 接口允许省略 `novelId`，此时从注册的官方模板返回内容，不查询本书模板数据库。保存、恢复官方版本和启用历史版本仍必须指定小说；无小说的草稿不代表全局高级模板覆盖。
- 完整模板草稿按提示词与小说范围隔离，未绑定小说使用独立的页面内草稿。查询重新获取、切换提示词或切换范围不能覆盖草稿；保存响应只清除对应的已提交草稿，不能清除其他范围或提交之后的新编辑。离开或刷新整个页面不会保留这些内存草稿，界面应明确说明。
- “保存到小说”直接提交正在编辑的草稿与所选目标小说，不先切换查询范围。先切换范围再保存可能把草稿替换成该书已存模板。保存失败必须保留内容；成功后更新目标小说的缓存与版本。
- 未选择小说时，工作台使用 `workbench/samplePreviewContext.ts` 内的虚构示例资料。示例只属于预览与受控测试，禁止进入正式生成、章节保存或自动导演。不得伪造小说或章节 ID 触发真实数据库查询。
- 示例资料覆盖模板与注册资产声明的必需上下文；调用方提供了明确上下文时不能用示例悄悄补齐缺项。所选小说优先走只读真实上下文装配。模板编译、未知引用检查、必需资料保护以及结构化输出 Schema 均保持生效。
- 短篇的 `production_foundation` 与其他声明的必需组一样，必须在默认 Context Broker 注册解析器；只有数据生成端产出资料、不注册消费端解析器，会造成资料存在但预览与测试仍报告缺失。
- 切换提示词、小说、章节、模拟场景或编辑模式时清除旧预览和测试结果，取消原流式展示，避免将上一范围的输出误认为本次结果。真实模型测试需由用户触发，结果不写入小说正文。

### 相关模块

- `client/src/pages/promptWorkbench/`：页面分层、草稿生命周期、预览与应用。
- `server/src/prompting/templates/`：官方模板、版本持久化、编译与必需上下文保护。
- `server/src/prompting/workbench/`：真实资料的只读装配与独立的示例资料。
- `server/src/prompting/context/runtimeContextResolvers.ts`：按声明解析实际资料，不决定创作语义。

## 示例

推荐做法：

- 新增章节接收闸门时，先定义结构化输出 schema，再注册 `PromptAsset`，最后由服务消费结构化结果。
- 新增意图识别能力时，扩展 AI schema 和工具合同，不加关键词 fallback。
- 角色阵容质量不足时，修角色准备 PromptAsset、结构化 schema、postValidate / semantic retry 或上下文块，不在 service 中新增关键词、正则或字符比例判断。
- Prompt Workbench 预览只读返回 messages、上下文块、缺失 required groups 和 trace preview，不保存运行时 override。
- Prompt Workbench 测试产出用于保存前验证当前草稿。结构化 prompt 应返回 schema 校验后的 JSON、repair 次数和诊断；文本 prompt 应返回模型文本。测试结果可以帮助判断提示词调整是否有效，但不能写入小说正文、推进自动导演或替代正式章节执行链。
- 某本书需要摆脱被改坏的全局“章末钩子”时，应在本书层写入 `mode: "official_default"`。这样预览、运行时渲染和后续生成都会使用 `PromptAsset.slots` 的官方默认章末钩子，而不是全局覆盖。
- 用户只想撤销本书自己的改动、继续继承团队/全局设置时，应清除本书覆盖；如果全局设置本身被改坏，则应使用“恢复官方当前版”。
- 成熟用户要把“角色硬事实”提前放到 human message 开头时，应在正文写作高级模板中插入 `{{context.character_hard_facts}}`；如果同时没有插入 `{{context.style_contract}}`，系统会在 human message 末尾追加风格合约保底块。
- 某本书试验过激写法后想回到官方正文 prompt，应使用“恢复官方模板”。这不会删除历史版本，后续仍可回滚查看，但真实生成会重新使用 `PromptAsset.render()`。

禁止做法：

- 在 service 内直接拼 `systemPrompt/userPrompt` 后调用裸 LLM。
- 在业务文件里新增一套本地 JSON 修复和 schema 分支。
- 让 Prompt Override 直接替换整段系统提示词或结构化输出 schema。
- 让测试产出接口接受任意 messages 或自由 prompt，绕过注册提示词、Context Broker、slot/template 编译和结构化输出治理。
- 把高级模板扩展到审校、规划、修复或全局范围，或让高级模板编辑 contextPolicy、schema、postValidate、模型参数和返回结构。
- 在高级模板中通过空模板、未知 token 或删除 required context 的方式绕开正文写作安全上下文。
- 在角色准备、章节规划、意图识别、质量检查、RAG 选择或自动导演路由中，用固定词表、正则、字符比例或特殊字符串分支替代 AI 结构化理解。
- 用删除本书覆盖来实现“恢复官方默认”，因为这会在存在全局覆盖时错误继承全局值。
- 把“官方版本库”做成用户可编辑的数据库 prompt 后台，绕开 `PromptAsset.slots` 的代码注册边界。

## 失败模式

- 章节资源抽取的条目数量约束必须同时落实在提示词、输出 schema 与归一化层。`characterResourceDeltas` 最多 8 条，超出时由结构校验拦截；不能只在文字中提醒模型、却让超量结果进入后续资源确认。

- 模型返回 JSON 不稳定：先检查 schema、provider JSON 能力和 repair policy，不在业务 service 里补局部解析。
- 服务端繁忙、超时或连接中断：先检查“模型路由管理”的服务端错误重试次数是否符合当前成本与可用性要求。默认会额外调用 1 次；达到次数后才检查备用模型和厂商状态。不要通过提高 JSON repair 或 semantic retry 次数处理这类错误。
- 模型请求耗时较长但最终 `content` 为空：先看 LLM 会话日志中的响应长度、模型名和思考模式参数。若原始响应为空，不要根据后续 `{}` repair 错误误判为字段缺失；应检查该模型是否需要关闭思考模式，并确认空响应被归入模型调用失败而不是 JSON repair。
- 同一 prompt 频繁进入 JSON repair：检查日志里的原始字段值是否来自上下文或示例中的非 schema 值。如果模型只是复用了 prompt 中出现的别名，应先修 prompt/schema 合同；如果输出语义完整但字段名是常见别名，应在 PromptAsset schema 层归一，而不是让后台任务无限重试。
- 关键路径 repair 率升高时，还要检查合同是否同时承担了远期规划和当前执行。若大量失败集中在深层数组、跨卷章节或非开篇角色字段，应缩小当前 PromptAsset 的职责和输出窗口；不能靠增加 repair 次数掩盖过大的结构合同。
- 原始输出很长、尾部出现重复字串或乱码，并伴随“未检测到完整 JSON 值”、控制字符或缺少闭合括号：优先判断为输出预算失控或模型退化。应收紧字段与数组边界、压缩输入上下文、设置与任务规模匹配的输出上限，而不是增加更多 repair 轮次。
- 短创意候选经过 repair 后格式正确但突然偏离用户题材或推进方式：检查 repair 是否只拿到了损坏输出和 JSON Schema。若原始任务依赖强业务上下文，应禁用该 PromptAsset 的通用内容修复，改为用原始上下文、受控温度和同一输出合同重新生成一次。
- 合法 JSON 总是在同一 `schemaPath` 失败：优先检查 Prompt 示例、枚举说明和 schema 是否互相矛盾；如果错误值直接来自上下文，应修复上下文合同污染。
- 原始 JSON 无法解析，repair 后又集中缺少必填字段：检查 repair 请求是否携带完整目标 schema。只把解析错误和损坏文本交给模型，会让修复退化成猜测返回结构。
- `expected string, received number` 如果集中出现在状态抽取字段，通常不是模型理解偏差，而是 schema 将“可读状态文本”和“可计算数值”混在同一个字段里。处理顺序应是：明确 prompt 输出合同，给结构化示例，在 schema preprocess 中保留语义并转成字符串；不要要求 LLM 为每一个数值字段单独 repair。
- Prompt Catalog 缺上下文预览：补 `contextRequirements`，不要让预览临时查数据库。
- Prompt Workbench 预览提示缺少 required context：先检查该 group 是否注册在默认 Context Broker，以及 Workbench 样本是否通过 `extraContextBlocks` 提供了手动预览所需的示例块；不要通过放宽 required context 或让用户手动关闭缺失项来掩盖契约缺口。
- Prompt Workbench 测试产出失败：先判断是模型配置不可用、上下文缺失、结构化 schema 校验失败，还是草稿模板编译失败。不要因为测试入口报错就退回直接调用裸 LLM；修复方向应仍然落在模型路由、Context Broker、PromptAsset schema、slot/template 草稿或 repair/semantic retry 合同上。
- `novel.chapter.writer` 预览缺少 `book_contract`、`chapter_mission`、`timeline_context`、`previous_chapter_hook`、`character_hard_facts`、`obligation_contract`、`volume_window`、`participant_subset`、`local_state` 或 `style_contract`：优先检查 Workbench 是否为所选小说章节装配了 `metadata.chapterWriteContext`，而不是删 required group、改前端标签或用示例 `promptInput` 冒充运行时上下文。
- Prompt Workbench 恢复官方默认后仍使用全局坏值：检查本书层是否写入了 `official_default`，以及运行时解析是否仍按“本书 > 全局 > 官方默认”的顺序合并。
- Reconcile 面板一直提示同一个槽位漂移：检查用户是否选择了“保留我的设置”并更新 `baseHash`，或选择了“恢复官方当前版”并清除了旧覆盖 / 写入了 `official_default`。
- 正文写作高级模板预览失败并提示未知 token：检查模板中是否存在未通过 `@` 菜单插入的 `{{...}}`，尤其是拼错的 context group、运行变量或 slot key。修复模板 token，而不是在后端新增别名绕过校验。
- 启用高级模板后真实生成缺少关键上下文：先看预览 diagnostics 中“显式上下文”和“保底追加”列表；如果 required group 没有出现，检查 Context Broker / Workbench `chapterWriteContext` 装配，而不是让用户手写上下文正文。
- 意图识别漏判：修 PromptAsset、输入上下文、schema 或工具目录，不加关键词路由。
- 角色阵容看起来没有承接身份、题材或隐藏真相：先查角色准备 PromptAsset、上下文块和结构化输出，不加本地正则抽取身份，不用关键词判断候选能否自动应用。
- 单个 PromptAsset 的 repair 或 semantic retry 频率异常升高：先查看 prompt quality telemetry 中的 promptId/version、上下文块、输出空率和失败分类，再判断是 schema 合同、上下文污染、模型路由还是 prompt 文案问题。

## 相关模块

- `server/src/prompting/`
- `server/src/prompting/core/promptRunner.ts`
- `server/src/prompting/registry.ts`
- `server/src/llm/structuredInvoke.ts`
- `server/src/llm/capabilities.ts`
- `server/src/agents/`
- `server/src/creativeHub/`

## 来源文档

- [Prompting Registry](../../../server/src/prompting/README.md)
- [平台写法配置与正文 Prompt 可编辑合同](./platform-writing-profiles.md)
- [Prompt Governance Audit 2026-05-08](../../checkpoints/prompt-governance-audit-2026-05-08.md)
- [提示词工作台、上下文装配与统一步骤运行时方案](../../plans/prompt-workbench-context-and-step-runtime-plan.md)
- [LLM Schema Refactor Checkpoint](../../checkpoints/llm-schema-refactor-checkpoint.md)

## 紧凑篇幅与结局 Prompt

`novel.compact_book.structure@v1` 负责三段式结构和结局合同，`novel.compact_book.ending_audit@v1` 负责判断结局合同是否完成。两者都必须注册在 Prompt Registry，并使用结构化 Schema；运行时只用数值章节预算做确定性边界，不用关键词推断结局。

终章正文继续复用 `novel.chapter.writer`，由章节上下文携带终章合同；结构化章节列表在全书终章场景下禁止创建下一主线。结局审校把“可追加收尾”和“必须重规划”区分开，普通文风质量债不得升级成全局失败。

## 漫画事实提取的登记边界

`comic.factExtraction@v1` 由 comic Prompt 家族持有消息模板和结构化 Schema，服务层只传入输入与运行选项，并通过 Registry 的资产加载入口登记。不能为了“小型抽取”在业务服务里临时构造 PromptAsset；否则工作台、精确版本解析和治理检查会遗漏真实调用。迁移位置时保留事实数量、长度、预算及原有版本合同，避免把目录调整混入行为变更。

## 自动导演问题评估 Prompt

`director.issue.assessment@v1` 是自动导演未分类运行问题的结构化入口。它返回稳定问题码、1～8 风险分、证据和建议动作；已有稳定问题码的路径不得再调用 AI 改写分类。

风险分只用于说明和排序，不拥有暂停权。继续、重试、暂停和结束由冻结的问题策略及安全规则决定。不要在服务层增加第二条风险评分 Prompt 或以分数驱动的控制流。

## 正文生产上下文的去重与完整性

模型上下文优化优先去掉重复内容和格式空白，不通过删除角色硬事实、义务、保密约束或问题证据降低消耗。自动导演的章节规划、验收、补丁、资产提取与窗口决策可设置 `structuredOutputHint.compact=true`：完整输出示例只移除缩进，字段、数组层级、示例和 Schema 不变；其他资产沿用默认格式。

局部补丁的显式 issuesJson 是当前问题的主输入。仅当补充上下文的问题与已提供问题在 severity、category、evidence、fixSuggestion 四字段完全对应（忽略展示空白）时删除重复项。缺失问题、不同修法、不可解析的自定义载荷均保留补充上下文。missingObligations 和 blockingIssueCodes 不参与这种去重，必须保留。原文只提供一次，供全部补丁共同定位。

重规划输入保留全部报告的身份、分数、摘要与问题。重复的完整评估合并到 assessments，再由 reports 的 assessmentIndex 引用；索引只是数据表示，不参与 AI 决策。历史评估不可解析时保留原文。创建/更新时间等记录元数据不属于选择规划窗口所需的输入。Canonical state 必须完整序列化，不能截取 JSON 前若干字符再追加省略号：尾部通常包含待兑现伏笔、角色知识或受保护秘密，截断会同时破坏语法和故事约束。

验证先比较实际渲染的输入字符与重复次数，再用逐次真实 usage 验证成本。字符下降不能直接宣称等比例 Token 节省；为修复旧截断恢复完整事实的调用可能更长。测试应同时证明问题没有遗漏、修复边界仍在、格式示例仍可解析，以及超长状态末尾的信息仍在。

## 写法诊断的证据与关联合同

PromptAsset 可以通过 `repairPolicy.guidance` 声明结构修复的额外来源限制。普通结构化调用、语义重试、流式结果修复和空流备用调用都必须转交相同声明；它只能限制如何修复已给出的输出，不能让模型补造缺失的小说事实。角色对话没有可靠章节来源时保持 `chapterOrder=null`，不能把缺失或 0 改成猜测的章节号。

统计候选与真实规则目录具有不同职责。扫描结果的内部 `ruleId` 仅用于统计归类，渲染给模型时改名为 `signalCode`，每类只提供一个示例；完整策略、坐标与全部候选留在执行快照和缓存身份中。模型必须引用真实目录 ID，普通写法合同问题使用 null。不能把统计命中解释为违规、分数或自动修文许可。

检测与验收证据须来自当前正文的一段连续原句。多个同类问题可以合并说明，但证据只复制其中一处；不能拼接隔句、追加省略号或把概括伪装成原文。来源校验失败必须显式失败，不能删掉证据、放宽校验或填一个通过报告。`observations` 用于需关注的风险，不用于无问题的表扬。

统一验收区分模型输出合同与运行时持久合同。AI 只生成一次 `blockingIssues` 的语义问题及 layer、实例许可和规则身份；程序从同次结构化 `voice` 项派生 `styleReview.issueCodes`。这是已有 AI 输出的确定性关联，不是新增规则判断。运行时合同保留 issueCodes，继续验证规则权限、原文、事实和缺失字段，叙事层仍只报告；不能通过派生关联补造层次或自动许可。

模型合同的 styleReview 字段必填，关闭检测时为 null，开启时必须提供真实报告；即使状态为人工确认也不能遗漏。历史持久记录可兼容读取，但缺失新版字段不能授权修文。模型合同、渲染内容或输入裁剪变化须同步资产版本和精确加载登记，避免旧缓存或高级模板把旧合同带回生产链。

真实 API 的输出合同回归与文字质量评测分开记录。保护校验拒绝事实候选说明候选没有进入自动选择，不证明模型正确理解了事实；缺少纠错授权的 `authorized_correction` 也必须拒绝。见 [写法风险评测脚本](../../../server/scripts/style-review/README.md)。

## 创作流程中的模板阅读

总览用同一张图串起五个阶段。跨阶段连线从前一阶段的最后一个主步骤连到下一阶段的第一个主步骤。逐章和逐卷的回线指向具体步骤，收起分支时从来源步骤出发，展开后从相应分支的末步出发。这样在只看主线时也能找到下一章与下一卷的起点。总览与阅读页共用步骤定义，沿图阅读、点「下一步」和进入单阶段详图时应落在同一个创作动作上。

可选分支标明触发条件和接回点。换一批方向可以接回同一个候选步骤，修文则要经过复核再接回选稿。初次打开总览时展开全部分支，方便读者直接发现这些可选步骤。读者可以手动收起分支以聚焦主线。阶段详图按来源步骤聚合分支，以可跳转的文字注明接回点，便于在窄画布上阅读。

主线导览从各阶段的主步骤顺序生成，供初次使用者跟读。播放进度只表示读图位置，由用户启动，停在末步。手动平移、定位步骤、阅读提示词或离开画布时暂停。读分支时保留原主线位置，返回后由用户继续。连线追踪使用图上的真实前驱和后继，减少动态效果时仍通过线宽、节点轮廓和选中态传达方向。

「提示词管理」按开书定方向、搭建全书、分卷排章、准备本章、写出正文组织长篇自动导演流程。节点对应作者可以辨认的创作动作。新建和沿用世界、审校和修订稿复核要标明各自的触发条件。下一章从任务准备接续，下一卷从卷内节奏接续。此图只用于阅读和定位，不能调度生产。

AI 节点绑定注册提示词。工作台使用官方默认槽位、符号化的素材和示例数量，通过同一个 Prompt 准备入口读取全部消息，包含结构化输出指令。相同资产在首轮与换一批、初审与修文复核时接收不同输入，流程图应绑定相应的示例。作者操作、同步、选稿等节点说明输入和产出，无需构造提示词。阅读接口不查询作品、历史调用或覆盖设置，也不调用模型。

维护流程时同时核对生产步骤、客户端节点和服务端示例，运行 `promptCreationFlow.test.js` 验证每条分支、提示词引用与消息内容。提示词正文始终由注册资产提供。

### 阶段提示词与独立工具

总览中的细虚线连接一个具体步骤和一个提示词条目。「本步使用」来自步骤绑定的模板，带有单独场景键的模板须声明实际注册资产 ID。例如初审与修文复核都连接章节验收资产，各自的阅读页仍展示各自的输入。「配套工具」由提示词的 `companionTo` 明确标注可配合的步骤，例如快速审校、完整审校与正文审阅。主题归属只负责阅读导航，不能据此推断调用。新增关联时，正向高亮、反向高亮和阅读区使用同一份数据，生产路线与导览顺序独立维护。

全书总览的箭头表示生产步骤的先后与回流。展开分支时，独立创作工具位于开书阶段左侧，各阶段的相关提示词位于各自下方。总览与主题分图共用同一份主题归属，主题内的细线表示用途归属。独立工具没有生产箭头，主线导览只从各阶段的主步骤生成。

阶段封面可定位到本阶段的提示词，点提示词直接在总览中阅读并选版本，点主题区的标题可进入专门的分图。总览首次定位要兼顾开书入口与旁支的可发现性。窄屏优先显示开书入口，「独立创作工具」可平移到工具区。「全图」则使用包含所有可见提示词的边界。

每个注册资产 ID 在一个主题下有一个阅读节点，同一资产的各个注册版本在节点内切换。主题和步骤的关联由 `creationFlow/atlas/atlasTopics.ts` 维护，版本列表以工作台目录返回的实际资产为准。按版本阅读时，用 `id@version` 选择资产与符号化输入，经过官方模板的默认槽位、上下文预算及完整消息组装。按创作步骤阅读时保留首轮、换方向和修文复核等特定场景。两种入口均可脱离书籍数据和模型调用使用。

只读资产同样需要归入一个主题，并给每个注册版本提供可渲染的示例输入。注册测试只证明资产可被调用，工作台覆盖由 `promptAtlasTemplates.test.js` 对照实际注册目录和官方消息验证。

新增资产时同步安排阅读主题和对应版本的示例输入；同资产新增版本时核对输入合同并验证实际输出。`promptAtlasTemplates.test.js` 对照注册表检查主题覆盖、版本覆盖、步骤入口和渲染后的完整消息。

### 消息角色顺序约束

- 所有 Prompt 资产渲染出的消息序列中，`SystemMessage` 只能出现在开头前缀；首条非 `system` 消息之后不得再插入 `SystemMessage`，否则严格校验 chat template 的本地或 OpenAI 兼容推理服务（如 vLLM Qwen 模板）会直接返回 HTTP 400。
- 随调用或模式变化的补充提示（如 `novel.review.patch@v12` 的 `modeHint`）须并入末尾 `HumanMessage`，既满足角色顺序，又不破坏 `cacheBoundary`（`messageIndex: 0`）的稳定缓存前缀。该约束由 `promptCacheTemplateCompatibility.test.js` 持续回归锁定。
