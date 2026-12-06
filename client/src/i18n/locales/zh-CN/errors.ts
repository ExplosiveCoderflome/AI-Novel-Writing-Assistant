import modelService from "./modelServiceErrors.ts";
export default {
  "providerApiKeyMissing": "未配置 {{provider}} 的 API Key，请到「模型与厂商」补充配置。",
  "providerModelMissing": "未配置 {{provider}} 的默认模型，请到「模型与厂商」补充配置。",
  "providerUrlMissing": "未配置 {{provider}} 的 API URL，请到「模型与厂商」补充配置。",

  requestTimeout: "请求等待超时，请检查网络或稍后重试。",
  volumeStreamInterrupted: "拆章连接中断，请检查卷工作区后重试。",
  modelService,
  writingLanguageTaskActive: "请等当前创作任务结束，再更改作品创作语言。",
  networkUnavailable: "网络连接失败，请检查网络后重试。",
  accessFailed: "连接失败，请重新输入访问令牌。",
  serviceUnavailable: "无法连接创作服务，请检查地址后重试。",
  tokenRequired: "请输入有效的访问令牌。",
  bodyTooLarge: "请求体过大，请缩短文本或分段上传。",
  serverError: "服务器错误，请稍后重试。",
  validationFailed: "请求参数校验失败。",
  requestFailed: "请求失败。",
  requestStatus: "请求失败，状态码 {{status}}",
  streamFailed: "流式请求失败。",
  openSourcePage: "打开创作页面",
  upstreamConnection: "无法连接到 {{target}}（{{code}}）。请检查该提供商的网络连通性，或切换到其它可用模型提供商。",
  upstreamConnectionUnknown: "无法连接上游模型服务。请检查该提供商的网络连通性，或切换到其它可用模型提供商。",
} as const;
