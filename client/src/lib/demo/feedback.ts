import type { UiMessage } from "@ai-novel/shared/types/api";
export type DemoModelFailureCode =
  | "DEMO_UPSTREAM_AUTH"
  | "DEMO_UPSTREAM_REQUEST"
  | "DEMO_UPSTREAM_ERROR"
  | "DEMO_HOSTED_QUOTA_EXHAUSTED"
  | "DEMO_HOSTED_TOKEN_QUOTA_EXHAUSTED"
  | "DEMO_HOSTED_PROVIDER_EXHAUSTED"
  | "DEMO_HOSTED_HOURLY_LIMIT"
  | "DEMO_HOSTED_DISABLED"
  | "DEMO_HOSTED_UNAVAILABLE"
  | "DEMO_CONTENT_BLOCKED";

export interface DemoModelFeedback {
  profileVersion: string | number;
  lastSuccessAt: number | null;
  lastFailure: { code: DemoModelFailureCode; message: string; uiMessage?: UiMessage; at: number } | null;
}

const messages: Record<DemoModelFailureCode, string> = {
  DEMO_UPSTREAM_AUTH: "API Key 未被模型服务接受。请检查密钥和权限，重新填写后从作品页继续。",
  DEMO_UPSTREAM_REQUEST: "模型服务未接受请求。请核对接口地址和模型 ID，修改后从作品页重试。",
  DEMO_UPSTREAM_ERROR: "模型服务暂时无法完成请求。请从作品页查看已保存结果和重试指引。",
  DEMO_HOSTED_QUOTA_EXHAUSTED: "今日内置体验额度已用完，请切换到自己的 API Key 继续创作，或下载免费桌面版。",
  DEMO_HOSTED_TOKEN_QUOTA_EXHAUSTED: "今日内置体验 Token 额度不足（次数虽有剩余），请切换到自己的 API Key 继续创作，或等待次日 00:00 重置。",
  DEMO_HOSTED_PROVIDER_EXHAUSTED: "今日内置体验额度已用完，请切换到自己的 API Key 继续创作，或下载免费桌面版。",
  DEMO_HOSTED_HOURLY_LIMIT: "当前时段免费体验人数较多，请稍后重试，或切换到自己的 API Key 继续创作。",
  DEMO_HOSTED_DISABLED: "内置体验通道当前未开启，请填写自己的 API Key 继续创作。",
  DEMO_HOSTED_UNAVAILABLE: "内置体验模型暂时不可用，请稍后重试或切换到自己的 API Key。",
  DEMO_CONTENT_BLOCKED: "内容触发公开体验空间安全合规过滤，已阻止生成或展示，请修改后重试。",
};

const messageKeys: Record<DemoModelFailureCode, string> = {
  DEMO_UPSTREAM_AUTH: "upstreamAuth",
  DEMO_UPSTREAM_REQUEST: "upstreamRequest",
  DEMO_UPSTREAM_ERROR: "upstreamError",
  DEMO_HOSTED_QUOTA_EXHAUSTED: "hostedQuotaExhausted",
  DEMO_HOSTED_TOKEN_QUOTA_EXHAUSTED: "hostedTokenQuotaExhausted",
  DEMO_HOSTED_PROVIDER_EXHAUSTED: "hostedQuotaExhausted",
  DEMO_HOSTED_HOURLY_LIMIT: "hostedHourlyLimit",
  DEMO_HOSTED_DISABLED: "hostedDisabled",
  DEMO_HOSTED_UNAVAILABLE: "hostedUnavailable",
  DEMO_CONTENT_BLOCKED: "contentBlocked",
};

/** Only expose known feedback for the exact profile authorized by this tab. */
export function readModelFeedback(value: unknown, version: string | number): DemoModelFeedback | null {
  if (!value || typeof value !== "object") return null;
  const input = value as Record<string, unknown>;
  if (input.profileVersion !== version) return null;
  const time = (candidate: unknown) => typeof candidate === "number" && Number.isSafeInteger(candidate) && candidate > 0 ? candidate : null;
  let lastFailure: DemoModelFeedback["lastFailure"] = null;
  if (input.lastFailure && typeof input.lastFailure === "object") {
    const failure = input.lastFailure as Record<string, unknown>;
    const code = failure.code;
    const at = time(failure.at);
    if (typeof code === "string" && Object.hasOwn(messages, code) && at) {
      const typedCode = code as DemoModelFailureCode;
      lastFailure = {
        code: typedCode,
        message: messages[typedCode],
        uiMessage: { key: `demo:${messageKeys[typedCode]}` },
        at,
      };
    }
  }
  return { profileVersion: version, lastSuccessAt: time(input.lastSuccessAt), lastFailure };
}

export function requiresModelCorrection(feedback: DemoModelFeedback | null): boolean {
  const code = feedback?.lastFailure?.code;
  return code === "DEMO_UPSTREAM_AUTH"
    || code === "DEMO_UPSTREAM_REQUEST"
    || code === "DEMO_HOSTED_QUOTA_EXHAUSTED"
    || code === "DEMO_HOSTED_TOKEN_QUOTA_EXHAUSTED"
    || code === "DEMO_HOSTED_PROVIDER_EXHAUSTED"
    || code === "DEMO_HOSTED_DISABLED";
}
