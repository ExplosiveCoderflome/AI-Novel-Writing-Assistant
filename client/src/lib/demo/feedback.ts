import type { UiMessage } from "@ai-novel/shared/types/api";
export type DemoModelFailureCode = "DEMO_UPSTREAM_AUTH" | "DEMO_UPSTREAM_REQUEST" | "DEMO_UPSTREAM_ERROR";

export interface DemoModelFeedback {
  profileVersion: string | number;
  lastSuccessAt: number | null;
  lastFailure: { code: DemoModelFailureCode; message: string; uiMessage?: UiMessage; at: number } | null;
}

const messages: Record<DemoModelFailureCode, string> = {
  DEMO_UPSTREAM_AUTH: "API Key 未被模型服务接受。请检查密钥和权限，重新填写后从作品页继续。",
  DEMO_UPSTREAM_REQUEST: "模型服务未接受请求。请核对接口地址和模型 ID，修改后从作品页重试。",
  DEMO_UPSTREAM_ERROR: "模型服务暂时无法完成请求。请从作品页查看已保存结果和重试指引。",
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
      lastFailure = { code: code as DemoModelFailureCode, message: messages[code as DemoModelFailureCode], uiMessage: {key: `demo:${({DEMO_UPSTREAM_AUTH:"upstreamAuth",DEMO_UPSTREAM_REQUEST:"upstreamRequest",DEMO_UPSTREAM_ERROR:"upstreamError"} as const)[code as DemoModelFailureCode]}`}, at };
    }
  }
  return { profileVersion: version, lastSuccessAt: time(input.lastSuccessAt), lastFailure };
}

export function requiresModelCorrection(feedback: DemoModelFeedback | null): boolean {
  return feedback?.lastFailure?.code === "DEMO_UPSTREAM_AUTH" || feedback?.lastFailure?.code === "DEMO_UPSTREAM_REQUEST";
}
