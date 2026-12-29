import type { LLMProvider } from "@ai-novel/shared/types/llm";
import { prisma } from "../../db/prisma";
import { isPrismaMissingTableError } from "../../db/prismaErrors";
import {
  getProviderEnvApiKey,
  getProviderEnvBaseUrl,
  isBuiltInProvider,
  PROVIDERS,
} from "../../llm/providers";
import { AppError } from "../../middleware/errorHandler";

export const PROVIDER_BASE_URL_KEY_REQUIRED_MESSAGE = "修改接口地址（baseURL）时必须重新输入 API Key，不能沿用旧密钥。";
export const PROVIDER_BASE_URL_KEY_REQUIRED_UI_KEY = "settingsPages:modelManagement.baseUrlChangeRequiresKey";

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
    return `${url.protocol}//${credentials}${url.host}${pathname}${url.search}${url.hash}`;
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

export async function loadProviderBaseUrlGuardRecord(
  provider: string,
): Promise<{ key: string | null; baseURL: string | null } | null> {
  try {
    return await prisma.aPIKey.findUnique({
      where: { provider },
      select: { key: true, baseURL: true },
    });
  } catch (error) {
    if (isPrismaMissingTableError(error)) {
      return null;
    }
    throw error;
  }
}
