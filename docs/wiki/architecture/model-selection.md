# 当前模型选择与厂商默认模型边界

## 背景

顶部模型选择会影响 Creative Hub、自动导演、章节生产、写法引擎、世界观与角色生成等多条 AI 调用入口。过去如果当前选择只存在浏览器本地存储，项目重启、桌面 userData 变化、浏览器 origin 变化或本地缓存被清理后，界面会回到前端内置默认值。内置默认值又可能落到某个厂商的旧模型名，导致新手用户在不理解模型配置细节时直接遇到不可用模型。

模型厂商配置和当前模型选择必须分清事实源：厂商配置说明“这个厂商如何连接、默认模型是什么、是否可运行”；当前模型选择说明“顶部工作区现在要用哪一个厂商和模型”。

## 决策

当前顶部模型选择以服务端 `AppSetting` 为主要事实源。前端状态只作为本次页面运行时的投影，不再用浏览器 localStorage 决定长期默认模型。

当没有已保存的当前选择，或已保存的厂商不可运行时，系统从已配置、启用且有模型列表的厂商中解析一个可运行选择。解析顺序优先尊重用户保存的厂商和模型；只有保存值缺失或失效时，才使用可运行厂商列表的首个候选。

内置厂商的静态模型清单只能作为设置页的候选提示或已有配置的兜底，不应在未保存模型时直接成为顶部当前模型。未保存模型时应优先使用服务端能获取到的模型目录；获取不到目录时，让厂商保持不可运行状态，引导用户在设置页明确选择或填写模型。

## 当前规则

- 顶部当前模型选择保存到 `AppSetting` 的 `llm.currentSelection`，内容包含 provider、model、temperature 和可选 maxTokens。
- 前端 `useLLMStore` 保存的是运行时投影；页面启动后由设置接口和当前选择接口共同水合。
- `LLMSelector` 只展示已配置、启用、且存在可用模型的厂商。
- 用户在顶部切换厂商或模型后，前端应同步保存到服务端当前选择。
- 没有保存模型的内置厂商不应因为 `PROVIDERS.*.defaultModel` 存在就被视为可运行；需要保存模型、环境模型或可拉取的模型目录。
- 模型路由、结构化兜底和各任务的显式模型覆盖仍属于独立配置；它们不等同于顶部当前模型。
- 设置入口保持职责分离：“模型与厂商”管理连接、鉴权和模型目录，并单独提供世界观生成的单次等待。这项等待不进入厂商连接表单，也不进入顶部模型弹窗。“模型路由管理”独立管理任务路由与结构化备用模型。两页可共享同一厂商数据，但不应重新合并成长页面。
- 世界观生成的单次等待只替换按主题生成世界观和世界观骨架这两处原来写死的 120 秒。未配置时仍是 120 秒，可设置 2 到 10 分钟，保存后下一次生成才读取。写法提取、知识库、图片、配音、视频、导演租约，以及没有单独传入等待时间的正文生成，都不读这项设置。页面上这两次生成的等待要比服务端上限多 15 秒，避免页面先断开、服务端还在生成。
- 顶部“模型设置”属于日常厂商管理入口，打开独立大弹窗，直接复用设置页的厂商配置组件与保存逻辑；配置内容按需加载。弹窗内只适配容器间距和边框，不维护第二套表单或保存接口。
- 首次创作环境准备继续使用快速配置向导。厂商管理弹窗打开期间，自动提示和创作页面的就绪检查不得叠加向导；关闭管理界面后，未就绪环境仍按原有规则提示。
- 添加、修改或移除厂商后，除厂商配置、余额和模型候选外，还应刷新快速配置状态与首次小说引导投影，避免其他入口继续显示保存前的创作可用性。
- 自定义厂商的鉴权方式属于厂商连接合同，模型目录、连接测试和正式生成必须读取同一设置。当前只支持常见的 `Authorization: Bearer`、`x-api-key` 和无需鉴权三种模式；不得让模型目录能连接而正式生成仍固定发送 Bearer。
- 用户填写的 API 地址可以是版本根地址，也可以直接是 `/models` 地址。模型目录请求只在路径尚未以 `/models` 结尾时追加该段，避免 Gemini 或网关地址变成重复路径。
- 自定义厂商已获取的模型目录保存到 `APIKey.availableModels`；新增厂商、保存配置和显式刷新都要更新该目录，设置状态读取时将目录与当前模型合并后再应用 `hiddenModels` 过滤。当前模型不能替代整个目录，否则用户重新打开编辑弹窗时会只看到刚选的模型。
- DeepSeek 的新配置推荐值是 `deepseek-flash`。旧名 `deepseek-v4-flash` / `deepseek-v4-pro` 仍按同一套思考开关和结构化能力处理，这个推荐只影响未保存模型时的配置引导与内置候选顺序，不覆盖已有厂商配置、顶部当前选择或任务级路由。
- 隐藏模型属于候选目录维护：设置页、模型刷新和新选择入口不再展示隐藏项，但不会删除厂商资源，也不会改写历史任务或路由。
- 当前使用模型不能隐藏。已有模型路由引用隐藏项时，该路由仍应显示并继续运行，直到用户主动切换。
- 厂商级思考深度是普通请求的默认值。DeepSeek V4 使用低、高、最大三档，空值按高处理；关闭时不得继续发送深度参数。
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

## 桌面版模型网络代理

桌面后端的模型请求由 Node 发出，不能依赖 Windows 系统代理。代理地址单独保存在 `AppSetting.llm.modelProxyUrl`，厂商 API 地址和鉴权信息仍由厂商配置管理。启用代理后，远程模型目录、连接测试、生成、余额和向量模型请求共用同一传输配置。保存后的新请求使用新地址，正在传输的响应由旧连接继续完成。

桌面版留空时使用原有网络路径。回环、局域网、链路本地、CGNAT 地址，以及 `localhost`、`.local`、`.internal`、`.home.arpa` 和无点号主机名直接连接，覆盖本机与局域网内的 Ollama、`host.docker.internal`、Compose 服务名等情况；其余地址走代理。厂商返回的图片 URL 下载也使用同一传输配置。模型代理不会替换进程的全局网络设置，也不用于 Qdrant、应用更新或 Web 部署。代理地址接受 HTTP、HTTPS 和 SOCKS5，地址中不保存代理账号或密码。

## 相关模块

- `server/src/services/settings/LLMSelectionSettingsService.ts`
- `server/src/services/settings/modelProxy/`
- `server/src/services/settings/worldGeneration/timeoutSettings.ts`
- `server/src/routes/settings/llmSelectionRoutes.ts`
- `server/src/routes/settings.ts`
- `server/src/llm/modelCatalog.ts`
- `server/src/llm/capabilities.ts`
- `client/src/components/layout/LLMSelectionBootstrap.tsx`
- `client/src/components/common/LLMSelector.tsx`
- `client/src/store/llmStore.ts`
- `client/src/pages/settings/SettingsPage.tsx`
- `client/src/pages/settings/models/`
- `client/src/components/onboarding/CreationSetupContext.tsx`

## 来源文档

- [模块边界与文档治理](./module-boundaries.md)
- [项目协作规则](../../../AGENTS.md)
