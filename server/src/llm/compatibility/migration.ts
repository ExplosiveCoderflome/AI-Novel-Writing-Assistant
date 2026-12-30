import type { LLMProvider } from "@ai-novel/shared/types/llm";
import { prisma } from "../../db/prisma";
import { isPrismaMissingTableError } from "../../db/prismaErrors";
import { resolveProviderBaseUrl } from "../providers";
import {
  listProviderRequestProtocols,
  resolveEffectiveProviderProtocol,
} from "../../services/settings/ProviderProtocolSettingsService";
import {
  capabilityProfileSchema,
  capacityOverrideSchema,
  defaultCapabilityProtocol,
  modelHost,
  type ModelCapabilityProfile,
} from "./profile";
import { clearProbeStatusCache } from "./probe";
import { invalidateCapabilityCache } from "./store";

const CAPABILITY_PREFIX = "modelCompatibility.v1.";
const PROBE_PREFIX = "modelCompatibility.probe.";
const PROFILE_SUFFIXES = [".probed", ".user_override"] as const;

export const LEGACY_CAPABILITY_PROTOCOL_KEY_MIGRATION = "migration.modelCompatibility.protocolKeysV1";

function safeHost(baseURL?: string): string {
  if (!baseURL) return "";
  try {
    return modelHost(baseURL);
  } catch {
    return "";
  }
}

function decodeLegacyTuple(encodedId: string): [string, string, string] | null {
  try {
    const parsed = JSON.parse(decodeURIComponent(encodedId));
    if (
      Array.isArray(parsed)
      && parsed.length === 3
      && parsed.every((part) => typeof part === "string")
    ) {
      return [parsed[0], parsed[1], parsed[2]];
    }
  } catch {
    return null;
  }
  return null;
}

function isAnthropicOnlyCapabilityProfile(profile: ModelCapabilityProfile): boolean {
  return profile.structuredModes.every((mode) => mode === "prompt_only") && profile.failedModes.length === 0;
}

/**
 * One-time safe migration for pre-upgrade 3-tuple capability cache keys.
 * - Built-in `anthropic` keeps its canonical 3-tuple key when using `anthropic`, so no move is needed.
 * - `.capacity_override` intentionally remains protocol-independent on 3-tuple keys.
 * - Non-`anthropic` providers configured with `openai_responses` move their 3-tuple `.probed`, `.user_override`,
 *   and probe status rows to 4-tuple keys and delete the old 3-tuple rows so `openai_compatible` cannot misread them.
 * - Non-`anthropic` providers configured with `anthropic` only move Anthropic-only profiles (`prompt_only`, empty
 *   `failedModes`); OpenAI-compatible profiles stay on 3-tuple keys so Anthropic never misreads them.
 */
