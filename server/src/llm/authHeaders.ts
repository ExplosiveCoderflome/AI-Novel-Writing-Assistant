import type { LLMProvider, ProviderAuthMode, ProviderRequestProtocol } from "@ai-novel/shared/types/llm";

export function resolveProviderAuthHeaders(input: {
  provider: LLMProvider;
  builtIn: boolean;
  protocol: ProviderRequestProtocol;
  authMode: ProviderAuthMode;
  apiKey?: string;
}): Record<string, string> {
  const apiKey = input.apiKey?.trim();
  if (input.builtIn && input.provider === "anthropic" && input.protocol === "anthropic") {
    return apiKey ? { "x-api-key": apiKey } : {};
  }
  if (input.builtIn && input.provider === "ollama" && input.authMode === "bearer" && !apiKey) {
    return { Authorization: "Bearer ollama" };
  }
  if (input.authMode === "none") return {};
  if (input.authMode === "x-api-key") return apiKey ? { "x-api-key": apiKey } : {};
  return apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
}

export function resolveOpenAICompatibleRequestHeaders(
  headers: HeadersInit | undefined,
  input: Parameters<typeof resolveProviderAuthHeaders>[0],
): Headers {
  const result = new Headers(headers);
  result.delete("authorization");
  result.delete("x-api-key");
  for (const [name, value] of Object.entries(resolveProviderAuthHeaders(input))) {
    result.set(name, value);
  }
  return result;
}
