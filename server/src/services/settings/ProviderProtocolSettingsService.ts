import {
  isLikelyAnthropicBaseUrl,
  isOpenAiOnlyOfficialBaseUrl,
  PROVIDER_REQUEST_PROTOCOLS,
  REASONING_EFFORTS,
  type LLMProvider,
  type ProviderRequestProtocol,
  type ReasoningEffort,
} from "@ai-novel/shared/types/llm";
import { prisma } from "../../db/prisma";
import { isPrismaMissingTableError } from "../../db/prismaErrors";
import { getProviderEnvBaseUrl, isBuiltInProvider, PROVIDERS } from "../../llm/providers";

const PROVIDER_PROTOCOL_PREFIX = "provider.requestProtocol.";
const PROVIDER_REASONING_EFFORT_PREFIX = "provider.reasoningEffort.";
const ROUTE_REASONING_EFFORT_PREFIX = "modelRoute.reasoningEffort.";
const LEGACY_ANTHROPIC_URL_MIGRATION_KEY = "migration.providerProtocol.anthropicUrlV1";
const OPENAI_ONLY_OFFICIAL_MIGRATION_KEY = "migration.providerProtocol.openAiOnlyOfficialV1";

type ProviderProtocolChangeListener = (provider: LLMProvider) => void;
const providerProtocolChangeListeners = new Set<ProviderProtocolChangeListener>();

export function registerProviderProtocolChangeListener(
  listener: ProviderProtocolChangeListener,
): () => void {
  providerProtocolChangeListeners.add(listener);
  return () => providerProtocolChangeListeners.delete(listener);
}

export function notifyProviderProtocolChanged(provider: LLMProvider): void {
  for (const listener of providerProtocolChangeListeners) {
    listener(provider);
  }
}

export function normalizeProviderRequestProtocol(value: unknown): ProviderRequestProtocol {
  if (typeof value === "string" && (PROVIDER_REQUEST_PROTOCOLS as readonly string[]).includes(value)) {
    return value as ProviderRequestProtocol;
  }
  return "openai_compatible";
}

export function resolveDefaultProviderProtocol(
  provider: LLMProvider,
  baseURL?: string | null,
): ProviderRequestProtocol {
  return provider === "anthropic" || isLikelyAnthropicBaseUrl(baseURL)
    ? "anthropic"
    : "openai_compatible";
}

export function resolveEffectiveProviderProtocol(
  provider: LLMProvider,
  savedValue: unknown,
  baseURL?: string | null,
): ProviderRequestProtocol {
  const effective = savedValue == null
    ? resolveDefaultProviderProtocol(provider, baseURL)
    : normalizeProviderRequestProtocol(savedValue);
  if (effective === "anthropic" && isOpenAiOnlyOfficialBaseUrl(provider, baseURL)) {
    return "openai_compatible";
  }
  return effective;
}

export function normalizeOptionalReasoningEffortSetting(value: unknown): ReasoningEffort | null {
  if (typeof value === "string" && (REASONING_EFFORTS as readonly string[]).includes(value)) {
    return value as ReasoningEffort;
  }
  return null;
}

export async function getProviderRequestProtocol(
  provider: LLMProvider,
  baseURL?: string | null,
): Promise<ProviderRequestProtocol> {
  const key = `${PROVIDER_PROTOCOL_PREFIX}${provider}`;
  try {
    const row = await prisma.appSetting.findUnique({ where: { key }, select: { value: true } });
    return resolveEffectiveProviderProtocol(provider, row?.value, baseURL);
  } catch (error) {
    if (isPrismaMissingTableError(error)) {
      return resolveDefaultProviderProtocol(provider, baseURL);
    }
    throw error;
  }
}

