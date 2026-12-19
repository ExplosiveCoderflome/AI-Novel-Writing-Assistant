import gatewayMessages from "../../i18n/locales/zh-CN/features/demo/gateway.ts";
import { demoModelError } from "./presentation.ts";
import { demoVisitorId } from "../demoSession.ts";
import { normalizeDemoProfile, sameModelProfile, type DemoModelProfile, type TabModel } from "./model.ts";
import { readModelFeedback, requiresModelCorrection, type DemoModelFeedback } from "./feedback.ts";
import type { UiMessage } from "@ai-novel/shared/types/api";

type ProfileVersion = string | number;
export type DemoModelMode = "hosted" | "byok";

export interface DemoHostedSummary {
  configured: boolean;
  enabled: boolean;
  available: boolean;
  providerLabel: string | null;
  model: string | null;
  contextWindow: number | null;
  maxOutputTokens: number | null;
  turnstileRequired: boolean;
  turnstileSiteKey: string | null;
  dailyResetAt: string;
  visitorUsedRequests: number;
  visitorDailyRequests: number;
  visitorRemainingRequests: number;
  visitorUsedTokens: number;
  visitorDailyTokens: number;
  visitorRemainingTokens: number;
  exhaustedReason: string | null;
}

export interface RegisteredModel {
  mode?: DemoModelMode;
  profile: DemoModelProfile;
  profileVersion: ProfileVersion;
  feedback?: DemoModelFeedback;
}

interface ProfileResponse {
  configured: boolean;
  mode?: DemoModelMode | null;
  profile?: DemoModelProfile;
  profileVersion?: ProfileVersion;
  feedback?: unknown;
  hosted?: unknown;
}

interface RequestedCall {
  id: string;
  model: string;
  baseURL: string;
  profileVersion: ProfileVersion;
}

export const profileChanged = "此体验空间的模型设置已更改。请核对接口地址和模型，再输入对应的 API Key。";

export class DemoModelError extends Error {
  status: number;
  readonly code?: string;
  readonly uiMessage?: UiMessage;
  constructor(status: number, message: string, uiMessage?: UiMessage, code?: string) {
    super(message);
    this.status = status;
    this.uiMessage = uiMessage;
    this.code = code;
  }
}

const KNOWN_ERROR_MESSAGES: Record<string, { message: string; key: string }> = {
  DEMO_HOSTED_QUOTA_EXHAUSTED: {
    message: "今日内置体验额度已用完，请切换到自己的 API Key 继续创作，或下载免费桌面版。",
    key: "demo:hostedQuotaExhausted",
  },
  DEMO_HOSTED_TOKEN_QUOTA_EXHAUSTED: {
    message: "今日内置体验 Token 额度不足（次数虽有剩余），请切换到自己的 API Key 继续创作，或等待次日 00:00 重置。",
    key: "demo:hostedTokenQuotaExhausted",
  },
  DEMO_HOSTED_HOURLY_LIMIT: {
    message: "当前时段免费体验人数较多，请稍后重试，或切换到自己的 API Key 继续创作。",
    key: "demo:hostedHourlyLimit",
  },
  DEMO_HOSTED_DISABLED: {
    message: "内置体验通道当前未开启，请填写自己的 API Key 继续创作。",
    key: "demo:hostedDisabled",
  },
  DEMO_TURNSTILE_REQUIRED: {
    message: "请先完成人机验证后再启用内置体验模型。",
    key: "demo:turnstileRequired",
  },
  DEMO_TURNSTILE_FAILED: {
    message: "人机验证未通过，请刷新验证后重试，或直接填写自己的 API Key。",
    key: "demo:turnstileFailed",
  },
  DEMO_TURNSTILE_UNAVAILABLE: {
    message: "验证服务暂时不可用，请稍后重试或直接填写自己的 API Key。",
    key: "demo:turnstileUnavailable",
  },
};

