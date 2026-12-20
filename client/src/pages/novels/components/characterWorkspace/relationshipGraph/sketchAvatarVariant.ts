import type { CharacterGender } from "@ai-novel/shared/types/novel";

export type SketchAvatarGroup = "male" | "female" | "neutral";

export const SKETCH_AVATAR_VARIANT_COUNTS: Record<SketchAvatarGroup, number> = {
  male: 4,
  female: 4,
  neutral: 3,
};

function hashSeed(seed: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function selectSketchAvatarVariant(
  seed: string,
  gender?: CharacterGender | null,
): { group: SketchAvatarGroup; variantIndex: number } {
  const group: SketchAvatarGroup = gender === "male"
    ? "male"
    : gender === "female"
      ? "female"
      : "neutral";
  const count = SKETCH_AVATAR_VARIANT_COUNTS[group];
  const normalized = seed.trim() || "character";
  return {
    group,
    variantIndex: hashSeed(normalized) % count,
  };
}
