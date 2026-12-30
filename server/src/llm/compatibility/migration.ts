import type { LLMProvider, ProviderRequestProtocol } from "@ai-novel/shared/types/llm";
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
  type ModelCapacityOverride,
} from "./profile";
import { clearProbeStatusCache } from "./probe";
import { invalidateCapabilityCache } from "./store";

const CAPABILITY_PREFIX = "modelCompatibility.v1.";
const PROBE_PREFIX = "modelCompatibility.probe.";
const PROFILE_SUFFIXES = [".probed", ".user_override"] as const;
const CAPACITY_SUFFIX = ".capacity_override";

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

function isExplicitProtocol(value: string): value is ProviderRequestProtocol {
  return value === "anthropic" || value === "openai_responses" || value === "openai_compatible";
}

function routeLookupKey(provider: string, model: string): string {
  return `${provider}\0${model}`;
}

function resolveMigrationTargetForProfile(input: {
  suffix: (typeof PROFILE_SUFFIXES)[number];
  profile: ModelCapabilityProfile;
  siblingProbed: ModelCapabilityProfile | undefined;
  defaultProtocol: ProviderRequestProtocol;
  activeProtocols: Set<ProviderRequestProtocol>;
}): ProviderRequestProtocol | null {
  const { suffix, profile, siblingProbed, defaultProtocol, activeProtocols } = input;
  const profileIsAnthropicOnly = isAnthropicOnlyCapabilityProfile(profile);
  const siblingProbedIsAnthropicOnly = siblingProbed ? isAnthropicOnlyCapabilityProfile(siblingProbed) : null;
  const treatAsAnthropicOnly = profileIsAnthropicOnly && siblingProbedIsAnthropicOnly !== false;

  if (treatAsAnthropicOnly) {
    if (defaultProtocol === "anthropic") return null;
    if (activeProtocols.has("anthropic")) return "anthropic";
    if (suffix === ".probed" || siblingProbedIsAnthropicOnly === true) return null;
    if (activeProtocols.size === 1 && activeProtocols.has("openai_responses")) return "openai_responses";
    return null;
  }

  const nonAnthropicTargets = [...activeProtocols].filter(
    (protocol): protocol is "openai_compatible" | "openai_responses" => protocol !== "anthropic",
  );
  if (nonAnthropicTargets.length !== 1) return null;
  const target = nonAnthropicTargets[0];
  return target === defaultProtocol ? null : target;
}