function assertScope(visitorId: string, signal: AbortSignal) {
  signal.throwIfAborted();
  if (!visitorId || visitorId !== demoVisitorId()) throw demoModelError("体验空间已切换，请刷新页面。", "spaceChanged");
}

function readHostedSummary(value: unknown): DemoHostedSummary | null {
  if (!value || typeof value !== "object") return null;
  const input = value as Record<string, unknown>;
  if (typeof input.configured !== "boolean" || typeof input.enabled !== "boolean" || typeof input.available !== "boolean") {
    return null;
  }
  const num = (v: unknown, fallback = 0) => typeof v === "number" && Number.isFinite(v) ? v : fallback;
  const str = (v: unknown) => typeof v === "string" && v ? v : null;
  return {
    configured: input.configured,
    enabled: input.enabled,
    available: input.available,
    providerLabel: str(input.providerLabel),
    model: str(input.model),
    contextWindow: typeof input.contextWindow === "number" && Number.isSafeInteger(input.contextWindow) ? input.contextWindow : null,
    maxOutputTokens: typeof input.maxOutputTokens === "number" && Number.isSafeInteger(input.maxOutputTokens) && input.maxOutputTokens > 0 ? input.maxOutputTokens : null,
    turnstileRequired: Boolean(input.turnstileRequired),
    turnstileSiteKey: str(input.turnstileSiteKey),
    dailyResetAt: typeof input.dailyResetAt === "string" ? input.dailyResetAt : "",
    visitorUsedRequests: num(input.visitorUsedRequests),
    visitorDailyRequests: num(input.visitorDailyRequests),
    visitorRemainingRequests: num(input.visitorRemainingRequests),
    visitorUsedTokens: num(input.visitorUsedTokens),
    visitorDailyTokens: num(input.visitorDailyTokens),
    visitorRemainingTokens: num(input.visitorRemainingTokens),
    exhaustedReason: str(input.exhaustedReason),
  };
}

