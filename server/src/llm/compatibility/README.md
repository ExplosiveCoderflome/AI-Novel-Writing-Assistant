# 模型能力适配边界

本模块只描述模型接口能力，不识别创作意图，不决定业务任务走向。

- `profile.ts`：Zod 合同和厂商／完整模型名／可选主机／请求协议的身份键。模型家族识别去掉 `vendor/`，存储身份保留完整模型名，防止网关别名串用结果。`identityKey` 对各厂商的默认协议沿用旧三元组键（内置 `anthropic` 的默认协议为 `anthropic`，其余厂商为 `openai_compatible`），非默认协议附加协议段四元组隔离存储；`capacityIdentityKey` 用于 `.capacity_override`，按三元组 `[provider, model, host]` 跨协议共享。
- `migration.ts`：一次性旧能力档案键迁移。综合厂商级 `provider.requestProtocol.*` 与模型路由级 `ModelRouteConfig.requestProtocol` 判断生效协议集合，避免单路由覆盖协议的旧档案被遗漏。坚持双向跨协议隔离：OpenAI 兼容画像绝不迁入 `anthropic`；Anthropic 专用探测画像及内置 `anthropic` 厂商的旧三元组画像绝不迁入 `openai_compatible`/`openai_responses`；同一旧三元组下的 `.probed`/`.user_override` 保持配对一致，且同一 `(provider, model)` 同时活跃于 `openai_compatible` 与 `openai_responses` 时保留在三元组键；`probe.*` 随对应 `.probed` 同步处理（无 `.probed` 的孤立 `probe.*` 仅在唯一活跃非默认协议为 `openai_responses` 时迁移）。在迁移或保留决定前，会将旧 `.user_override` 中缺失的 `maxContext`/`maxOutputTokens` 无损合并到跨协议共享的三元组 `.capacity_override`，不覆盖既有显式值。
- `defaults.ts`：思考控制与保守能力默认值。DeepSeek 模型名只对内置厂商的官方端点提供思考控制默认值。官方 Flash/Pro 的结构化请求，以及调用方明确关闭思考的普通请求，始终发送 `thinking: { type: "disabled" }`，已保存探测或覆盖不能把这个参数拿掉。现有结构化输出的细分端点规则仍由 `structuredOutput.ts` 维护；后者先应用已加载档案，未探测的自定义端点默认关闭请求级思考，不要求先确认控制参数支持。
- `store.ts`：通过 `appSetting` 保存探测和用户覆盖，覆盖优先；串行累计同进程的失败模式，成功写入后更新缓存。
- `adapter.ts`：把结构化思考控制提示转换为请求参数。业务层不应按模型名拼参数。
- `probing.ts`：探测能力的外部入口；`probe.ts` 负责小请求、异步任务与最近状态。真实网络必须显式同意，启动应用不会探测。
- `http.ts`：设置页接口，沿用设置路由的鉴权与校验。
- `invocation.ts`：统一装饰模型的 invoke / stream / batch，在每次物理请求结束时写用量、计时与可选压缩载荷。旧 `usageTracking` 只保留业务计数、上下文和兼容导出；业务调用方不得另加记录钩子。
- `observation.ts`：异步上下文中的逻辑调用链和解析归属。结构化入口为完整回退序列建立链；每个生成/修复解析作用域只拥有其首次物理请求，修复不能覆盖原始解析错误。持久化由平台 usage 模块负责。

`factory.resolveLLMClientOptions` 在构造参数前加载档案，保持现有同步能力查询函数兼容。调用层通过 `index.ts` 使用档案与适配参数，通过 `probing.ts` 触发探测，避免业务模块依赖存储细节。

调用顺序与安全边界见 [模型兼容性合同](../../../../docs/wiki/prompts/model-compatibility.md)。

计时从装饰入口开始，到物理响应结束为止，不包含后续解析与 JSON 修复。TTFT 取首次非空文本、思考或工具参数片段；非流式与无有效输出时保持 null。模式直接使用本次已选结构化策略，不从提示词内容猜测。SDK 内部重试保持现有关闭约定，使每次重试/回退能独立观察。

平台存储失败只报告不含正文/凭据的诊断，不得让创作重试或失败。只把消息内容、回答及解析结果交给载荷层，连接配置、鉴权头不进入载荷；当前凭据作为独立脱敏参数传入，不能进入记录元数据。

SDK 批量请求通过已装饰的 invoke 产生子调用时，成功响应和失败 Error 都参与批次内去重；返回异常作为批次单项不能再写一份失败记录。去重范围只限该批次，不能跨调用复用。
