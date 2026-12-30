import { prisma } from "../../db/prisma";
import { builtinCapability } from "./defaults";
import {
  capabilityProfileSchema,
  capacityOverridePatchSchema,
  capacityOverrideSchema,
  identityKey,
  type CapacityOverridePatch,
  type ModelCapabilityProfile,
  type ModelCapacityOverride,
  type ModelIdentity,
  type StructuredMode,
} from "./profile";

const prefix = "modelCompatibility.v1.";
interface CapabilityCacheEntry {
  probed?: ModelCapabilityProfile;
  user_override?: ModelCapabilityProfile;
  capacity_override?: ModelCapacityOverride;
}
const cache = new Map<string, CapabilityCacheEntry>();
const loads = new Map<string, Promise<void>>();
let writes: Promise<unknown> = Promise.resolve();

function getCacheEntries(input: ModelIdentity): {
  exact: CapabilityCacheEntry | undefined;
  generic: CapabilityCacheEntry | undefined;
} {
  return {
    exact: cache.get(identityKey(input)),
    generic: cache.get(identityKey({ ...input, baseURL: undefined })),
  };
}

export function storedCapacityOverride(input: ModelIdentity): {
  maxContext?: number;
  maxOutputTokens?: number;
  hasAny: boolean;
} {
  const { exact, generic } = getCacheEntries(input);
  const maxContext = exact?.capacity_override?.maxContext
    ?? generic?.capacity_override?.maxContext
    ?? exact?.user_override?.maxContext
    ?? generic?.user_override?.maxContext;
  const maxOutputTokens = exact?.capacity_override?.maxOutputTokens
    ?? generic?.capacity_override?.maxOutputTokens
    ?? exact?.user_override?.maxOutputTokens
    ?? generic?.user_override?.maxOutputTokens;
  return {
    ...(maxContext !== undefined ? { maxContext } : {}),
    ...(maxOutputTokens !== undefined ? { maxOutputTokens } : {}),
    hasAny: maxContext !== undefined || maxOutputTokens !== undefined,
  };
}

function mergeCapacityFields(
  base: ModelCapabilityProfile,
  input: ModelIdentity,
): ModelCapabilityProfile {
  const { exact, generic } = getCacheEntries(input);
  const maxContext = exact?.capacity_override?.maxContext
    ?? generic?.capacity_override?.maxContext
    ?? base.maxContext;
  const maxOutputTokens = exact?.capacity_override?.maxOutputTokens
    ?? generic?.capacity_override?.maxOutputTokens
    ?? base.maxOutputTokens;
  if (maxContext === base.maxContext && maxOutputTokens === base.maxOutputTokens) {
    return base;
  }
  return {
    ...base,
    ...(maxContext !== undefined ? { maxContext } : {}),
    ...(maxOutputTokens !== undefined ? { maxOutputTokens } : {}),
  };
}

export function storedCapability(input: ModelIdentity): ModelCapabilityProfile | undefined {
  const { exact, generic } = getCacheEntries(input);
  const base = exact?.user_override ?? generic?.user_override ?? exact?.probed ?? generic?.probed;
  if (!base) return undefined;
  return mergeCapacityFields(base, input);
}

export function resolveCapability(input: ModelIdentity): ModelCapabilityProfile {
  const base = storedCapability(input) ?? builtinCapability(input);
  return mergeCapacityFields(base, input);
}

export async function loadCapability(
  input: ModelIdentity,
  options?: { fresh?: boolean },
): Promise<ModelCapabilityProfile> {
  const identities = [input, { ...input, baseURL: undefined }];
  const seenIds = new Set<string>();
  for (const identity of identities) {
    const id = identityKey(identity);
    if (seenIds.has(id)) continue;
    seenIds.add(id);
    if (options?.fresh) {
      loads.delete(id);
    }
    if (!loads.has(id)) loads.set(id, (async () => {
      const rows = await prisma.appSetting.findMany({
        where: {
          key: {
            in: [
              prefix + id + ".probed",
              prefix + id + ".user_override",
              prefix + id + ".capacity_override",
            ],
          },
        },
      });
      const entry: CapabilityCacheEntry = {};
      for (const row of rows) {
        if (row.key.endsWith(".capacity_override")) {
          entry.capacity_override = capacityOverrideSchema.parse(JSON.parse(row.value));
          continue;
        }
        const profile = capabilityProfileSchema.parse(JSON.parse(row.value));
        if (profile.source !== "builtin_default") entry[profile.source] = profile;
      }
      cache.set(id, entry);
    })().catch((error) => { loads.delete(id); throw error; }));
    await loads.get(id);
  }
  return resolveCapability(input);
}

