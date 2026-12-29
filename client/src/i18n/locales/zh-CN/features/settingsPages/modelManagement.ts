export default {
  "balanceDataMissing": "{{provider}} 未返回可用余额信息。",
  "balanceHttpError": "请求失败（{{status}}）",
  "saved": "厂商配置已保存。",
  "savedWithoutModels": "厂商配置已保存，但模型列表刷新失败。可以稍后在厂商卡片中刷新。",
  "saveFailed": "保存厂商配置失败。",
  "created": "自定义厂商已创建。",
  "createdWithoutModels": "自定义厂商已创建，但模型列表刷新失败。可以稍后在厂商卡片中刷新。",
  "createFailed": "创建自定义厂商失败。",
  "deleted": "自定义厂商已删除。",
  "deleteFailed": "删除自定义厂商失败。",
  "removed": "厂商已从列表移除。",
  "removeFailed": "移除厂商失败。",
  "previewModels": "已获取 {{count, number}} 个模型。",
  "previewFailed": "获取模型列表失败。",
  "modelsRefreshed": "{{provider}} 模型列表已刷新（{{count, number}} 个）。",
  "refreshModelsFailed": "刷新模型列表失败。",
  "balanceRefreshed": "余额已刷新。",
  "providerBalanceRefreshed": "{{provider}} 余额已刷新。",
  "refreshBalanceFailed": "刷新余额失败。",
  "updateFailed": "更新模型设置失败。",
  "reasoningOff": "{{provider}} 已关闭思考功能。",
  "reasoningOn": "{{provider}} 已开启思考功能。",
  "reasoningLow": "{{provider}} 的思考深度设为低。",
  "reasoningMedium": "{{provider}} 的思考深度设为中。",
  "reasoningHigh": "{{provider}} 的思考深度设为高。",
  "reasoningMax": "{{provider}} 的思考深度设为最大。",
  "reasoningDefault": "{{provider}} 的思考深度设为默认不传。",
  "modelHidden": "{{provider}} 已隐藏模型 {{model}}。",
  "modelRestored": "{{provider}} 已恢复模型 {{model}}。",
  "allModelsRestored": "{{provider}} 的隐藏模型已全部恢复。",
  "confirmDelete": "确认删除自定义厂商 {{provider}} 吗？",
  "confirmRemove": "确认将 {{provider}} 从列表移除吗？",
  "createProvider": "创建厂商",
  "deleting": "删除中…",
  "testFailed": "连接测试失败。",
  "testSummary": "连接测试完成，总耗时 {{latency, number}} ms · {{plain}} · {{structured}}",
  "testSummaryWithoutLatency": "连接测试完成 · {{plain}} · {{structured}}",
  "plainNotTested": "普通连通未检测",
  "structuredPassed": "结构化正常",
  "structuredStrategy": "策略 {{strategy}}",
  "structuredThinkingOff": "已强制关闭 thinking",
  "structuredFailed": "结构化失败",
  "structuredCategory": "错误类别 {{category}}",
  "balanceLoading": "正在查询余额…",
  "balanceAmount": "余额 {{amount}}",
  "imageNotSet": "未设置",
  "imageUnsupported": "不支持图像生成",
  "testNeedsKey": "配置 API Key 后可以测试连接。",
  "modelListNeedsKey": "配置 API Key 后可以刷新模型列表。",
  "balanceNeedsKey": "请先配置 API Key，再查询余额。",
  "balanceUnsupported": "当前厂商暂未接入可程序化余额查询。",
  "aliyunBalanceUnsupported": "查询阿里云账户余额需要账户级凭证。仅凭 DashScope API Key 无法读取余额。",
  "balanceQueryFailed": "余额查询失败，请稍后重试。",
  "providerMissing": "没有找到这个自定义厂商。",
  "providerUsedByRoute": "模型路由 {{taskType}} 正在使用这个厂商，请先改用其他厂商。",
  "providerUsedByDefault": "顶部默认模型正在使用这个厂商，请先切换默认模型。",
  "providerUsedByFallback": "结构化备用模型仍指向这个厂商，请先在模型路由管理中切换备用模型。",
  "providerUsedByRetrieval": "知识库正在使用这个向量服务，请先切换向量服务或暂停资料检索。",
  "apiKeyRequired": "请先填写 API Key。",
  "baseUrlChangeRequiresKey": "修改接口地址（baseURL）时必须重新输入 API Key，不能沿用旧密钥。",
  "defaultModelRequired": "请先为自定义厂商选择或填写默认模型。",
  "apiUrlRequired": "请先填写自定义厂商的 API URL。",
  "authKeyRequired": "x-api-key 鉴权需要填写 API Key。",
  "cannotHideCurrent": "当前使用的模型不能隐藏，请先切换模型。",
  "cannotDeleteBuiltin": "内置厂商不能删除。",
  "modelFetchHint": "未能获取模型列表，请检查 API URL，或手动填写一个默认模型。",
  "modelFetchDetail": "未能获取模型列表，请检查 API URL，或手动填写一个默认模型。{{error}}",
  "noEvents": "未订阅事件",
  "eventPair": "{{first}}、{{second}}",
  "eventSummary": "{{pair}} 等 {{count, number}} 项",
  "collapseChannels": "收起导演跟进通道配置",
  "expandChannels": "展开导演跟进通道配置",
  "receiverId": "接收群或用户 ID",
  "off": "关闭",
  "events": {
    "approval_required": {
      "label": "自动继续待处理",
      "description": "自动导演需要继续或确认时通知你处理。"
    },
    "auto_approved": {
      "label": "AI 已自动通过",
      "description": "系统按审批授权通过检查点并继续执行时通知你。"
    },
    "exception": {
      "label": "运行异常",
      "description": "自动导演执行报错、失败或进入异常状态时通知你。"
    },
    "recovered": {
      "label": "异常恢复",
      "description": "自动导演任务从异常中恢复执行时通知你。"
    },
    "completed": {
      "label": "执行完成",
      "description": "自动导演完成当前阶段或整体流程时通知你。"
    },
    "progress_changed": {
      "label": "进度变化",
      "description": "自动导演跨阶段或关键进度变化时通知你。"
    }
  },
  "routePreflight": {
    "button": "能力预检",
    "checking": "预检中…",
    "failed": "能力预检未能完成，请检查网络或配置后重试。",
    "compatibleBadge": "能力预检通过",
    "incompatibleBadge": "存在兼容性阻断",
    "usingDefaultBadge": "沿用默认路由",
    "usingDefaultHint": "当前沿用系统默认路由（{{provider}} / {{model}}），可直接执行能力预检；修改后点击“保存路由”即可创建此任务的专属覆盖。",
    "missingProviderHint": "尚未选择模型厂商，请先选择厂商后再执行能力预检或保存路由。",
    "missingModelHint": "当前未配置可用模型，请先选择或手动填写模型名称后再执行能力预检或保存路由。",
    "missingApiKeyHint": "当前厂商（{{provider}}）尚未配置 API Key，请前往“模型与厂商”补充配置，或切换为已配置的厂商。",
    "missingBaseUrlHint": "当前厂商（{{provider}}）尚未配置 API 地址，请前往“模型与厂商”补充配置。",
    "summaryLine": "协议 {{protocol}} · 鉴权 {{authMode}} · 输出上限 {{maxTokens}}（来源：{{budgetSource}}）· 能力来源 {{capabilitySource}} · 备用 {{fallback}}",
    "maxTokensDefault": "跟随厂商默认",
    "fallbackOn": "已启用（{{target}}）",
    "fallbackOnGeneric": "已启用",
    "fallbackOff": "未启用",
    "protocols": {
      "auto": "自动",
      "openai_compatible": "OpenAI 兼容",
      "openai_responses": "OpenAI Responses",
      "anthropic": "Anthropic"
    },
    "authModes": {
      "bearer": "Bearer 令牌",
      "x-api-key": "x-api-key 请求头",
      "none": "无需鉴权"
    },
    "budgetSources": {
      "explicit_request": "本次指定",
      "saved_task_route": "任务路由配置",
      "model_default": "模型默认能力",
      "unknown": "未知"
    },
    "capabilitySources": {
      "builtin_catalog": "内置能力表",
      "registered_adapter": "已注册适配",
      "compatibility_probe": "连通性探针",
      "unknown": "未知（按保守策略）"
    },
    "issues": {
      "strictJsonSchemaUnsupported": "模型 {{target}} 不支持原生 JSON Schema 输出。",
      "streamingUnsupported": "当前模型不支持流式输出。",
      "toolCallingUnsupported": "当前模型不支持工具调用。",
      "contextWindowInsufficient": "上下文窗口不足：模型上限 {{limit, number}} 小于任务需求 {{required, number}}。"
    },
    "warnings": {
      "strictJsonSchemaUnknown": "未确认该目标是否支持原生 JSON Schema，运行期将按保守策略校验并在必要时触发结构化修复。",
      "structuredOutputUnknown": "目标结构化输出能力未知，将回退至提示词 JSON 与严格结构校验。",
      "streamingUnknown": "未确认该中转或自定义目标的流式兼容性，建议先执行连通性测试。",
      "toolCallingUnknown": "当前模型工具调用能力未知。",
      "contextWindowUnknown": "上下文窗口长度未知，无法保证满足 {{required, number}} tokens 需求。",
      "maxOutputTokensUnknown": "最大输出额度未知，无法保证满足 {{required, number}} tokens 需求。",
      "maxOutputTokensBelowRecommended": "模型最大输出额度（{{limit, number}}）低于推荐值（{{recommended, number}}），可能触发分片或续写。"
    },
    "staleHint": "草稿已修改，可重新点击“能力预检”查看最新生效配置。"
  }
} as const;
