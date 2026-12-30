import type { LLMProvider } from "@ai-novel/shared/types/llm";
import { prisma } from "../../../db/prisma";
import { isPrismaMissingTableError } from "../../../db/prismaErrors";
import {
  normalizeProviderRequestProtocol,
  notifyProviderProtocolChanged,
  resolveEffectiveProviderProtocol,
} from "../ProviderProtocolSettingsService";
import type { SecretStore, SecretStoreListOptions, SecretStoreRecord, SecretStoreUpdateGuard, SecretStoreWriteInput } from "./SecretStore";

const PROVIDER_PROTOCOL_PREFIX = "provider.requestProtocol.";

type DbClient = {
  aPIKey: Pick<typeof prisma.aPIKey, "findUnique" | "update">;
  appSetting: Pick<typeof prisma.appSetting, "findUnique" | "upsert">;
};

function isRecordNotFound(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && (error as { code?: unknown }).code === "P2025");
}

function protocolConflictError(): Error {
  return Object.assign(new Error("Provider request protocol changed"), { code: "P2025" });
}

function matchesGuard(record: SecretStoreRecord, guard: SecretStoreUpdateGuard): boolean {
  if (guard.key !== undefined && (record.key ?? null) !== guard.key) return false;
  if (guard.model !== undefined && (record.model ?? null) !== guard.model) return false;
  if (guard.authMode !== undefined && record.authMode !== guard.authMode) return false;
  if (guard.displayName !== undefined && (record.displayName ?? null) !== guard.displayName) return false;
  if (guard.isActive !== undefined && record.isActive !== guard.isActive) return false;
  if (guard.reasoningEnabled !== undefined && (record.reasoningEnabled ?? null) !== guard.reasoningEnabled) return false;
  if (guard.reasoningEffort !== undefined && (record.reasoningEffort ?? null) !== guard.reasoningEffort) return false;
  if (guard.hiddenModels !== undefined && (record.hiddenModels ?? "[]") !== guard.hiddenModels) return false;
  if (guard.concurrencyLimit !== undefined && (record.concurrencyLimit ?? null) !== guard.concurrencyLimit) return false;
  if (guard.requestIntervalMs !== undefined && (record.requestIntervalMs ?? null) !== guard.requestIntervalMs) return false;
  return true;
}

function normalizeGuard(expected?: string | null | SecretStoreUpdateGuard): SecretStoreUpdateGuard | undefined {
  if (expected === undefined) return undefined;
  if (expected === null || typeof expected === "string") return { baseURL: expected };
  return expected;
}

function toPrismaWriteInput(input: SecretStoreWriteInput): Record<string, unknown> {
  return {
    ...(input.displayName !== undefined ? { displayName: input.displayName } : {}),
    ...(input.key !== undefined ? { key: input.key } : {}),
    ...(input.model !== undefined ? { model: input.model } : {}),
    ...(input.baseURL !== undefined ? { baseURL: input.baseURL } : {}),
    ...(input.authMode !== undefined ? { authMode: input.authMode } : {}),
    ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
    ...(input.reasoningEnabled !== undefined ? { reasoningEnabled: input.reasoningEnabled } : {}),
    ...(input.reasoningEffort !== undefined ? { reasoningEffort: input.reasoningEffort } : {}),
    ...(input.hiddenModels !== undefined ? { hiddenModels: input.hiddenModels } : {}),
    ...(input.availableModels !== undefined ? { availableModels: input.availableModels } : {}),
    ...(input.concurrencyLimit !== undefined ? { concurrencyLimit: input.concurrencyLimit } : {}),
    ...(input.requestIntervalMs !== undefined ? { requestIntervalMs: input.requestIntervalMs } : {}),
  };
}

function guardWhere(provider: string, guard: SecretStoreUpdateGuard, baseURL: string | null | undefined) {
  return {
    provider,
    ...(guard.key !== undefined ? { key: guard.key } : {}),
    ...(guard.model !== undefined ? { model: guard.model } : {}),
    ...(guard.authMode !== undefined ? { authMode: guard.authMode } : {}),
    ...(guard.displayName !== undefined ? { displayName: guard.displayName } : {}),
    ...(guard.isActive !== undefined ? { isActive: guard.isActive } : {}),
    ...(guard.reasoningEnabled !== undefined ? { reasoningEnabled: guard.reasoningEnabled } : {}),
    ...(guard.reasoningEffort !== undefined ? { reasoningEffort: guard.reasoningEffort } : {}),
    ...(guard.hiddenModels !== undefined ? { hiddenModels: guard.hiddenModels } : {}),
    ...(guard.concurrencyLimit !== undefined ? { concurrencyLimit: guard.concurrencyLimit } : {}),
    ...(guard.requestIntervalMs !== undefined ? { requestIntervalMs: guard.requestIntervalMs } : {}),
    ...(baseURL !== undefined ? { baseURL } : {}),
  };
}