export async function migrateLegacyCapabilityProtocolKeys(): Promise<{
  migratedKeys: string[];
  skipped: boolean;
}> {
  try {
    const marker = await prisma.appSetting.findUnique({
      where: { key: LEGACY_CAPABILITY_PROTOCOL_KEY_MIGRATION },
      select: { value: true },
    });
    if (marker?.value === "done") {
      return { migratedKeys: [], skipped: true };
    }

    const [apiKeys, savedProtocols, profileRows, probeRows] = await Promise.all([
      prisma.aPIKey.findMany({ select: { provider: true, baseURL: true } }),
      listProviderRequestProtocols(),
      prisma.appSetting.findMany({ where: { key: { startsWith: CAPABILITY_PREFIX } } }),
      prisma.appSetting.findMany({ where: { key: { startsWith: PROBE_PREFIX } } }),
    ]);

    const apiKeyMap = new Map(apiKeys.map((row) => [row.provider, row]));
    const existingKeys = new Set([
      ...profileRows.map((row) => row.key),
      ...probeRows.map((row) => row.key),
    ]);
    const migratedKeys: string[] = [];
    const migratedProbedLegacyIds = new Set<string>();

    const resolveTarget = (provider: string, host: string) => {
      const apiKey = apiKeyMap.get(provider);
      const configuredBaseURL = resolveProviderBaseUrl(
        provider,
        apiKey?.baseURL ?? undefined,
        apiKey?.baseURL ?? undefined,
      );
      const targetProtocol = resolveEffectiveProviderProtocol(
        provider,
        savedProtocols.get(provider),
        configuredBaseURL,
      );
      if (targetProtocol === defaultCapabilityProtocol(provider as LLMProvider)) return null;
      const configuredHost = safeHost(configuredBaseURL);
      if (host && configuredHost && host !== configuredHost) return null;
      return targetProtocol;
    };

    for (const row of profileRows) {
      const suffix = PROFILE_SUFFIXES.find((candidate) => row.key.endsWith(candidate));
      if (!suffix) continue;
      const legacyId = row.key.slice(CAPABILITY_PREFIX.length, row.key.length - suffix.length);
      const tuple = decodeLegacyTuple(legacyId);
      if (!tuple) continue;
      const [provider, model, host] = tuple;
      const targetProtocol = resolveTarget(provider, host);
      if (!targetProtocol) continue;

      let parsedValue: unknown;
      try {
        parsedValue = JSON.parse(row.value);
      } catch {
        continue;
      }
      const parsed = capabilityProfileSchema.safeParse(parsedValue);
      if (!parsed.success) continue;

      if (targetProtocol === "anthropic" && !isAnthropicOnlyCapabilityProfile(parsed.data)) {
        // Keep OpenAI-compatible records under the 3-tuple key so Anthropic never misreads them.
        // Preserve any explicit capacity fields into `.capacity_override` on the 3-tuple key.
        if (
          suffix === ".user_override"
          && (parsed.data.maxContext != null || parsed.data.maxOutputTokens != null)
        ) {
          const capKey = CAPABILITY_PREFIX + legacyId + ".capacity_override";
          if (!existingKeys.has(capKey)) {
            const capOverride = capacityOverrideSchema.parse({
              ...(parsed.data.maxContext != null ? { maxContext: parsed.data.maxContext } : {}),
              ...(parsed.data.maxOutputTokens != null ? { maxOutputTokens: parsed.data.maxOutputTokens } : {}),
              updatedAt: parsed.data.updatedAt,
            });
            await prisma.appSetting.upsert({
              where: { key: capKey },
              create: { key: capKey, value: JSON.stringify(capOverride) },
              update: { value: JSON.stringify(capOverride) },
            });
            existingKeys.add(capKey);
          }
        }
        continue;
      }

      const targetId = encodeURIComponent(JSON.stringify([provider, model, host, targetProtocol]));
      const targetKey = CAPABILITY_PREFIX + targetId + suffix;
      if (!existingKeys.has(targetKey)) {
        await prisma.appSetting.upsert({
          where: { key: targetKey },
          create: { key: targetKey, value: row.value },
          update: { value: row.value },
        });
        existingKeys.add(targetKey);
      }
      await prisma.appSetting.deleteMany({ where: { key: row.key } });
      existingKeys.delete(row.key);
      migratedKeys.push(targetKey);
      if (suffix === ".probed") {
        migratedProbedLegacyIds.add(legacyId);
      }
    }

    for (const row of probeRows) {
      const legacyId = row.key.slice(PROBE_PREFIX.length);
      const tuple = decodeLegacyTuple(legacyId);
      if (!tuple) continue;
      const [provider, model, host] = tuple;
      const targetProtocol = resolveTarget(provider, host);
      if (!targetProtocol) continue;
      if (targetProtocol === "anthropic" && !migratedProbedLegacyIds.has(legacyId)) {
        continue;
      }

      const targetId = encodeURIComponent(JSON.stringify([provider, model, host, targetProtocol]));
      const targetKey = PROBE_PREFIX + targetId;
      if (!existingKeys.has(targetKey)) {
        await prisma.appSetting.upsert({
          where: { key: targetKey },
          create: { key: targetKey, value: row.value },
          update: { value: row.value },
        });
        existingKeys.add(targetKey);
      }
      await prisma.appSetting.deleteMany({ where: { key: row.key } });
      existingKeys.delete(row.key);
      migratedKeys.push(targetKey);
    }

    invalidateCapabilityCache();
    clearProbeStatusCache();

    await prisma.appSetting.upsert({
      where: { key: LEGACY_CAPABILITY_PROTOCOL_KEY_MIGRATION },
      create: { key: LEGACY_CAPABILITY_PROTOCOL_KEY_MIGRATION, value: "done" },
      update: { value: "done" },
    });

    return { migratedKeys, skipped: false };
  } catch (error) {
    if (isPrismaMissingTableError(error)) {
      return { migratedKeys: [], skipped: true };
    }
    throw error;
  }
}
