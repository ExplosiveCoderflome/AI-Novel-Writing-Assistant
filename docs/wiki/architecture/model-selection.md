# 当前模型选择与厂商默认模型边界

## 背景

模型选择会影响 Creative Hub、自动导演、章节生产、写法引擎、世界观与角色生成等多条 AI 调用入口。早期工作台同时存在「顶部全局模型下拉（`AppSetting.llm.currentSelection` + 请求头 `X-Writing-Model`）」和「系统设置中的任务级模型分配（`ModelRouteConfig`）」两套入口，容易让作者误以为改了其中一处就全局生效，实际上又被另一处覆盖。同时如果默认状态只存在浏览器本地存储，重启或清缓存后还会跌回内置旧模型名。

模型厂商配置与模型分配必须分清单一事实源：厂商配置说明“这个厂商如何连接、鉴权、协议与可用模型目录是什么”；任务级模型分配（`ModelRouteConfig`）统一决定全站各创作任务实际调用哪个厂商和模型。

## 决策

**系统设置中的任务级模型分配（`ModelRouteConfig`）是全站模型路由的唯一真相源。**

- 顶部栏取消独立的全局模型下拉（`LLMSelector`），改为实时模型状态胶囊入口（`NavbarModelSettingsTrigger`），点击或按 `Ctrl+,` / `⌘,` 即可在不离开当前创作页的情况下打开统一系统设置弹窗（`SystemSettingsDialog`）。
- 常规前端 POST 请求不再由 `writingModelHeaders` 自动读取 `useLLMStore` 并注入 `X-Writing-Model`；仅当界面提供了明确的单次临时覆盖选择器（当前仅限提示词运行栏 `PromptRunBar`、任务抽屉重试覆盖 `TaskDrawer` 与拆书创建弹窗 `BookAnalysisCreateDialog`）且用户显式指定覆盖模型时，才发送 `X-Writing-Model`。
- 「试读与精修」的试读、推演、二稿、重写、偏好提炼等常规请求不从 `useLLMStore` 复制厂商或模型。作者确认的[双模型试写](../debugging/writing-eval-harness.md#作者在书内发起的模型盲选789)显式指定两位写手和可选试读模型。难题另写只指定一位写手，确认后最多发起一次请求。每个请求在独立调用范围内限制次数、输出额度与目标，禁止自动回退，不能修改任务路由。普通任务继续使用原有用量与调用历史设置。
- 历史难题重挑战从本地已配置、启用且未隐藏的写手中选择，按题标出尚未成功试过的模型。优先展示当前正文写手和它未试过的原题数。已保存的新写手可能早于内置目录发布，仍需核对提供商与隐藏清单。切换模型及保存设置只刷新预览，正文写手变化会使之前的预算确认失效。批次确认后只对本轮指定写手生效，不改变全站设置，无重试或备用切换。
- 后文线索核对使用当前规划模型。作者先核对材料和发送上限，再单独确认。选用建议只填入另写要求，写手和调用额度由作者重新确认。
- 试写小结的组合推荐使用当前规划任务路由分析匿名证据。续写、对白、冲突、悬念和情感是试写标签，不新增全站路由。建议仅填入作者主动选择的同任务试写，模型分配仍由系统设置管理。
- 服务端 `WritingModelScope.writingTargetOrDefault` 在既无 `X-Writing-Model` 又无显式 `provider`/`model` 入参时返回 `{ provider: undefined, model: undefined }`，不再默认补写 `"deepseek"`，确保全部 Prompt 驱动的业务服务直接交由 `ModelRouteConfig` 按任务类型解析。
- 常规创作页统一展示只读的 `<ActiveRouteModelPill />` 状态条，清晰显示当前任务生效模型并支持一键直达设置弹窗中对应的任务分组，避免多处可编辑下拉互相打架。
- `AppSetting.llm.currentSelection` 与前端 `useLLMStore` 降级为由已保存主路由（优先 `writer`，其次 `planner`）单向同步的兼容投影：每次保存/批量更新/套用模型分配预设时由 `syncPrimaryLLMSelectionFromRoutes()` 同步回写；前端 `LLMSelectionBootstrap` 优先从生效路由水合 `useLLMStore`，仅在尚无路由配置时回退读取 `llm.currentSelection`。

当没有已保存的模型配置或已保存厂商不可运行时，系统仍从已配置、启用且有模型列表的厂商中解析可运行候选。内置厂商的静态模型清单仅作为设置页候选提示或已有配置的兜底，未保存模型时不应直接视为可运行。

## 当前规则

- **系统设置弹窗化与五大聚合分组**：系统设置统一收口为站内模态弹窗（`SystemSettingsDialog`，支持顶部关键词搜索、`Ctrl+,` / `⌘,` 开关与侧栏/顶栏就地唤起），按日常使用频率整理为 5 个标签页：
  1. `routing`（模型分配）：底层继续使用既有 11 个 `ModelRouteTaskType`，无需数据库迁移；前台按复杂度渐进提供三种模式——「统一单模型」、「快慢双模型（主力 + 轻量）」与「按任务分配（5 项直白功能分组：策划与规划、正文写作、审校与修文、摘要与整理、日常对话）」，并把完整的 11 条细粒度任务路由与批量切换工具收纳在可折叠的高级明细区内。
  2. `providers`（服务商与密钥）：采用「紧凑一览清单 ⇄ 单厂商宽屏就地工作区（零弹窗套弹窗）」交互，自动与当前模型路由联动置顶「当前路由在用」服务商，支持筛选与受控并发（并发上限 3）的一键全部测活；单厂商详情按「连接与模型 / 模型目录 / 能力与限流」三标签组织，`ModelCompatibilitySection`（`/settings/model-compat/:provider`）仅在进入「能力与限流」时按需挂载，避免打开设置即并发拉取全部厂商的兼容信息；余额 JSON 鉴权错误解析为可读提示并同步影响健康状态灯，原始返回折叠保留。低频代理、世界观超时与近期调用记录折叠收纳。
  3. `director`（导演与创作）：收口导演策略、知识检索与写法引擎运行设置。
  4. `appearance`（外观与语言）：主题、界面语言与排版偏好。
  5. `maintenance`（系统维护）：诊断、导出与安全维护。
- **路由兼容桥接**：`/settings` 与 `/settings/*` 保留为无死链兼容路由，由 `SettingsRouteBridge` 在保留原页或回到首页的同时自动打开弹窗并定位到对应标签页；共享状态 Context 抽离到无重型 UI 依赖的 `settingsModalState.ts`。
- **兼容投影与显式覆盖隔离**：`AppSetting.llm.currentSelection`（含 provider、model、temperature、maxTokens）由路由写入接口（`PUT /llm/model-routes`、`PUT /llm/model-routes/batch`、`POST /llm/model-routes/presets/:id/apply`）自动同步；`getLLMSelectionSettings({ taskType })` 在传入 `taskType`（如 `planner`、`writer`、`chat`）时优先解析任务路由再回退全局选择。显式单次覆盖（如 `TaskDrawer` 重试模型）仍独立于全局状态，不得被路由刷新覆盖。
- `LLMSelector` 仅保留给受控的单次覆盖选择器，只展示已配置、启用、且存在可用模型的厂商，并继续用请求令牌忽略过期模型目录刷新结果。
- 没有保存模型的内置厂商不应因为 `PROVIDERS.*.defaultModel` 存在就被视为可运行；需要保存模型、环境模型或可拉取的模型目录。
- 模型路由与结构化备用模型、路由备用链继续分别维护配置所有权；「模型分配」与「模型厂商」共享厂商数据但保持标签页职责分离。
- 世界观生成的单次等待只替换按主题生成世界观和世界观骨架这两处原来写死的 120 秒。未配置时仍是 120 秒，可设置 2 到 10 分钟，保存后下一次生成才读取。写法提取、知识库、图片、配音、视频、导演租约，以及没有单独传入等待时间的正文生成，都不读这项设置。页面上这两次生成的等待要比服务端上限多 15 秒，避免页面先断开、服务端还在生成。
- 首次创作环境准备继续使用快速配置向导；未配置任何厂商时打开系统设置会自动定位到「模型厂商」页。系统设置弹窗打开期间，自动提示和创作页面的就绪检查不得叠加向导；关闭弹窗后，未就绪环境仍按原有规则提示。
- 添加、修改或移除厂商后，除厂商配置、余额和模型候选外，还应刷新快速配置状态与首次小说引导投影，避免其他入口继续显示保存前的创作可用性。
- 自定义厂商的鉴权方式属于厂商连接合同，模型目录、连接测试和正式生成必须读取同一设置。当前只支持常见的 `Authorization: Bearer`、`x-api-key` 和无需鉴权三种模式；不得让模型目录能连接而正式生成仍固定发送 Bearer。
- 用户填写的 API 地址可以是版本根地址，也可以直接是 `/models` 地址。模型目录请求只在路径尚未以 `/models` 结尾时追加该段，避免 Gemini 或网关地址变成重复路径。
- 自定义厂商（OpenAI 兼容）在模型目录请求遇到路径类失败且地址尚未以 `/v1` 或 `/models` 结尾时，可按需再试一次补全 `/v1` 的路径；鉴权失败、网络错误与 Anthropic 协议不探测。成功后回填确认地址；保存时用条件更新防止慢请求覆盖新编辑。所有 `/v1` 重试失败都必须返回完整结构化双语 `uiMessage`，不得把硬编码中文拼进 `params.error`。
- 自定义厂商的条件更新守卫覆盖连接字段与可并发编辑的非连接字段（显示名、隐藏模型、思考开关/强度、启用状态、并发限额等）。请求协议与厂商写入放在同一事务中校验（并可一并持久化），避免慢刷新与协议改写之间的竞态窗口。
- 自定义厂商已获取的模型目录保存到 `APIKey.availableModels`；新增厂商、保存配置和显式刷新都要更新该目录，设置状态读取时将目录与当前模型合并后再应用 `hiddenModels` 过滤。当前模型不能替代整个目录，否则用户重新打开编辑弹窗时会只看到刚选的模型。
- DeepSeek 的新配置推荐值是 `deepseek-flash`。旧名 `deepseek-v4-flash` / `deepseek-v4-pro` 仍按同一套思考开关和结构化能力处理，这个推荐只影响未保存模型时的配置引导与内置候选顺序，不覆盖已有厂商配置、顶部当前选择或任务级路由。
- 隐藏模型属于候选目录维护：设置页、模型刷新和新选择入口不再展示隐藏项，但不会删除厂商资源，也不会改写历史任务或路由。
- 当前使用模型不能隐藏。已有模型路由引用隐藏项时，该路由仍应显示并继续运行，直到用户主动切换。
- 厂商级思考深度是普通请求的默认值。DeepSeek 思考模型（`deepseek-flash`、`deepseek-pro` 及旧的 V4 名称）仅提供低、高、最大三档，空值沿用 `high` 并继续读 `APIKey.reasoningEffort`；其余 OpenAI 兼容与 Responses 厂商的显式档位保存在 `AppSetting` 的 `provider.reasoningEffort.<provider>`（隔离历史数据库里 `APIKey.reasoningEffort` 的默认 `"high"`，升级后默认不传参数，避免未支持的中转接口返回 HTTP 400）。关闭思考时不得继续发送深度参数。
- 任务级模型路由支持独立覆盖 `reasoningEffort`（跟随厂商默认 / 低 / 中 / 高 / 最大；DeepSeek 路由隐藏「中」），保存在 `AppSetting` 的 `modelRoute.reasoningEffort.<taskType>`。最终生效优先级为：单次调用显式参数 > 任务路由覆盖 > 厂商默认配置 > 空（不传）。当任务路由显式指定了思考深度且模型结构化档案未硬性禁止思考时，结构化任务（如 `planner`、`repair`）也会按该路由档位启用思考并下发对应参数；未指定路由档位时，结构化任务继续默认关闭思考以保障输出稳定。
- OpenAI 兼容与自定义厂商支持在厂商级和模型路由级选择 `openai_responses`（`/v1/responses`）请求协议，厂商级默认协议保存在 `AppSetting` 的 `provider.requestProtocol.<provider>`，模型路由选 `auto` 时继承厂商默认。API 地址保持 `/v1` 结尾，底层复用 `@langchain/openai` 的 `ChatOpenAI({ useResponsesApi: true })`，结构化输出由 LangChain 映射为 `text.format`。
- 思考强度必须按实际请求协议映射：`openai_responses` 发送 `reasoning: { effort }`，禁止向 `/v1/responses` 发送 `reasoning_effort`，且仅在能力档案明确标记 `reasoningRequired` 时才在降载场景兜底 `low`（普通非思考模型关闭思考时不发送 `reasoning`）；`openai_compatible` 在显式配置强度时发送 `reasoning_effort`。官方 DeepSeek Flash/Pro 在结构化请求或明确关闭思考时例外：Responses 协议发送 `reasoning: { effort: "none" }`，Anthropic 兼容协议发送 `thinking: { type: "disabled" }`。已保存的 `reasoningRequired` 不能把这两条请求改回 `low` 或重新打开思考。
- 连通性测试必须复用当前表单或配置选中的请求协议与思考强度。显式选择 `openai_responses` 时不得静默回退到 Chat Completions 或 Anthropic；遇到 404 或思考参数 400 时给出面向用户的切换与排查提示。
- 结构化任务的输出稳定性高于厂商级思考偏好。能力档案要求关闭思考时，运行时必须覆盖用户默认值，避免推理内容破坏结构化结果。
- 顶部保存的 temperature 是用户偏好，不是绕过模型参数约束的最终请求值。正式调用必须先经过模型能力兼容层；例如 Kimi K3 的 temperature 固定为 `1.0`，即使经由自定义中转厂商调用、当前选择仍保存其他值，请求也必须按模型身份收敛到允许值。

## 示例

推荐做法：

- 用户在顶部从 DeepSeek 切到 Qwen 后，重启项目仍从服务端读取 Qwen 和对应模型。
- 某厂商配置了 API Key 但没有保存模型时，服务端先尝试读取该厂商模型目录，并把目录首项作为当前可用模型。
- 如果模型目录无法读取，设置页继续允许用户手动填写模型，但顶部不自动选择内置旧模型名。

禁止或不推荐做法：

- 在前端状态初始化时写死 `deepseek/deepseek-chat`。
- 因为某个 provider 的静态 defaultModel 存在，就把未完成配置的厂商显示为可运行。
- 用关键词、特殊厂商分支或一次性迁移脚本掩盖模型目录和当前选择事实源不一致的问题。

## 失败模式

- 重启后顶部模型跳回旧默认：先查 `AppSetting.llm.currentSelection` 是否存在，再查前端是否完成水合，最后查当前厂商是否仍在 `/api/settings/api-keys` 的可运行列表中。
- 顶部显示的模型不可用：检查厂商是否只有静态默认模型、是否没有保存模型、模型目录是否拉取失败。
- 设置页能看到厂商但顶部没有它：确认 `isConfigured`、`isActive` 和模型列表是否同时满足，未配置模型的厂商不应进入顶部候选。
- 自定义厂商下拉只剩当前模型：先检查 `APIKey.availableModels` 是否为空，再检查设置状态组装是否错误地只使用 `currentModel`；不要让 `GET /api/settings/api-keys` 为恢复目录而重新请求远程 `/models`。
- 隐藏模型仍出现在普通候选：检查厂商的 `hiddenModels` 是否正确解析，并确认该模型是否被当前选择或已有路由保护。
- DeepSeek 思考深度未生效：先确认使用的是 Flash/Pro（含 `deepseek-flash`、`deepseek-pro` 及旧的 V4 名称）和 OpenAI 兼容协议，再检查结构化任务是否按能力档案强制关闭了思考。
- 自定义厂商返回 401/403：先核对鉴权方式是否与接口文档一致，再分别检查模型目录、连接测试和正式生成是否使用同一 `authMode`；不要只在刷新模型接口临时改请求头。
- 模型目录地址出现 `/models/models`：检查地址归一函数是否把用户填写的完整目录地址再次拼接，不要为单个厂商增加硬编码例外。
- Kimi K3 返回 temperature 参数错误：先确认实际模型名进入 Kimi 能力兼容层（包括自定义中转厂商），再检查最终客户端配置是否在构造请求前把 temperature 收敛为 `1.0`；不要要求用户反复调整顶部偏好来规避固定参数约束。
- 本地模型生成世界观在约 2 分钟时中断：先看「模型与厂商」里的单次生成最长等待是否仍是 2 分钟，再确认失败的是按主题生成或骨架生成。正文生成没有这项上限。页面若先报网络失败，检查这两次生成请求的页面等待是否仍长于服务端上限。

## 本地推理开关的协议边界

Ollama 的 OpenAI 兼容接口 `/v1/chat/completions` 在关闭思考时发送 `reasoning_effort=none`，不能用原生 `/api/chat` 的 `think` 字段代替。开启时保留模型默认，避免强迫不支持思考的模型使用推理参数。依据显式厂商选择执行协议适配，不能因为本地模型名包含 DeepSeek 就发送云端 DeepSeek 专用的 `thinking` 对象。

自定义 `/v1` 地址不能唯一标识 Ollama、llama.cpp、Unsloth 或云端中转。不能依据端口、显示名称或模型名给全部自定义接口注入后端专用参数。排查“关闭后仍消耗推理 Tokens”时，须核对最终请求体与该后端版本的协议，区分控制开关和仅隐藏思考输出；`reasoning_format=none` 只改变输出解析，不能当作停止模型推理。

参考：[Ollama 兼容接口](https://github.com/ollama/ollama/blob/main/docs/api/openai-compatibility.mdx)、[llama.cpp 服务接口](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md)。

## 单次输出上限的全局选择

「模型路由管理 → 使用服务商默认上限」保存到 `AppSetting.llm.useProviderDefaultOutputLimit`，缺省关闭。开启后，普通、流式和结构化的 OpenAI 兼容生成在 LLM 工厂省略输出上限参数。同一规则应用于备用模型、JSON 修复和语义纠正，路由、模型兼容性和任务的数值设置继续保留，关闭开关后恢复原有优先级。省略参数由服务商按模型、接口和思考模式处理，实际默认值可能低于应用原先申请的值。

Anthropic Messages 必须提供 `max_tokens`。连接与兼容性探针继续使用受控的小额度。冻结模型配置的章节生产内核、启用输出预检的短篇全篇审校及公开演示继续使用明确上限，以便预检上下文、预留用量及保持恢复合同稳定。此开关也不参与输入上下文、整章用量或多媒体额度的计算。

若请求省略上限，用量明细记录 `budgetTrace.source=provider`、`finalMaxTokens=null`。不要用用户保存的限制或返回用量冒充实际上限。服务商默认模式被截断时，不能靠重试提高应用侧额度，已有的其他错误重试和备用模型可照常使用。失败提示应指出服务商决定上限，引导用户切回应用分配或更换模型。

## 桌面版模型网络代理

桌面后端的模型请求由 Node 发出，不能依赖 Windows 系统代理。代理地址单独保存在 `AppSetting.llm.modelProxyUrl`，厂商 API 地址和鉴权信息仍由厂商配置管理。启用代理后，远程模型目录、连接测试、生成、余额和向量模型请求共用同一传输配置。保存后的新请求使用新地址，正在传输的响应由旧连接继续完成。

桌面版留空时使用原有网络路径。回环、局域网、链路本地、CGNAT 地址，以及 `localhost`、`.local`、`.internal`、`.home.arpa` 和无点号主机名直接连接，覆盖本机与局域网内的 Ollama、`host.docker.internal`、Compose 服务名等情况；其余地址走代理。厂商返回的图片 URL 下载也使用同一传输配置。模型代理不会替换进程的全局网络设置，也不用于 Qdrant、应用更新或 Web 部署。代理地址接受 HTTP、HTTPS 和 SOCKS5，地址中不保存代理账号或密码。

## 编辑器模型选择与配置错误

正文阅读页的按意见改写、编辑器改写候选、光标续写和工作区章节诊断都通过已注册的 `writer` 提示词调用模型。业务服务必须原样传递可选的 provider/model：未选择时保留 undefined，由工厂根据任务路由解析；显式选择时保留覆盖值。不要在调用前补写 DeepSeek，否则会把缺省值变成显式选择，跳过用户配置的路由。

显式传入的厂商和模型只有在与该任务已保存路由的厂商、模型都相同时，才继承这条路由的协议、结构化格式、思考强度和输出上限。比较必须使用路由自己保存的身份，不能先把调用方传入的厂商和模型写回路由结果再比较；`modelRouter.resolveModel` 与章节补写预算同样遵循这一身份隔离规则。备用模型继续带上当前任务类型，用来查找已冻结的输出预算；只有备用身份与该任务已保存路由一致时，才继承这条路由的偏好。备用模型的 JSON 修复沿用当前任务类型和备用思考强度，并且不回落到身份不一致的主任务路由。备用模型输出上限必须区分未提供（保持原值）与 `null`（显式清空回默认）；备用阶段遇到用户取消、中止信号、预算拒绝或内核快照冲突等终止异常时必须直接透传，不得被主模型错误摘要覆盖。

模型路由与厂商协议读取的数据库异常只允许明确的缺表错误（`P2021`）进入默认值兜底分支，其余数据库读写错误必须向上抛出，不得静默切换回默认模型。快速配置等写入口须先持久化探测出的请求协议再刷新厂商缓存，且协议或显式思考强度发生变更时自动失效对应厂商的内存缓存，保证保存后立即生效。

缺少必需 API Key、默认模型或 API URL 属于可由用户修正的配置问题。工厂使用带 uiMessage 的 400 AppError，显示厂商名称与「模型与厂商」配置入口指引；前端按当前界面语言显示。保留自定义厂商允许无 Key 访问的原有契约，不把所有无 Key 自定义连接都判为错误。

## 模型能力适配与路由能力预检（F5）

- 统一能力描述与兼容检查位于 `shared/types/novel/executionPlan.ts`、`server/src/llm/modelCapabilities.ts` 与 `server/src/llm/effectiveModelConfig.ts`（`resolveModelCapabilities`、`resolveModelCapacitySummary`、`checkModelRouteCompatibility`、`buildEffectiveModelConfigSummary`、`resolveEffectiveModelRoutePreflight`、`RouteFallbackHealthRegistry`）。
- 已知内置模型优先返回 `builtin_catalog` 能力画像；用户为具体模型保存了上下文长度、最大输出长度或手动兼容覆写时，优先级为 **稀疏能力覆盖（`.capacity_override`） > 手动兼容覆盖（`.user_override`） > 探测结果（`.probed`） > 内置推荐值 > `unknown`**，自定义中转在配置能力后也会如实标记 `capabilitySource: "user_override"`；未配置时继续诚实保留 `unknown` 与 `unknownCapabilities` 清单。
- 按模型独立能力覆盖保存到 `AppSetting` 的 `modelCompatibility.v1.<identity>.capacity_override`（按 `[provider, model.toLowerCase(), host]` 隔离，同名模型跨厂商互不影响，支持非默认模型编辑与字段级独立恢复，不冻结探测出的结构化/思考能力，也不被刷新模型列表、探测、重启或升级覆盖）。
- 模型能力上限与单次任务输出额度严格分离：调大 `maxContext` 或 `maxOutputTokens`（如 100 万上下文 / 128K 输出）只声明模型允许的能力范围，绝不自动放大普通章节的输入资料或输出 Token 消耗；前后端移除缺乏依据的 16K/32K/100K/200K/1M 固定产品上限，统一使用 `MAX_MODEL_TOKEN_LIMIT` 安全上界。
- 路由级预检接口 `POST /api/llm/model-routes/preflight` 复用 `computeEffectiveOutputBudget`（`server/src/llm/outputBudgetResolver.ts`）与统一的只读配置解析器，与运行期 `resolveLLMClientOptions` 在协议、鉴权、任务默认额度（`task_default`）、模型上限截断（`endpoint_cap`）、服务商默认上限（`provider_default`）及按任务类型区分的备用目标（`writer`/`chat` 读路由备用链 `routeFallbackSettings`，结构化任务读 `resolveStructuredFallbackPlan`）上完全一致，并将模型能力上限与本次生效输出额度分别展示；不修改已保存路由、不触发网络探测。
- 生产内核与短篇全篇审校统一通过 `resolveConfiguredModelContextWindow` 读取显式上下文窗口，优先级为 **用户按模型保存的 `maxContext` > `PRODUCTION_KERNEL_MODEL_WINDOWS` 环境变量 > `unknown`**（绝不按模型名猜窗口），并在主备并存时通过 `ArtifactPromptDescription.targetBudgets` 与共享 `checkArtifactPromptContextBudget` 在预检、正文写作、章节资料提取、伏笔提取与时间线提取全链路按每个目标独立核算窗口与输出预算，彻底消除跨模型最小窗口配最大输出的误拒；运行中或恢复中的导演继续遵守冻结快照，独立 `directorWorker` 进程在认领新任务前刷新非测试桩缓存以感知最新保存配置。
- `server/src/llm/` 禁止反向依赖 `modules/` 或 `services/novel/`（由 `server/tests/serverDependencyBoundaries.test.js` 永久门禁保护）。
- 路由级备用模型链（`RouteFallbackPolicy`）默认关闭，仅在用户显式启用时生效，并受失败计数、冷却期、Retry-After 同厂商跳过与流式首包后禁止静默重来等共享规则保护。

## 相关模块

- `server/src/platform/llm/execution/WritingModelScope.ts`
- `server/src/services/settings/LLMSelectionSettingsService.ts`
- `server/src/services/settings/ProviderProtocolSettingsService.ts`
- `server/src/services/settings/modelProxy/`
- `server/src/services/settings/worldGeneration/timeoutSettings.ts`
- `server/src/routes/llm.ts`
- `server/src/routes/settings/llmSelectionRoutes.ts`
- `server/src/routes/settings.ts`
- `server/src/llm/modelCatalog.ts`
- `server/src/llm/capabilities.ts`
- `client/src/lib/writingModelHeaders.ts`
- `client/src/components/layout/LLMSelectionBootstrap.tsx`
- `client/src/components/common/LLMSelector.tsx`
- `client/src/store/llmStore.ts`
- `client/src/pages/settings/settingsModalState.ts`
- `client/src/pages/settings/SettingsModalContext.tsx`
- `client/src/pages/settings/SystemSettingsDialog.tsx`
- `client/src/pages/settings/ModelRoutesPage.tsx`
- `client/src/pages/settings/models/`
- `client/src/components/onboarding/CreationSetupContext.tsx`

## 来源文档

- [模块边界与文档治理](./module-boundaries.md)
- [项目协作规则](../../../AGENTS.md)

## 厂商生命周期与配置所有权

- 向量服务由 `RagEmbeddingConnection` 解析 `rag.embeddingConnection.v1.<provider>`，独立保存地址和可选密钥。没有单独连接时只读使用启用的厂商或环境配置；更换来源时不沿用旧密钥。模型发现绕过创作目录缓存，知识库保存不得写创作厂商或刷新其缓存。
- 新建自定义厂商统一使用 `ensureUniqueCustomProviderId` 和创建操作。快速设置只初始化缺失的选择与任务路由；显式选择已存在的 ID 才能更新自定义厂商。快速设置在探测得到明确协议后，同时写入厂商级 `provider.requestProtocol.<provider>`，避免后续 `auto` 路由回到默认兼容协议。
- 删除与停用共用 `assertProviderUnused`。已保存的备用目标即使暂停也必须先切换，避免重新启用时悬空。未保存且未启用的内置默认值不是引用。删除时一并清理该 ID 的独立向量连接、停用的检索选择、兼容性和探测状态。
- 保存连接由 `classifyProviderChange` 决定是否刷新；局部更新保留启用状态。远端失败通过 `warnings` 返回，主消息描述本地写入结果。
- 探测和失败学习只更新观测层。`PUT /api/settings/model-compat/:provider` 的 `override: null` 清除当前模型对应主机和无主机的手动覆盖，保留其他主机的专属配置，重新读取探测结果或内置值。

## 交互式生成任务

章节规划、重规划和审核未由作者单次指定模型时，客户端请求体不得传入顶部显示的正文模型。服务端按任务类型解析目标。配置刷新时即使模型名称不变，也需同步温度与输出上限。

书名工作台、新建作品快速取名和单书取名均走规划任务。只读模型提示使用规划配置，普通请求保留创意、题材、数量等输入，不附带全局正文模型或参数。题材生成、世界观构思与设定工作台遵循同一原则，具体任务由服务端提示词声明，包含规划、审校和事实提取。回归时将规划和正文设为不同服务商，同时核对页面显示与提交内容。
