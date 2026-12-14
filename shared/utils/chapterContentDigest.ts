import type { VolumeSyncDestructiveTargetConfirmation } from "../types/novel";

/**
 * Pure deterministic 64-bit FNV-1a digest for chapter prose strings.
 * Safe in both browser and Node environments without requiring node:crypto.
 */
export function computeChapterContentDigest(content: string | null | undefined): string {
  const normalized = (content ?? "").replace(/\r\n?/g, "\n");
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < normalized.length; i += 1) {
    const code = normalized.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= (code ^ (i & 0xff));
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const hex1 = (h1 >>> 0).toString(16).padStart(8, "0");
  const hex2 = (h2 >>> 0).toString(16).padStart(8, "0");
  return `fnv64:${normalized.length}:${hex1}${hex2}`;
}

export function normalizeSyncTimestamp(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }
  const trimmed = String(value).trim();
  if (!trimmed) return null;
  const parsed = Date.parse(trimmed);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : trimmed;
}

export function computeDestructiveTargetsSignature(
  targets: readonly VolumeSyncDestructiveTargetConfirmation[] | undefined,
): string {
  return JSON.stringify((targets ?? []).map((target) => JSON.stringify([
    target.action, target.chapterId, target.expectedOrder, target.expectedHasContent,
    target.expectedContentHash, normalizeSyncTimestamp(target.expectedUpdatedAt),
  ])).sort());
}