export async function loadObservedCapability(input: ModelIdentity): Promise<ModelCapabilityProfile> {
  await loadCapability(input);
  return cache.get(identityKey(input))?.probed
    ?? cache.get(identityKey({ ...input, baseURL: undefined }))?.probed
    ?? builtinCapability(input);
}

export async function clearCapabilityOverride(
  input: ModelIdentity,
  options?: { includeCapacity?: boolean },
): Promise<void> {
  await loadCapability(input);
  // Both identities participate in override resolution for this provider/model.
  const ids = new Set([identityKey(input), identityKey({ ...input, baseURL: undefined })]);
  const keys = [...ids].flatMap((id) => [
    prefix + id + ".user_override",
    ...(options?.includeCapacity ? [prefix + id + ".capacity_override"] : []),
  ]);
  await prisma.appSetting.deleteMany({ where: { key: { in: keys } } });
  for (const id of ids) {
    cache.delete(id);
    loads.delete(id);
  }
  await loadCapability(input);
}

export async function saveCapacityOverride(
  input: ModelIdentity,
  rawPatch: CapacityOverridePatch,
): Promise<ModelCapabilityProfile> {
  const patch = capacityOverridePatchSchema.parse(rawPatch);
  const write = writes.catch(() => undefined).then(async () => {
    await loadCapability(input, { fresh: true });
    const exactId = identityKey(input);
    const genericId = identityKey({ ...input, baseURL: undefined });
    const allIds = [...new Set([exactId, genericId])];
    const now = new Date().toISOString();

    // Update sparse capacity_override on exact identity
    const existingExact = cache.get(exactId)?.capacity_override;
    const nextExact: Partial<ModelCapacityOverride> = {
      ...(existingExact?.maxContext !== undefined ? { maxContext: existingExact.maxContext } : {}),
      ...(existingExact?.maxOutputTokens !== undefined ? { maxOutputTokens: existingExact.maxOutputTokens } : {}),
    };
    if (patch.maxContext !== undefined) {
      if (patch.maxContext === null) delete nextExact.maxContext;
      else nextExact.maxContext = patch.maxContext;
    }
    if (patch.maxOutputTokens !== undefined) {
      if (patch.maxOutputTokens === null) delete nextExact.maxOutputTokens;
      else nextExact.maxOutputTokens = patch.maxOutputTokens;
    }

    const exactCapKey = prefix + exactId + ".capacity_override";
    if (nextExact.maxContext === undefined && nextExact.maxOutputTokens === undefined) {
      await prisma.appSetting.deleteMany({ where: { key: exactCapKey } });
      const currentEntry = { ...(cache.get(exactId) ?? {}) };
      delete currentEntry.capacity_override;
      cache.set(exactId, currentEntry);
    } else {
      const parsed = capacityOverrideSchema.parse({ ...nextExact, updatedAt: now });
      await prisma.appSetting.upsert({
        where: { key: exactCapKey },
        create: { key: exactCapKey, value: JSON.stringify(parsed) },
        update: { value: JSON.stringify(parsed) },
      });
      cache.set(exactId, { ...(cache.get(exactId) ?? {}), capacity_override: parsed });
    }

    // When explicitly resetting a field to null, strip ONLY that field from generic capacity_override
    // and any legacy user_override rows without touching other compatibility overrides.
    const fieldsToClear: Array<"maxContext" | "maxOutputTokens"> = [];
    if (patch.maxContext === null) fieldsToClear.push("maxContext");
    if (patch.maxOutputTokens === null) fieldsToClear.push("maxOutputTokens");

    if (fieldsToClear.length > 0) {
      if (genericId !== exactId) {
        const existingGeneric = cache.get(genericId)?.capacity_override;
        if (existingGeneric) {
          const nextGeneric: Partial<ModelCapacityOverride> = { ...existingGeneric };
          for (const field of fieldsToClear) delete nextGeneric[field];
          const genericCapKey = prefix + genericId + ".capacity_override";
          if (nextGeneric.maxContext === undefined && nextGeneric.maxOutputTokens === undefined) {
            await prisma.appSetting.deleteMany({ where: { key: genericCapKey } });
            const entry = { ...(cache.get(genericId) ?? {}) };
            delete entry.capacity_override;
            cache.set(genericId, entry);
          } else {
            const parsed = capacityOverrideSchema.parse({ ...nextGeneric, updatedAt: now });
            await prisma.appSetting.upsert({
              where: { key: genericCapKey },
              create: { key: genericCapKey, value: JSON.stringify(parsed) },
              update: { value: JSON.stringify(parsed) },
            });
            cache.set(genericId, { ...(cache.get(genericId) ?? {}), capacity_override: parsed });
          }
        }
      }

      for (const id of allIds) {
        const legacyOverride = cache.get(id)?.user_override;
        if (!legacyOverride) continue;
        const needsUpdate = fieldsToClear.some((field) => legacyOverride[field] !== undefined);
        if (!needsUpdate) continue;
        const updatedLegacy: ModelCapabilityProfile = { ...legacyOverride, updatedAt: now };
        for (const field of fieldsToClear) delete updatedLegacy[field];
        const parsedLegacy = capabilityProfileSchema.parse(updatedLegacy);
        const legacyKey = prefix + id + ".user_override";
        await prisma.appSetting.upsert({
          where: { key: legacyKey },
          create: { key: legacyKey, value: JSON.stringify(parsedLegacy) },
          update: { value: JSON.stringify(parsedLegacy) },
        });
        cache.set(id, { ...(cache.get(id) ?? {}), user_override: parsedLegacy });
      }
    }

    return resolveCapability(input);
  });
  writes = write;
  return write;
}

