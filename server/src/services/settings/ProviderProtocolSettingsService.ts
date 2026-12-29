import {
  PROVIDER_REQUEST_PROTOCOLS,
  REASONING_EFFORTS,
  type LLMProvider,
  type ProviderRequestProtocol,
  type ReasoningEffort,
} from "@ai-novel/shared/types/llm";
import { prisma } from "../../db/prisma";
import { isPrismaMissingTableError } from "../../db/prismaErrors";

const PROVIDER_PROTOCOL_PREFIX = "provider.requestProtocol.";
const PROVIDER_REASONING_EFFORT_PREFIX = "provider.reasoningEffort.";
const ROUTE_REASONING_EFFORT_PREFIX = "modelRoute.reasoningEffort.";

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

export function resolveDefaultProviderProtocol(provider: LLMProvider): ProviderRequestProtocol {
  return provider === "anthropic" ? "anthropic" : "openai_compatible";
}

export function resolveEffectiveProviderProtocol(
  provider: LLMProvider,
  savedValue: unknown,
): ProviderRequestProtocol {
  return savedValue == null
    ? resolveDefaultProviderProtocol(provider)
    : normalizeProviderRequestProtocol(savedValue);
}

export function normalizeOptionalReasoningEffortSetting(value: unknown): ReasoningEffort | null {
  if (typeof value === "string" && (REASONING_EFFORTS as readonly string[]).includes(value)) {
    return value as ReasoningEffort;
  }
  return null;
}

export async function getProviderRequestProtocol(provider: LLMProvider): Promise<ProviderRequestProtocol> {
  const key = `${PROVIDER_PROTOCOL_PREFIX}${provider}`;
  try {
    const row = await prisma.appSetting.findUnique({ where: { key }, select: { value: true } });
    return resolveEffectiveProviderProtocol(provider, row?.value);
  } catch (error) {
    if (isPrismaMissingTableError(error)) {
      return resolveDefaultProviderProtocol(provider);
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