export async function listProviderRequestProtocols(): Promise<Map<string, ProviderRequestProtocol>> {
  const map = new Map<string, ProviderRequestProtocol>();
  try {
    const rows = await prisma.appSetting.findMany({
      where: { key: { startsWith: PROVIDER_PROTOCOL_PREFIX } },
      select: { key: true, value: true },
    });
    for (const row of rows) {
      const provider = row.key.slice(PROVIDER_PROTOCOL_PREFIX.length).trim();
      if (provider) {
        map.set(provider, normalizeProviderRequestProtocol(row.value));
      }
    }
  } catch (error) {
    if (!isPrismaMissingTableError(error)) {
      throw error;
    }
  }
  return map;
}

export async function saveProviderRequestProtocol(
  provider: LLMProvider,
  requestProtocol: ProviderRequestProtocol | null | undefined,
): Promise<ProviderRequestProtocol> {
  const normalized = normalizeProviderRequestProtocol(requestProtocol);
  const key = `${PROVIDER_PROTOCOL_PREFIX}${provider}`;
  try {
    await prisma.appSetting.upsert({
      where: { key },
      create: { key, value: normalized },
      update: { value: normalized },
    });
  } catch (error) {
    if (!isPrismaMissingTableError(error)) {
      throw error;
    }
  }
  notifyProviderProtocolChanged(provider);
  return normalized;
}

export async function deleteProviderRequestProtocol(provider: LLMProvider): Promise<void> {
  const key = `${PROVIDER_PROTOCOL_PREFIX}${provider}`;
  try {
    await prisma.appSetting.deleteMany({ where: { key } });
  } catch (error) {
    if (!isPrismaMissingTableError(error)) {
      throw error;
    }
  }
  notifyProviderProtocolChanged(provider);
}

export async function reconcileLegacyAnthropicProviderProtocols(): Promise<{
  migratedProviders: string[];
  migratedRoutes: string[];
  skipped: boolean;
}> {
  try {
    const marker = await prisma.appSetting.findUnique({
      where: { key: LEGACY_ANTHROPIC_URL_MIGRATION_KEY },
      select: { value: true },
    });
    if (marker?.value === "done") {
      return { migratedProviders: [], migratedRoutes: [], skipped: true };
    }

    const [apiKeys, savedProtocols, routes] = await Promise.all([
      prisma.aPIKey.findMany({ select: { provider: true, baseURL: true } }),
      listProviderRequestProtocols(),
      prisma.modelRouteConfig.findMany({
        select: { taskType: true, provider: true, requestProtocol: true },
      }),
    ]);

    const anthropicProviders = new Set<string>();
    const migratedProviders: string[] = [];
    for (const record of apiKeys) {
      if (record.provider === "anthropic") {
        continue;
      }
      const effectiveBaseURL = record.baseURL?.trim()
        || (isBuiltInProvider(record.provider) ? getProviderEnvBaseUrl(record.provider) : undefined);
      if (!isLikelyAnthropicBaseUrl(effectiveBaseURL)) {
        continue;
      }
      anthropicProviders.add(record.provider);
      const saved = savedProtocols.get(record.provider);
      if (saved == null || saved === "openai_compatible") {
        await saveProviderRequestProtocol(record.provider as LLMProvider, "anthropic");
        migratedProviders.push(record.provider);
      }
    }

    const migratedRoutes: string[] = [];
    for (const route of routes) {
      const normalizedProvider = route.provider.trim() || "deepseek";
      if (anthropicProviders.has(normalizedProvider) && route.requestProtocol === "openai_compatible") {
        await prisma.modelRouteConfig.update({
          where: { taskType: route.taskType },
          data: {
            requestProtocol: "anthropic",
            structuredResponseFormat: "prompt_json",
          },
        });
        migratedRoutes.push(route.taskType);
      }
    }

    await prisma.appSetting.upsert({
      where: { key: LEGACY_ANTHROPIC_URL_MIGRATION_KEY },
      create: { key: LEGACY_ANTHROPIC_URL_MIGRATION_KEY, value: "done" },
      update: { value: "done" },
    });

    return { migratedProviders, migratedRoutes, skipped: false };
  } catch (error) {
    if (isPrismaMissingTableError(error)) {
      return { migratedProviders: [], migratedRoutes: [], skipped: true };
    }
    throw error;
  }
}