export async function saveCapability(input: ModelIdentity, value: ModelCapabilityProfile): Promise<ModelCapabilityProfile> {
  const profile = capabilityProfileSchema.parse({ ...value, updatedAt: new Date().toISOString() });
  if (profile.source === "builtin_default") throw new Error("Only probed capabilities and user overrides are persisted.");
  const id = identityKey(input);
  const key = prefix + id + "." + profile.source;
  await prisma.appSetting.upsert({ where: { key }, create: { key, value: JSON.stringify(profile) }, update: { value: JSON.stringify(profile) } });
  cache.set(id, { ...cache.get(id), [profile.source]: profile });
  return profile;
}

export async function recordFailedMode(input: ModelIdentity, mode: StructuredMode): Promise<void> {
  if (mode === "prompt_only") return;
  // Serialize read/modify/write so concurrent failures cannot erase each other.
  const write = writes.catch(() => undefined).then(async () => {
    const previous = await loadObservedCapability(input);
    if (previous.failedModes.includes(mode)) return;
    await saveCapability(input, { ...previous, source: "probed", failedModes: [...previous.failedModes, mode] });
  });
  writes = write;
  await write;
}

export function invalidateCapabilityCache(): void {
  cache.clear();
  loads.clear();
}

export async function deleteCapabilityProfiles(start: string): Promise<void> {
  const rows = await prisma.appSetting.findMany({ where: { key: { startsWith: prefix + start } }, select: { key: true } });
  const keys = rows.map(row => row.key).filter(key => key.startsWith(prefix + start));
  if (keys.length) await prisma.appSetting.deleteMany({ where: { key: { in: keys } } });
  for (const id of new Set([...cache.keys(), ...loads.keys()])) {
    if (id.startsWith(start)) {
      cache.delete(id);
      loads.delete(id);
    }
  }
}