/**
 * One-time safe migration for pre-upgrade 3-tuple capability cache keys.
 * - Combines provider-level protocol settings with per-model `ModelRouteConfig.requestProtocol` overrides.
 * - Built-in `anthropic` keeps its canonical 3-tuple key for Anthropic-only records even when switched.
 * - `.capacity_override` intentionally remains protocol-independent on 3-tuple keys; any legacy `.user_override`
 *   capacity fields are merged into `.capacity_override` without overwriting existing explicit values.
 * - Non-Anthropic profiles never move to `anthropic`, Anthropic-only probes never move to `openai_responses`,
 *   sibling `.probed`/`.user_override` pairs stay consistent, and mixed `openai_compatible` + `openai_responses`
 *   routes stay safely on 3-tuple keys.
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

    const routesPromise = prisma.modelRouteConfig?.findMany
      ? prisma.modelRouteConfig.findMany({
        select: { provider: true, model: true, requestProtocol: true },
      }).catch((error) => {
        if (isPrismaMissingTableError(error)) return [];
        throw error;
      })
      : Promise.resolve([]);

    const [apiKeys, savedProtocols, profileRows, probeRows, routes] = await Promise.all([
      prisma.aPIKey.findMany({ select: { provider: true, baseURL: true, model: true } }),
      listProviderRequestProtocols(),
      prisma.appSetting.findMany({ where: { key: { startsWith: CAPABILITY_PREFIX } } }),
      prisma.appSetting.findMany({ where: { key: { startsWith: PROBE_PREFIX } } }),
      routesPromise,
    ]);

    const apiKeyMap = new Map(apiKeys.map((row) => [row.provider, row]));
    const routesByProviderModel = new Map<string, Array<{ requestProtocol: string }>>();
    for (const route of routes) {
      const provider = route.provider.trim();
      const model = route.model.trim().toLowerCase();
      if (!provider || !model) continue;
      const key = routeLookupKey(provider, model);
      const list = routesByProviderModel.get(key) ?? [];
      list.push({ requestProtocol: route.requestProtocol });
      routesByProviderModel.set(key, list);
    }

    const capacityByLegacyId = new Map<string, ModelCapacityOverride>();
    const probedByLegacyId = new Map<string, ModelCapabilityProfile>();
    for (const row of profileRows) {
      if (row.key.endsWith(CAPACITY_SUFFIX)) {
        const legacyId = row.key.slice(CAPABILITY_PREFIX.length, row.key.length - CAPACITY_SUFFIX.length);
        if (!decodeLegacyTuple(legacyId)) continue;
        try {
          const parsed = capacityOverrideSchema.safeParse(JSON.parse(row.value));
          if (parsed.success) capacityByLegacyId.set(legacyId, parsed.data);
        } catch {
          // Ignore malformed rows.
        }
      } else if (row.key.endsWith(".probed")) {
        const legacyId = row.key.slice(CAPABILITY_PREFIX.length, row.key.length - ".probed".length);
        if (!decodeLegacyTuple(legacyId)) continue;
        try {
          const parsed = capabilityProfileSchema.safeParse(JSON.parse(row.value));
          if (parsed.success) probedByLegacyId.set(legacyId, parsed.data);
        } catch {
          // Ignore malformed rows.
        }
      }
    }

    const existingKeys = new Set([
      ...profileRows.map((row) => row.key),
      ...probeRows.map((row) => row.key),
    ]);
    const migratedKeys: string[] = [];
    const migratedProbedTargetByLegacyId = new Map<string, ProviderRequestProtocol>();

    const preserveLegacyCapacityOverride = async (legacyId: string, profile: ModelCapabilityProfile) => {
      if (profile.maxContext == null && profile.maxOutputTokens == null) return;
      const existing = capacityByLegacyId.get(legacyId);
      const nextMaxContext = existing?.maxContext ?? profile.maxContext;
      const nextMaxOutputTokens = existing?.maxOutputTokens ?? profile.maxOutputTokens;
      const addedContext = existing?.maxContext == null && nextMaxContext != null;
      const addedOutput = existing?.maxOutputTokens == null && nextMaxOutputTokens != null;
      if (!addedContext && !addedOutput) return;

      const capKey = CAPABILITY_PREFIX + legacyId + CAPACITY_SUFFIX;
      const merged = capacityOverrideSchema.parse({
        ...(nextMaxContext != null ? { maxContext: nextMaxContext } : {}),
        ...(nextMaxOutputTokens != null ? { maxOutputTokens: nextMaxOutputTokens } : {}),
        updatedAt: existing?.updatedAt ?? profile.updatedAt,
      });
      await prisma.appSetting.upsert({
        where: { key: capKey },
        create: { key: capKey, value: JSON.stringify(merged) },
        update: { value: JSON.stringify(merged) },
      });
      capacityByLegacyId.set(legacyId, merged);
      existingKeys.add(capKey);
    };

    const resolveActiveProtocols = (provider: string, model: string, host: string) => {
      const apiKey = apiKeyMap.get(provider);
      const configuredBaseURL = resolveProviderBaseUrl(
        provider,
        apiKey?.baseURL ?? undefined,
        apiKey?.baseURL ?? undefined,
      );
      const configuredHost = safeHost(configuredBaseURL);
      if (host && configuredHost && host !== configuredHost) return null;

      const defaultProtocol = defaultCapabilityProtocol(provider as LLMProvider);
      const providerProtocol = resolveEffectiveProviderProtocol(
        provider,
        savedProtocols.get(provider),
        configuredBaseURL,
      );
      const matchingRoutes = routesByProviderModel.get(routeLookupKey(provider, model)) ?? [];
      const activeProtocols = new Set<ProviderRequestProtocol>();
      if (matchingRoutes.length > 0) {
        for (const route of matchingRoutes) {
          activeProtocols.add(isExplicitProtocol(route.requestProtocol) ? route.requestProtocol : providerProtocol);
        }
        if (
          providerProtocol !== defaultProtocol
          && (apiKey?.model?.trim().toLowerCase() ?? "") === model
        ) {
          activeProtocols.add(providerProtocol);
        }
      } else {
        activeProtocols.add(providerProtocol);
      }
      if ([...activeProtocols].every((protocol) => protocol === defaultProtocol)) return null;
      return { defaultProtocol, activeProtocols };
    };

    for (const row of profileRows) {
      const suffix = PROFILE_SUFFIXES.find((candidate) => row.key.endsWith(candidate));
      if (!suffix) continue;
      const legacyId = row.key.slice(CAPABILITY_PREFIX.length, row.key.length - suffix.length);
      const tuple = decodeLegacyTuple(legacyId);
      if (!tuple) continue;

      let parsedValue: unknown;
      try {
        parsedValue = JSON.parse(row.value);
      } catch {
        continue;
      }
      const parsed = capabilityProfileSchema.safeParse(parsedValue);
      if (!parsed.success) continue;

      if (suffix === ".user_override") {
        await preserveLegacyCapacityOverride(legacyId, parsed.data);
      }

      const [provider, model, host] = tuple;
      const active = resolveActiveProtocols(provider, model, host);
      if (!active) continue;

      const targetProtocol = resolveMigrationTargetForProfile({
        suffix,
        profile: parsed.data,
        siblingProbed: probedByLegacyId.get(legacyId),
        defaultProtocol: active.defaultProtocol,
        activeProtocols: active.activeProtocols,
      });
      if (!targetProtocol) continue;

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
        migratedProbedTargetByLegacyId.set(legacyId, targetProtocol);
      }
    }

    for (const row of probeRows) {
      const legacyId = row.key.slice(PROBE_PREFIX.length);
      const tuple = decodeLegacyTuple(legacyId);
      if (!tuple) continue;
      const [provider, model, host] = tuple;

      let targetProtocol: ProviderRequestProtocol | null = migratedProbedTargetByLegacyId.get(legacyId) ?? null;
      if (!targetProtocol) {
        if (probedByLegacyId.has(legacyId)) continue;
        const active = resolveActiveProtocols(provider, model, host);
        if (
          active
          && active.activeProtocols.size === 1
          && active.activeProtocols.has("openai_responses")
          && active.defaultProtocol !== "openai_responses"
        ) {
          targetProtocol = "openai_responses";
        }
      }
      if (!targetProtocol) continue;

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
