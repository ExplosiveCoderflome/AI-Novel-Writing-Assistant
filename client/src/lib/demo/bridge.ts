import { demoModelError } from "./presentation.ts";
import { demoVisitorId } from "../demoSession.ts";
import { normalizeDemoProfile, sameModelProfile, type DemoModelProfile, type TabModel } from "./model.ts";
import { readModelFeedback, requiresModelCorrection, type DemoModelFeedback } from "./feedback.ts";
import type { UiMessage } from "@ai-novel/shared/types/api";

type ProfileVersion = string | number;
export interface RegisteredModel {
  profile: DemoModelProfile;
  profileVersion: ProfileVersion;
  feedback?: DemoModelFeedback;
}

interface ProfileResponse {
  configured: boolean;
  profile?: DemoModelProfile;
  profileVersion?: ProfileVersion;
  feedback?: unknown;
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
  readonly uiMessage?: UiMessage;
  constructor(status: number, message: string, uiMessage?: UiMessage) { super(message); this.status = status; this.uiMessage = uiMessage; }
}

function assertScope(visitorId: string, signal: AbortSignal) {
  signal.throwIfAborted();
  if (!visitorId || visitorId !== demoVisitorId()) throw demoModelError("体验空间已切换，请刷新页面。", "spaceChanged");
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
    const messages: Record<number, string> = {
      400: "模型设置未通过校验。请核对接口地址、模型 ID 和上下文长度。",
      401: "体验会话已到期，请刷新页面重新进入。",
      403: "无法在当前空间连接此接口，请核对服务地址。",
      409: "当前有任务正在使用模型。请在任务结束后再修改，原设置仍可使用。",
      429: "连接请求较多，请稍后重试。",
    };
    throw new DemoModelError(response.status, messages[response.status] ?? "模型服务暂时不可用，请稍后重试。", {key: `demo:${({400:"invalidSettings",401:"sessionRefresh",403:"endpointBlocked",409:"modelInUse",429:"tooManyConnections"} as Record<number,string>)[response.status] ?? "modelUnavailable"}`});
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
  return { profile: normalizeDemoProfile(value.profile), profileVersion: value.profileVersion, ...(feedback ? { feedback } : {}) };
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
  ready: boolean; remote: RegisteredModel | null; message: string; messageUiMessage?: UiMessage;
}> {
  const remote = await getRegisteredModel(visitor, signal);
  if (!tab) return { ready: false, remote, message: "" };
  if (remote && !sameModelProfile(tab.profile, remote.profile)) return { ready: false, remote, message: profileChanged, messageUiMessage: {key: "demo:profileChanged", fallback: profileChanged} };
  return { ready: true, remote: remote ?? await putModelProfile(visitor, tab.profile, signal), message: "" };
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
