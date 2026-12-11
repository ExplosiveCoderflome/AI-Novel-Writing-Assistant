import { demoModelError } from "./presentation.ts";
import { demoVisitorId, scopedBrowserKey } from "../demoSession.ts";

export interface DemoModelProfile {
  baseURL: string;
  model: string;
  contextWindow: number;
}

export interface TabModel {
  profile: DemoModelProfile;
  apiKey: string;
}

export const defaultDemoModel: DemoModelProfile = {
  baseURL: "https://api.deepseek.com/v1",
  model: "deepseek-flash",
  contextWindow: 1_000_000,
};

export interface DemoModelPreset {
  id: "deepseek" | "modelscope" | "openai" | "openrouter" | "siliconflow" | "custom";
  label: string;
  profile: DemoModelProfile;
}

export const DEMO_MODEL_PRESETS: readonly DemoModelPreset[] = [
  {
    id: "deepseek",
    label: "DeepSeek",
    profile: { ...defaultDemoModel },
  },
  {
    id: "modelscope",
    label: "ModelScope (魔搭)",
    profile: {
      baseURL: "https://api-inference.modelscope.cn/v1",
      model: "Qwen/Qwen2.5-72B-Instruct",
      contextWindow: 128_000,
    },
  },
  {
    id: "openai",
    label: "OpenAI",
    profile: {
      baseURL: "https://api.openai.com/v1",
      model: "gpt-4.1-mini",
      contextWindow: 1_000_000,
    },
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    profile: {
      baseURL: "https://openrouter.ai/api/v1",
      model: "deepseek/deepseek-chat-v3-0324",
      contextWindow: 128_000,
    },
  },
  {
    id: "siliconflow",
    label: "SiliconFlow",
    profile: {
      baseURL: "https://api.siliconflow.cn/v1",
      model: "deepseek-ai/DeepSeek-V3",
      contextWindow: 128_000,
    },
  },
  {
    id: "custom",
    label: "Custom",
    profile: { ...defaultDemoModel },
  },
] as const;

export function matchDemoModelPreset(baseURL: string): DemoModelPreset["id"] {
  const normalized = baseURL.trim().replace(/\/+$/, "").toLowerCase();
  const matched = DEMO_MODEL_PRESETS.find((preset) =>
    preset.id !== "custom" && preset.profile.baseURL.toLowerCase() === normalized,
  );
  return matched?.id ?? "custom";
}

export function normalizeDemoProfile(input: DemoModelProfile): DemoModelProfile {
  let url: URL;
  try { url = new URL(input.baseURL); } catch { throw demoModelError("请输入完整的 HTTPS 接口地址。", "httpsRequired"); }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
    throw demoModelError("请输入公开的 HTTPS 接口地址，密钥请填在 API Key 栏。", "publicEndpoint");
  }
  if (url.port) {
    throw demoModelError("仅支持标准 443 端口的公开 HTTPS 接口地址。", "standardPort");
  }
  const model = input.model.trim();
  if (!model || model.length > 256 || /[\x00-\x1f\x7f]/.test(model)) throw demoModelError("请填写服务商提供的完整模型 ID。", "validModelId");
  if (!Number.isSafeInteger(input.contextWindow) || input.contextWindow < 1) {
    throw demoModelError("请填写服务商公布的上下文长度，单位为 token。", "validContext");
  }
  return { baseURL: url.href.replace(/\/+$/, ""), model, contextWindow: input.contextWindow };
}

export function sameModelProfile(a: DemoModelProfile, b: DemoModelProfile) {
  return a.baseURL === b.baseURL && a.model === b.model && a.contextWindow === b.contextWindow;
}

export function resolveTabKey(profile: DemoModelProfile, enteredKey: string, reusable: TabModel | null) {
  const sameEndpoint = reusable?.profile.baseURL === profile.baseURL && reusable.profile.model === profile.model;
  const key = enteredKey.trim() || (sameEndpoint ? reusable.apiKey : "");
  if (!/^[\x21-\x7e]{1,4096}$/.test(key)) throw demoModelError("请填写此模型对应的完整 API Key，去除空格或换行。", "validKey");
  return key;
}

// Private browsing may disable sessionStorage. Keep the fallback in this tab only.
const memory = new Map<string, TabModel | null>();
function tabKey(visitorId: string) {
  if (!visitorId || visitorId !== demoVisitorId()) throw demoModelError("体验空间已切换，请刷新页面。", "spaceChanged");
  return scopedBrowserKey("browser-model:v1");
}

export function readTabModel(visitorId: string): TabModel | null {
  const key = tabKey(visitorId);
  if (memory.has(key)) return memory.get(key) ?? null;
  try {
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return null;
    const value = JSON.parse(raw) as TabModel;
    if (typeof value.apiKey !== "string" || !value.apiKey.trim()) return null;
    return { profile: normalizeDemoProfile(value.profile), apiKey: value.apiKey };
  } catch { return null; }
}

export function storeTabModel(visitorId: string, model: TabModel | null) {
  const key = tabKey(visitorId);
  try {
    if (model) window.sessionStorage.setItem(key, JSON.stringify(model));
    else window.sessionStorage.removeItem(key);
    memory.delete(key);
  } catch {
    memory.set(key, model);
    try { window.sessionStorage.removeItem(key); } catch { /* Storage may be unavailable. */ }
  }
}
