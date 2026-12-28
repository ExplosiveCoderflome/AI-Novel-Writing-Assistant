import { prisma } from "../../../db/prisma";
import type { SecretStore, SecretStoreListOptions, SecretStoreRecord, SecretStoreUpdateGuard, SecretStoreWriteInput } from "./SecretStore";

function isRecordNotFound(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && (error as { code?: unknown }).code === "P2025");
}

function matchesGuard(record: SecretStoreRecord, guard: SecretStoreUpdateGuard): boolean {
  if (guard.key !== undefined && (record.key ?? null) !== guard.key) return false;
  if (guard.model !== undefined && (record.model ?? null) !== guard.model) return false;
  if (guard.authMode !== undefined && record.authMode !== guard.authMode) return false;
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
    const whereFor = (baseURL: string | null | undefined) => ({
      provider,
      ...(guard.key !== undefined ? { key: guard.key } : {}),
      ...(guard.model !== undefined ? { model: guard.model } : {}),
      ...(guard.authMode !== undefined ? { authMode: guard.authMode } : {}),
      ...(baseURL !== undefined ? { baseURL } : {}),
    });
    try {
      // A slow catalog response must never overwrite a newly edited connection.
      return await prisma.aPIKey.update({ where: whereFor(guard.baseURL), data });
    } catch (error) {
      const equivalents = guard.equivalentBaseURLs ?? [];
      if (!isRecordNotFound(error) || guard.baseURL === undefined || equivalents.length === 0) throw error;
      const current = await prisma.aPIKey.findUnique({ where: { provider } }) as SecretStoreRecord | null;
      if (!current || !matchesGuard(current, guard) || !equivalents.includes(current.baseURL ?? null)) throw error;
      // Two identical refreshes may resolve the same /v1 address; accept the idempotent result.
      return prisma.aPIKey.update({ where: whereFor(current.baseURL ?? null), data });
    }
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
