export const LLM_PROVIDERS = [
  "deepseek",
  "siliconflow",
  "openai",
  "anthropic",
  "grok",
  "kimi",
  "minimax",
  "glm",
  "qwen",
  "gemini",
  "ollama",
] as const;

export type BuiltinLLMProvider = typeof LLM_PROVIDERS[number];
export type LLMProvider = BuiltinLLMProvider | (string & {});
/** Initial per-request output allowance (task default only, never a model capability ceiling). */
export const DEFAULT_MODEL_OUTPUT_TOKENS = 16_384;
/** Safe upper bound for user-declared model context window and output token limits (storage & protocol guard). */
export const MAX_MODEL_TOKEN_LIMIT = 100_000_000;

export const REASONING_EFFORTS = ["low", "medium", "high", "max"] as const;
export type ReasoningEffort = typeof REASONING_EFFORTS[number];

export const PROVIDER_REQUEST_PROTOCOLS = ["openai_compatible", "openai_responses", "anthropic"] as const;
export type ProviderRequestProtocol = typeof PROVIDER_REQUEST_PROTOCOLS[number];

export const PROVIDER_AUTH_MODES = ["bearer", "x-api-key", "none"] as const;
export type ProviderAuthMode = typeof PROVIDER_AUTH_MODES[number];

export function isBuiltinLLMProvider(provider: string): provider is BuiltinLLMProvider {
  return (LLM_PROVIDERS as readonly string[]).includes(provider);
}

export function isLikelyAnthropicBaseUrl(baseURL?: string | null): boolean {
  const trimmed = baseURL?.trim();
  if (!trimmed) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    const pathname = parsed.pathname.replace(/\/+$/u, "");
    return /(?:^|\.)api\.anthropic\.com$/i.test(parsed.hostname)
      || /\/anthropic(?:\/v1(?:\/messages)?)?$/i.test(pathname)
      || /\/messages$/i.test(pathname);
  } catch {
    return false;
  }
}

/**
 * Returns true for official endpoints that strictly expose OpenAI-compatible APIs
 * (such as Moonshot's `api.moonshot.cn/v1` / `api.moonshot.ai/v1`) and do not serve
 * Anthropic's `/v1/messages`. Explicit `/anthropic` paths and custom third-party
 * gateways remain unaffected.
 */
export function isOpenAiOnlyOfficialBaseUrl(
  provider?: string | null,
  baseURL?: string | null,
): boolean {
  const trimmed = baseURL?.trim();
  if (trimmed) {
    try {
      const parsed = new URL(trimmed);
      if (/(?:^|\.)api\.moonshot\.(?:cn|ai)$/i.test(parsed.hostname)) {
        return !isLikelyAnthropicBaseUrl(trimmed);
      }
      return false;
    } catch {
      return false;
    }
  }
  return provider === "kimi";
}

export interface ModelConfig {
  provider: LLMProvider;
  model: string;
  baseURL?: string;
  temperature?: number;
  maxTokens?: number;
}

export interface ProviderConfig {
  name: string;
  provider: LLMProvider;
  baseURL: string;
  defaultModel: string;
  models: string[];
  envKey: string;
}