export async function reconcileUnsupportedAnthropicProviderProtocols(): Promise<{
  migratedProviders: string[];
  migratedRoutes: string[];
  skipped: boolean;
}> {
  try {
    const marker = await prisma.appSetting.findUnique({
      where: { key: OPENAI_ONLY_OFFICIAL_MIGRATION_KEY },
      select: { value: true },
    });
    if (marker?.value === "done") {
      return { migratedProviders: [], migratedRoutes: [], skipped: true };
    }

    const [apiKeys, savedProtocols, routes] = await Promise.all([
      prisma.aPIKey.findMany({ select: { provider: true, baseURL: true } }),
      listProviderRequestProtocols(),
      prisma.modelRouteConfig.findMany({
        select: { taskType: true, provider: true, requestProtocol: true },
      }),
    ]);

    const baseUrlByProvider = new Map<string, string | undefined>();
    for (const record of apiKeys) {
      const effectiveBaseURL = record.baseURL?.trim()
        || (isBuiltInProvider(record.provider)
          ? (getProviderEnvBaseUrl(record.provider) ?? PROVIDERS[record.provider].baseURL)
          : undefined);
      baseUrlByProvider.set(record.provider, effectiveBaseURL);
    }

    const isOpenAiOnlyProvider = (provider: string): boolean => {
      const baseURL = baseUrlByProvider.has(provider)
        ? baseUrlByProvider.get(provider)
        : (isBuiltInProvider(provider) ? (getProviderEnvBaseUrl(provider) ?? PROVIDERS[provider].baseURL) : undefined);
      return isOpenAiOnlyOfficialBaseUrl(provider, baseURL);
    };

    const migratedProviders: string[] = [];
    for (const [provider, protocol] of savedProtocols.entries()) {
      if (protocol === "anthropic" && isOpenAiOnlyProvider(provider)) {
        await saveProviderRequestProtocol(provider as LLMProvider, "openai_compatible");
        migratedProviders.push(provider);
      }
    }

    const migratedRoutes: string[] = [];
    for (const route of routes) {
      const normalizedProvider = route.provider.trim() || "deepseek";
      if (route.requestProtocol === "anthropic" && isOpenAiOnlyProvider(normalizedProvider)) {
        await prisma.modelRouteConfig.update({
          where: { taskType: route.taskType },
          data: {
            requestProtocol: "openai_compatible",
          },
        });
        migratedRoutes.push(route.taskType);
      }
    }

    await prisma.appSetting.upsert({
      where: { key: OPENAI_ONLY_OFFICIAL_MIGRATION_KEY },
      create: { key: OPENAI_ONLY_OFFICIAL_MIGRATION_KEY, value: "done" },
      update: { value: "done" },
    });

    return { migratedProviders, migratedRoutes, skipped: false };
  } catch (error) {
    if (isPrismaMissingTableError(error)) {
      return { migratedProviders: [], migratedRoutes: [], skipped: true };
    }
    throw error;
  }
}

export async function getProviderExplicitReasoningEffort(provider: LLMProvider): Promise<ReasoningEffort | null> {
  const key = `${PROVIDER_REASONING_EFFORT_PREFIX}${provider}`;
  try {
    const row = await prisma.appSetting.findUnique({ where: { key }, select: { value: true } });
    return normalizeOptionalReasoningEffortSetting(row?.value);
  } catch (error) {
    if (isPrismaMissingTableError(error)) {
      return null;
    }
    throw error;
  }
}