async function request<T>(visitorId: string, signal: AbortSignal, suffix: string, method = "GET", body?: unknown): Promise<T> {
  assertScope(visitorId, signal);
  let response: Response;
  try {
    response = await fetch("/api/demo/model" + suffix, {
      method, mode: "same-origin", credentials: "same-origin", cache: "no-store", redirect: "error", signal,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    assertScope(visitorId, signal);
    throw new DemoModelError(0, "连接体验空间失败，请检查网络后重试。", {key: "demo:networkFailed", fallback: "连接体验空间失败，请检查网络后重试。"});
  }
  assertScope(visitorId, signal);
  if (!response.ok) {
    let errorCode: string | undefined;
    try {
      const payload = await response.json() as { code?: unknown };
      if (typeof payload?.code === "string") errorCode = payload.code;
    } catch { /* Ignore non-JSON error payloads. */ }
    if (errorCode && Object.hasOwn(KNOWN_ERROR_MESSAGES, errorCode)) {
      const known = KNOWN_ERROR_MESSAGES[errorCode];
      throw new DemoModelError(response.status, known.message, { key: known.key, fallback: known.message }, errorCode);
    }
    if (errorCode && Object.hasOwn(gatewayMessages, errorCode)) {
      const fallback = gatewayMessages[errorCode as keyof typeof gatewayMessages];
      throw new DemoModelError(response.status, fallback, { key: "demo:gateway." + errorCode, fallback }, errorCode);
    }
    const messages: Record<number, string> = {
      400: "模型设置未通过校验。请核对接口地址、模型 ID 和上下文长度。",
      401: "体验会话已到期，请刷新页面重新进入。",
      403: "无法在当前空间连接此接口，请核对服务地址。",
      409: "当前有任务正在使用模型。请在任务结束后再修改，原设置仍可使用。",
      429: "连接请求较多，请稍后重试。",
    };
    throw new DemoModelError(
      response.status,
      messages[response.status] ?? "模型服务暂时不可用，请稍后重试。",
      {key: `demo:${({400:"invalidSettings",401:"sessionRefresh",403:"endpointBlocked",409:"modelInUse",429:"tooManyConnections"} as Record<number,string>)[response.status] ?? "modelUnavailable"}`},
      errorCode,
    );
  }
  try { return await response.json() as T; }
  catch { throw new DemoModelError(502, "无法读取模型设置，请稍后重试。", {key: "demo:modelReadFailed", fallback: "无法读取模型设置，请稍后重试。"}); }
}

function registration(value: ProfileResponse): RegisteredModel | null {
  if (value.configured === false) return null;
  if (!value.profile || !(typeof value.profileVersion === "string" || typeof value.profileVersion === "number")) {
    throw new DemoModelError(502, "无法读取模型设置，请稍后重试。", {key: "demo:modelReadFailed", fallback: "无法读取模型设置，请稍后重试。"});
  }
  const feedback = readModelFeedback(value.feedback, value.profileVersion);
  const mode = value.mode === "hosted" || value.mode === "byok" ? value.mode : undefined;
  return {
    ...(mode ? { mode } : {}),
    profile: normalizeDemoProfile(value.profile, { skipWhitelist: mode === "hosted" }),
    profileVersion: value.profileVersion,
    ...(feedback ? { feedback } : {}),
  };
}

export async function getModelStatus(visitor: string, signal: AbortSignal): Promise<{
  remote: RegisteredModel | null;
  hosted: DemoHostedSummary | null;
}> {
  const response = await request<ProfileResponse>(visitor, signal, "");
  return {
    remote: registration(response),
    hosted: readHostedSummary(response.hosted),
  };
}

export async function getRegisteredModel(visitor: string, signal: AbortSignal) {
  return registration(await request<ProfileResponse>(visitor, signal, ""));
}

export async function putModelProfile(visitor: string, input: DemoModelProfile, signal: AbortSignal) {
  const profile = normalizeDemoProfile(input); // Construct a fresh metadata-only object for the wire.
  const result = registration(await request<ProfileResponse>(visitor, signal, "", "PUT", profile));
  if (!result || !sameModelProfile(profile, result.profile)) throw new DemoModelError(409, profileChanged, {key: "demo:profileChanged", fallback: profileChanged});
  return result;
}

export async function activateHostedModel(visitor: string, turnstileToken: string | undefined, signal: AbortSignal): Promise<{
  remote: RegisteredModel;
  hosted: DemoHostedSummary | null;
}> {
  const response = await request<ProfileResponse>(
    visitor,
    signal,
    "/hosted",
    "POST",
    turnstileToken ? { turnstileToken } : {},
  );
  const remote = registration(response);
  if (!remote) {
    throw new DemoModelError(502, "无法读取模型设置，请稍后重试。", {key: "demo:modelReadFailed", fallback: "无法读取模型设置，请稍后重试。"});
  }
  return {
    remote,
    hosted: readHostedSummary(response.hosted),
  };
}

export async function clearModelProfile(visitor: string, signal: AbortSignal) {
  await request<ProfileResponse>(visitor, signal, "", "DELETE");
}

export interface DemoModelTestResult {
  ok: boolean;
  latencyMs?: number;
  status?: number;
  code?: string;
  error?: string;
}

export async function testDemoModelProfile(
  visitor: string,
  input: DemoModelProfile,
  apiKey: string,
  signal: AbortSignal,
): Promise<DemoModelTestResult> {
  const profile = normalizeDemoProfile(input);
  return request<DemoModelTestResult>(visitor, signal, "/test", "POST", {
    baseURL: profile.baseURL,
    model: profile.model,
    contextWindow: profile.contextWindow,
    apiKey,
  });
}

export async function restoreModelProfile(visitor: string, tab: TabModel | null, signal: AbortSignal): Promise<{
  ready: boolean;
  remote: RegisteredModel | null;
  hosted?: DemoHostedSummary;
  message: string;
  messageUiMessage?: UiMessage;
}> {
  const { remote, hosted } = await getModelStatus(visitor, signal);
  const withHosted = hosted ? { hosted } : {};
  if (remote?.mode === "hosted") {
    return { ready: true, remote, ...withHosted, message: "" };
  }
  if (!tab) return { ready: false, remote, ...withHosted, message: "" };
  if (remote && !sameModelProfile(tab.profile, remote.profile)) {
    return { ready: false, remote, ...withHosted, message: profileChanged, messageUiMessage: {key: "demo:profileChanged", fallback: profileChanged} };
  }
  return { ready: true, remote: remote ?? await putModelProfile(visitor, tab.profile, signal), ...withHosted, message: "" };
}

export async function watchHostedModel(
  visitor: string,
  registered: RegisteredModel,
  signal: AbortSignal,
  onFeedback?: (feedback: DemoModelFeedback) => void,
): Promise<"ok" | "missing" | "changed" | "rejected"> {
  const batch = await request<{
    configured?: boolean;
    mode?: DemoModelMode | null;
    profileVersion?: ProfileVersion;
    feedback?: unknown;
  }>(visitor, signal, "/requests");
  if (batch.configured === false) return "missing";
  if (batch.mode && batch.mode !== "hosted") return "changed";
  if (batch.profileVersion !== undefined && batch.profileVersion !== registered.profileVersion) return "changed";
  const feedback = readModelFeedback(batch.feedback, registered.profileVersion);
  if (feedback) {
    onFeedback?.(feedback);
    if (requiresModelCorrection(feedback)) return "rejected";
  }
  return "ok";
}

export async function authorizePendingCalls(
  visitor: string, tab: TabModel, registered: RegisteredModel, signal: AbortSignal,
  onFeedback?: (feedback: DemoModelFeedback) => void,
): Promise<"ok" | "missing" | "changed" | "rejected"> {
  if (!tab.apiKey || !sameModelProfile(tab.profile, registered.profile)) return "changed";
  const batch = await request<{ configured?: boolean; profileVersion?: ProfileVersion; requests: RequestedCall[]; feedback?: unknown }>(visitor, signal, "/requests");
  if (batch.configured === false) return "missing";
  if (batch.profileVersion !== undefined && batch.profileVersion !== registered.profileVersion) return "changed";
  const feedback = readModelFeedback(batch.feedback, registered.profileVersion);
  if (feedback) {
    onFeedback?.(feedback);
    if (requiresModelCorrection(feedback)) return "rejected";
  }
  if (!Array.isArray(batch.requests)) throw new DemoModelError(502, "无法读取模型请求，请稍后重试。", {key: "demo:requestsReadFailed", fallback: "无法读取模型请求，请稍后重试。"});
  if (batch.configured === undefined && !batch.requests.length) {
    const current = await getRegisteredModel(visitor, signal);
    if (!current) return "missing";
    if (registered.profileVersion !== current.profileVersion || !sameModelProfile(tab.profile, current.profile)) return "changed";
  }
  const seen = new Set<string>();
  for (const item of batch.requests) {
    if (!item || typeof item.id !== "string" || !/^[a-zA-Z0-9_-]+$/.test(item.id)
      || typeof item.baseURL !== "string" || item.baseURL.replace(/\/+$/, "") !== tab.profile.baseURL
      || item.model !== tab.profile.model || item.profileVersion !== registered.profileVersion) return "changed";
    seen.add(item.id);
  }
  // Each id identifies one immutable upstream call. Competing tabs and expired ids return 404.
  await Promise.all([...seen].map(async id => {
    try {
      await request(visitor, signal, "/requests/" + encodeURIComponent(id) + "/authorize", "POST", { apiKey: tab.apiKey });
    } catch (error) {
      if (!(error instanceof DemoModelError && error.status === 404)) throw error;
    }
  }));
  return "ok";
}