async function readResolvedProtocol(db: DbClient, provider: string, baseURL?: string | null): Promise<string> {
  try {
    const row = await db.appSetting.findUnique({
      where: { key: `${PROVIDER_PROTOCOL_PREFIX}${provider}` },
      select: { value: true },
    });
    return resolveEffectiveProviderProtocol(provider as LLMProvider, row?.value, baseURL);
  } catch (error) {
    if (isPrismaMissingTableError(error)) {
      return resolveEffectiveProviderProtocol(provider as LLMProvider, undefined, baseURL);
    }
    throw error;
  }
}

async function persistResolvedProtocol(db: DbClient, provider: string, requestProtocol: string): Promise<void> {
  const normalized = normalizeProviderRequestProtocol(requestProtocol);
  const key = `${PROVIDER_PROTOCOL_PREFIX}${provider}`;
  try {
    await db.appSetting.upsert({
      where: { key },
      create: { key, value: normalized },
      update: { value: normalized },
    });
  } catch (error) {
    if (!isPrismaMissingTableError(error)) {
      throw error;
    }
  }
}

async function updateWithGuard(
  db: DbClient,
  provider: string,
  data: never,
  guard: SecretStoreUpdateGuard,
): Promise<SecretStoreRecord> {
  try {
    // A slow catalog response must never overwrite a newly edited configuration.
    // Extra guard fields are runtime filters; Prisma's unique-where typing only names provider/id.
    return await db.aPIKey.update({
      where: guardWhere(provider, guard, guard.baseURL) as never,
      data,
    });
  } catch (error) {
    const equivalents = guard.equivalentBaseURLs ?? [];
    if (!isRecordNotFound(error) || guard.baseURL === undefined || equivalents.length === 0) throw error;
    const current = await db.aPIKey.findUnique({ where: { provider } }) as SecretStoreRecord | null;
    if (!current || !matchesGuard(current, guard) || !equivalents.includes(current.baseURL ?? null)) throw error;
    // Two identical refreshes may resolve the same /v1 address; accept the idempotent result.
    return db.aPIKey.update({
      where: guardWhere(provider, guard, current.baseURL ?? null) as never,
      data,
    });
  }
}

export class DatabaseSecretStore implements SecretStore {
  async listProviders(options?: SecretStoreListOptions): Promise<SecretStoreRecord[]> {
    return prisma.aPIKey.findMany({
      where: {
        ...(options?.onlyActive ? { isActive: true } : {}),
        ...(options?.providers?.length
          ? {
            provider: {
              in: options.providers,
            },
          }
          : {}),
      },
      orderBy: [{ createdAt: "asc" }],
    });
  }

  async getProvider(provider: string): Promise<SecretStoreRecord | null> {
    return prisma.aPIKey.findUnique({
      where: { provider },
    });
  }

  async hasProvider(provider: string): Promise<boolean> {
    const existing = await prisma.aPIKey.findUnique({
      where: { provider },
      select: { id: true },
    });
    return existing != null;
  }

  async createProvider(provider: string, input: SecretStoreWriteInput): Promise<SecretStoreRecord> {
    return prisma.aPIKey.create({
      data: ({
        provider,
        ...toPrismaWriteInput(input),
      } as Record<string, unknown>) as never,
    });
  }

  async updateProvider(
    provider: string,
    input: SecretStoreWriteInput,
    expected?: string | null | SecretStoreUpdateGuard,
  ): Promise<SecretStoreRecord> {
    const data = toPrismaWriteInput(input) as never;
    const guard = normalizeGuard(expected);
    if (!guard) {
      return prisma.aPIKey.update({ where: { provider }, data });
    }

    const needsProtocolTxn = guard.requestProtocol !== undefined || guard.persistRequestProtocol !== undefined;
    const run = async (db: DbClient): Promise<SecretStoreRecord> => {
      if (guard.requestProtocol !== undefined) {
        if (await readResolvedProtocol(db, provider, guard.baseURL) !== guard.requestProtocol) {
          throw protocolConflictError();
        }
      }
      const updated = await updateWithGuard(db, provider, data, guard);
      if (guard.persistRequestProtocol !== undefined) {
        await persistResolvedProtocol(db, provider, guard.persistRequestProtocol);
      } else if (guard.requestProtocol !== undefined) {
        // Recheck before commit so a protocol write that raced the APIKey update still rolls back.
        if (await readResolvedProtocol(db, provider, guard.baseURL) !== guard.requestProtocol) {
          throw protocolConflictError();
        }
      }
      return updated;
    };

    if (!needsProtocolTxn) {
      return run(prisma);
    }

    const updated = await prisma.$transaction(async (tx) => run(tx as unknown as DbClient));
    if (guard.persistRequestProtocol !== undefined) {
      notifyProviderProtocolChanged(provider as LLMProvider);
    }
    return updated;
  }

  async upsertProvider(provider: string, input: SecretStoreWriteInput): Promise<SecretStoreRecord> {
    const writeInput = toPrismaWriteInput(input);
    return prisma.aPIKey.upsert({
      where: { provider },
      update: writeInput as never,
      create: ({
        provider,
        ...writeInput,
      } as Record<string, unknown>) as never,
    });
  }

  async deleteProvider(provider: string): Promise<void> {
    await prisma.aPIKey.delete({
      where: { provider },
    });
  }
}