export async function listProviderExplicitReasoningEfforts(): Promise<Map<string, ReasoningEffort>> {
  const map = new Map<string, ReasoningEffort>();
  try {
    const rows = await prisma.appSetting.findMany({
      where: { key: { startsWith: PROVIDER_REASONING_EFFORT_PREFIX } },
      select: { key: true, value: true },
    });
    for (const row of rows) {
      const provider = row.key.slice(PROVIDER_REASONING_EFFORT_PREFIX.length).trim();
      const effort = normalizeOptionalReasoningEffortSetting(row.value);
      if (provider && effort) {
        map.set(provider, effort);
      }
    }
  } catch (error) {
    if (!isPrismaMissingTableError(error)) {
      throw error;
    }
  }
  return map;
}

export async function saveProviderExplicitReasoningEffort(
  provider: LLMProvider,
  reasoningEffort: ReasoningEffort | null | undefined,
): Promise<ReasoningEffort | null> {
  const normalized = normalizeOptionalReasoningEffortSetting(reasoningEffort);
  const key = `${PROVIDER_REASONING_EFFORT_PREFIX}${provider}`;
  try {
    if (!normalized) {
      await prisma.appSetting.deleteMany({ where: { key } });
    } else {
      await prisma.appSetting.upsert({
        where: { key },
        create: { key, value: normalized },
        update: { value: normalized },
      });
    }
  } catch (error) {
    if (!isPrismaMissingTableError(error)) {
      throw error;
    }
  }
  notifyProviderProtocolChanged(provider);
  return normalized;
}

export async function deleteProviderExplicitReasoningEffort(provider: LLMProvider): Promise<void> {
  const key = `${PROVIDER_REASONING_EFFORT_PREFIX}${provider}`;
  try {
    await prisma.appSetting.deleteMany({ where: { key } });
  } catch (error) {
    if (!isPrismaMissingTableError(error)) {
      throw error;
    }
  }
  notifyProviderProtocolChanged(provider);
}

export async function getModelRouteReasoningEffort(taskType: string): Promise<ReasoningEffort | null> {
  const key = `${ROUTE_REASONING_EFFORT_PREFIX}${taskType}`;
  try {
    const row = await prisma.appSetting.findUnique({ where: { key }, select: { value: true } });
    return normalizeOptionalReasoningEffortSetting(row?.value);
  } catch (error) {
    if (isPrismaMissingTableError(error)) {
      return null;
    }
    throw error;
  }
}

export async function listModelRouteReasoningEfforts(): Promise<Map<string, ReasoningEffort>> {
  const map = new Map<string, ReasoningEffort>();
  try {
    const rows = await prisma.appSetting.findMany({
      where: { key: { startsWith: ROUTE_REASONING_EFFORT_PREFIX } },
      select: { key: true, value: true },
    });
    for (const row of rows) {
      const taskType = row.key.slice(ROUTE_REASONING_EFFORT_PREFIX.length).trim();
      const effort = normalizeOptionalReasoningEffortSetting(row.value);
      if (taskType && effort) {
        map.set(taskType, effort);
      }
    }
  } catch (error) {
    if (!isPrismaMissingTableError(error)) {
      throw error;
    }
  }
  return map;
}

export async function saveModelRouteReasoningEffort(
  taskType: string,
  reasoningEffort: ReasoningEffort | null | undefined,
  db: Pick<typeof prisma, "appSetting"> = prisma,
): Promise<ReasoningEffort | null> {
  const normalized = normalizeOptionalReasoningEffortSetting(reasoningEffort);
  const key = `${ROUTE_REASONING_EFFORT_PREFIX}${taskType}`;
  try {
    if (!normalized) {
      await db.appSetting.deleteMany({ where: { key } });
    } else {
      await db.appSetting.upsert({
        where: { key },
        create: { key, value: normalized },
        update: { value: normalized },
      });
    }
  } catch (error) {
    if (!isPrismaMissingTableError(error)) {
      throw error;
    }
  }
  return normalized;
}
