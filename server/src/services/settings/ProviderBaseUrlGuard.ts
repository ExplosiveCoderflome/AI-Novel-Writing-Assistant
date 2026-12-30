import type { LLMProvider } from "@ai-novel/shared/types/llm";
import { isPrismaMissingTableError } from "../../db/prismaErrors";
import {
  getProviderEnvApiKey,
  getProviderEnvBaseUrl,
  isBuiltInProvider,
  PROVIDERS,
} from "../../llm/providers";
import { AppError } from "../../middleware/errorHandler";
import { secretStore } from "./secretStore";

export const PROVIDER_BASE_URL_KEY_REQUIRED_MESSAGE = "修改接口地址（baseURL）时必须重新输入 API Key，不能沿用旧密钥。";
export const PROVIDER_BASE_URL_KEY_REQUIRED_UI_KEY = "settingsPages:modelManagement.baseUrlChangeRequiresKey";

export interface ProviderBaseUrlGuardRecord {
  key: string | null;
  baseURL: string | null;
  isActive?: boolean | null;
}

export function normalizeOptionalProviderText(value: string | null | undefined): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed || undefined;
}

export function normalizeProviderBaseUrlForComparison(
  value: string | null | undefined,
  fallback?: string | null,
): string {
  const explicit = normalizeOptionalProviderText(value);
  const base = explicit ?? normalizeOptionalProviderText(fallback) ?? "";
  if (!base) {
    return "";
  }
  try {
    const url = new URL(base);
    const pathname = url.pathname.replace(/\/+$/, "");
    const credentials = url.username || url.password
      ? `${url.username}${url.password ? `:${url.password}` : ""}@`
      : "";
    const withoutHash = url.hash ? url.href.slice(0, -url.hash.length) : url.href.replace(/#$/, "");
    const search = url.search || (withoutHash.endsWith("?") ? "?" : "");
    const hash = url.hash || (url.href.endsWith("#") ? "#" : "");
    return `${url.protocol}//${credentials}${url.host}${pathname}${search}${hash}`;
  } catch {
    return base.replace(/\/+$/, "");
  }
}

export function sameProviderBaseUrl(
  left: string | null | undefined,
  right: string | null | undefined,
  fallback?: string | null,
): boolean {
  return normalizeProviderBaseUrlForComparison(left, fallback)
    === normalizeProviderBaseUrlForComparison(right, fallback);
}

export function providerBaseUrlKeyRequiredError(): AppError {
  return new AppError(PROVIDER_BASE_URL_KEY_REQUIRED_MESSAGE, 400, {
    uiMessage: { key: PROVIDER_BASE_URL_KEY_REQUIRED_UI_KEY },
  });
}

export function providerGuardFallbackBaseUrl(provider: LLMProvider): string | undefined {
  return getProviderEnvBaseUrl(provider)
    ?? (isBuiltInProvider(provider) ? PROVIDERS[provider].baseURL : undefined);
}

export function providerGuardEffectiveKey(
  provider: LLMProvider,
  storedKey: string | null | undefined,
): string | undefined {
  return normalizeOptionalProviderText(storedKey) ?? getProviderEnvApiKey(provider);
}

export function resolveProviderGuardBinding(input: {
  provider: LLMProvider;
  record?: ProviderBaseUrlGuardRecord | null;
  includeInactiveStoredKey?: boolean;
}): { effectiveKey: string | undefined; boundBaseURL: string | undefined } {
  const fallbackBaseURL = providerGuardFallbackBaseUrl(input.provider);
  const recordUsable = Boolean(
    input.record && (input.includeInactiveStoredKey || input.record.isActive !== false),
  );
  const storedKey = recordUsable ? normalizeOptionalProviderText(input.record?.key) : undefined;
  if (storedKey) {
    return {
      effectiveKey: storedKey,
      boundBaseURL: normalizeOptionalProviderText(input.record?.baseURL) ?? fallbackBaseURL,
    };
  }
  const envKey = getProviderEnvApiKey(input.provider);
  if (envKey) {
    return {
      effectiveKey: envKey,
      boundBaseURL: fallbackBaseURL,
    };
  }
  return {
    effectiveKey: undefined,
    boundBaseURL: recordUsable
      ? normalizeOptionalProviderText(input.record?.baseURL) ?? fallbackBaseURL
      : fallbackBaseURL,
  };
}

export function assertProviderBaseUrlKeyGuard(input: {
  provider: LLMProvider;
  record?: ProviderBaseUrlGuardRecord | null;
  requestedBaseURL: string | null | undefined;
  providedKey?: string | null | undefined;
  includeInactiveStoredKey?: boolean;
  blankRequestedBaseURLClearsToFallback?: boolean;
}): void {
  if (input.requestedBaseURL === undefined) {
    return;
  }
  if (!normalizeOptionalProviderText(input.requestedBaseURL) && !input.blankRequestedBaseURLClearsToFallback) {
    return;
  }
  if (normalizeOptionalProviderText(input.providedKey) !== undefined) {
    return;
  }
  const { effectiveKey, boundBaseURL } = resolveProviderGuardBinding({
    provider: input.provider,
    record: input.record,
    includeInactiveStoredKey: input.includeInactiveStoredKey,
  });
  if (!effectiveKey) {
    return;
  }
  if (!sameProviderBaseUrl(boundBaseURL, input.requestedBaseURL, providerGuardFallbackBaseUrl(input.provider))) {
    throw providerBaseUrlKeyRequiredError();
  }
}

export async function loadProviderBaseUrlGuardRecord(
  provider: string,
): Promise<ProviderBaseUrlGuardRecord | null> {
  try {
    const record = await secretStore.getProvider(provider);
    if (!record) {
      return null;
    }
    return {
      key: record.key ?? null,
      baseURL: record.baseURL ?? null,
      isActive: record.isActive,
    };
  } catch (error) {
    if (isPrismaMissingTableError(error)) {
      return null;
    }
    throw error;
  }
}
