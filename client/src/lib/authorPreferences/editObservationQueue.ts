import type {
  AuthorEditObservation,
  AuthorEditSignalSource,
  AuthorPreferenceCandidate,
  AuthorPreferenceScope,
} from "@ai-novel/shared/types/novel/authorPersonalization";

export const MIN_ACTIVE_EDIT_SIGNALS = 2;
const MAX_PENDING_OBSERVATIONS = 8;
const MAX_DISMISSED_SIGNATURES = 40;
const MAX_PASSAGE_CHARS = 320;
const MIN_PASSAGE_CHARS = 4;
const MAX_ANCHOR_CHARS = 60;

const ACTIVE_SIGNAL_SOURCES = new Set<AuthorEditSignalSource>([
  "active_edit",
  "active_approval",
  "rejected_suggestion",
  "route_choice",
]);

export type PendingEditObservationItem = Omit<AuthorEditObservation, "novelId"> & {
  fingerprint: string;
  recordedAt: string;
};

export interface ProposalRetryState {
  failedBatchIds: string[];
  attempts: number;
  nextRetryAt: number;
}

export interface EditObservationQueueState {
  pending: PendingEditObservationItem[];
  dismissedSignatures: string[];
  proposalRetry?: ProposalRetryState | null;
}

const PROPOSAL_RETRY_BASE_MS = 30_000;
const PROPOSAL_RETRY_MAX_MS = 15 * 60_000;

const memoryFallbackStore = new Map<string, string>();

function storageKey(novelId: string): string {
  return `ai-novel.author-edit-observations.v1:${novelId}`;
}

function getStorage(explicit?: Storage | null): Storage | null {
  if (explicit !== undefined) return explicit;
  if (typeof window !== "undefined" && window.localStorage) {
    return window.localStorage;
  }
  return null;
}

function readRaw(key: string, storage?: Storage | null): string | null {
  const target = getStorage(storage);
  if (target) {
    try {
      return target.getItem(key);
    } catch {
      return memoryFallbackStore.get(key) ?? null;
    }
  }
  return memoryFallbackStore.get(key) ?? null;
}

function writeRaw(key: string, value: string, storage?: Storage | null): void {
  const target = getStorage(storage);
  if (target) {
    try {
      target.setItem(key, value);
      return;
    } catch {
      // Fall through to in-memory storage when quota/privacy blocks localStorage.
    }
  }
  memoryFallbackStore.set(key, value);
}

function normalizeText(text: string): string {
  return text.replace(/\r\n/g, "\n").trim();
}

function splitParagraphs(text: string): string[] {
  return normalizeText(text)
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function clipPassage(text: string): string {
  const compacted = text.replace(/\s+/g, " ").trim();
  if (compacted.length <= MAX_PASSAGE_CHARS) return compacted;
  return compacted.slice(0, MAX_PASSAGE_CHARS).trim();
}

function clipWithAnchorPrefix(anchor: string, body: string): string {
  const safeAnchor = anchor.trim();
  const safeBody = body.replace(/\s+/g, " ").trim();
  if (!safeAnchor) return clipPassage(safeBody);
  if (!safeBody) return safeAnchor;
  const remaining = Math.max(16, MAX_PASSAGE_CHARS - safeAnchor.length - 1);
  return `${safeAnchor} ${safeBody.slice(0, remaining).trim()}`;
}

function clipWithAnchorSuffix(body: string, anchor: string): string {
  const safeAnchor = anchor.trim();
  const safeBody = body.replace(/\s+/g, " ").trim();
  if (!safeAnchor) return clipPassage(safeBody);
  if (!safeBody) return safeAnchor;
  const remaining = Math.max(16, MAX_PASSAGE_CHARS - safeAnchor.length - 1);
  return `${safeBody.slice(0, remaining).trim()} ${safeAnchor}`;
}

function computeSimpleFingerprint(chapterOrder: number, beforeText: string, afterText: string): string {
  const raw = `${chapterOrder}|${beforeText.slice(0, 120)}|${afterText.slice(0, 120)}`;
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i += 1) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${chapterOrder}-${(hash >>> 0).toString(36)}`;
}

/**
 * Extracts a concise active-edit observation from a manual chapter save.
 * Returns `null` for snapshot restores, passive retentions, model auto-repairs,
 * empty drafts, or trivial/no-op saves.
 */
export function extractManualEditObservation(input: {
  chapterId: string;
  chapterOrder: number;
  beforeContent: string;
  afterContent: string;
  signalSource?: AuthorEditSignalSource;
  isSnapshotRestore?: boolean;
  characterId?: string | null;
  sceneTag?: string | null;
}): PendingEditObservationItem | null {
  if (input.isSnapshotRestore) return null;
  const signalSource: AuthorEditSignalSource = input.signalSource ?? "active_edit";
  if (!ACTIVE_SIGNAL_SOURCES.has(signalSource)) return null;

  const beforeNorm = normalizeText(input.beforeContent);
  const afterNorm = normalizeText(input.afterContent);
  if (!beforeNorm || !afterNorm || beforeNorm === afterNorm) return null;

  const beforeParas = splitParagraphs(beforeNorm);
  const afterParas = splitParagraphs(afterNorm);

  let prefix = 0;
  while (
    prefix < beforeParas.length
    && prefix < afterParas.length
    && beforeParas[prefix] === afterParas[prefix]
  ) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < beforeParas.length - prefix
    && suffix < afterParas.length - prefix
    && beforeParas[beforeParas.length - 1 - suffix] === afterParas[afterParas.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const rawBefore = beforeParas.slice(prefix, beforeParas.length - suffix).join(" ").replace(/\s+/g, " ").trim();
  const rawAfter = afterParas.slice(prefix, afterParas.length - suffix).join(" ").replace(/\s+/g, " ").trim();
  if (Math.max(rawBefore.length, rawAfter.length) < MIN_PASSAGE_CHARS || rawBefore === rawAfter) {
    return null;
  }

  let changedBefore: string;
  let changedAfter: string;
  if (rawBefore.length === 0 || rawAfter.length === 0) {
    if (prefix > 0) {
      const anchor = beforeParas[prefix - 1]!.replace(/\s+/g, " ").trim().slice(-MAX_ANCHOR_CHARS).trim();
      changedBefore = rawBefore ? clipWithAnchorPrefix(anchor, rawBefore) : anchor;
      changedAfter = rawAfter ? clipWithAnchorPrefix(anchor, rawAfter) : anchor;
    } else if (suffix > 0) {
      const anchor = beforeParas[beforeParas.length - suffix]!.replace(/\s+/g, " ").trim().slice(0, MAX_ANCHOR_CHARS).trim();
      changedBefore = rawBefore ? clipWithAnchorSuffix(rawBefore, anchor) : anchor;
      changedAfter = rawAfter ? clipWithAnchorSuffix(rawAfter, anchor) : anchor;
    } else {
      return null;
    }
  } else {
    changedBefore = clipPassage(rawBefore);
    changedAfter = clipPassage(rawAfter);
  }

  if (
    changedBefore.length < 1
    || changedAfter.length < 1
    || changedBefore === changedAfter
  ) {
    return null;
  }

  const fingerprint = computeSimpleFingerprint(input.chapterOrder, changedBefore, changedAfter);
  return {
    observationId: `obs-${input.chapterId}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    chapterOrder: input.chapterOrder,
    signalSource,
    beforeText: changedBefore,
    afterText: changedAfter,
    ...(input.characterId ? { characterId: input.characterId } : {}),
    ...(input.sceneTag ? { sceneTag: input.sceneTag } : {}),
    fingerprint,
    recordedAt: new Date().toISOString(),
  };
}

export function loadEditObservationState(novelId: string, storage?: Storage | null): EditObservationQueueState {
  if (!novelId) return { pending: [], dismissedSignatures: [] };
  const raw = readRaw(storageKey(novelId), storage);
  if (!raw) return { pending: [], dismissedSignatures: [] };
  try {
    const parsed = JSON.parse(raw) as Partial<EditObservationQueueState>;
    return {
      pending: Array.isArray(parsed.pending)
        ? parsed.pending.filter((item) => item && typeof item.beforeText === "string" && typeof item.afterText === "string")
        : [],
      dismissedSignatures: Array.isArray(parsed.dismissedSignatures)
        ? parsed.dismissedSignatures.filter((item): item is string => typeof item === "string")
        : [],
      ...(parsed.proposalRetry && typeof parsed.proposalRetry.nextRetryAt === "number"
        ? { proposalRetry: parsed.proposalRetry }
        : {}),
    };
  } catch {
    return { pending: [], dismissedSignatures: [] };
  }
}

export function saveEditObservationState(
  novelId: string,
  state: EditObservationQueueState,
  storage?: Storage | null,
): void {
  if (!novelId) return;
  writeRaw(storageKey(novelId), JSON.stringify(state), storage);
}

export function recordEditObservation(
  novelId: string,
  observation: PendingEditObservationItem,
  storage?: Storage | null,
): EditObservationQueueState {
  const current = loadEditObservationState(novelId, storage);
  const last = current.pending[current.pending.length - 1];
  if (last && last.fingerprint === observation.fingerprint) {
    return current;
  }
  const deduped = current.pending.filter((item) => item.fingerprint !== observation.fingerprint);
  const next: EditObservationQueueState = {
    ...current,
    pending: [...deduped, observation].slice(-MAX_PENDING_OBSERVATIONS),
  };
  saveEditObservationState(novelId, next, storage);
  return next;
}

export function getProposalReadyObservations(
  state: EditObservationQueueState,
): PendingEditObservationItem[] | null {
  const active = state.pending.filter(
    (item) => ACTIVE_SIGNAL_SOURCES.has(item.signalSource) && item.beforeText.trim() !== item.afterText.trim(),
  );
  if (active.length < MIN_ACTIVE_EDIT_SIGNALS) {
    return null;
  }
  return active;
}

export function markObservationsConsumed(
  novelId: string,
  consumedIds?: ReadonlyArray<string>,
  storage?: Storage | null,
): EditObservationQueueState {
  const current = loadEditObservationState(novelId, storage);
  const removeSet = consumedIds ? new Set(consumedIds) : null;
  const next: EditObservationQueueState = {
    pending: removeSet
      ? current.pending.filter((item) => !removeSet.has(item.observationId))
      : [],
    dismissedSignatures: current.dismissedSignatures,
  };
  saveEditObservationState(novelId, next, storage);
  return next;
}

/**
 * Keeps the failed batch queued and delays the next attempt with exponential backoff.
 */
export function markProposalFailed(
  novelId: string,
  failedBatchIds: ReadonlyArray<string>,
  now: number = Date.now(),
  storage?: Storage | null,
): EditObservationQueueState {
  const current = loadEditObservationState(novelId, storage);
  const attempts = (current.proposalRetry?.attempts ?? 0) + 1;
  const delay = Math.min(PROPOSAL_RETRY_BASE_MS * 2 ** (attempts - 1), PROPOSAL_RETRY_MAX_MS);
  const next: EditObservationQueueState = {
    ...current,
    proposalRetry: { failedBatchIds: [...failedBatchIds], attempts, nextRetryAt: now + delay },
  };
  saveEditObservationState(novelId, next, storage);
  return next;
}

export function isProposalRetryDue(state: EditObservationQueueState, now: number = Date.now()): boolean {
  return !state.proposalRetry || now >= state.proposalRetry.nextRetryAt;
}

export function buildCandidateSignature(
  candidate: Pick<AuthorPreferenceCandidate, "dimension" | "title" | "ruleStatement">,
): string {
  return `${candidate.dimension}:${candidate.title.trim()}:${candidate.ruleStatement.trim()}`;
}

export function dismissPreferenceCandidate(
  novelId: string,
  candidate: Pick<AuthorPreferenceCandidate, "dimension" | "title" | "ruleStatement">,
  storage?: Storage | null,
): EditObservationQueueState {
  const current = loadEditObservationState(novelId, storage);
  const signature = buildCandidateSignature(candidate);
  const dismissed = Array.from(new Set([...current.dismissedSignatures, signature])).slice(-MAX_DISMISSED_SIGNATURES);
  const next: EditObservationQueueState = {
    ...current,
    dismissedSignatures: dismissed,
  };
  saveEditObservationState(novelId, next, storage);
  return next;
}

export function filterDismissedCandidates(
  candidates: ReadonlyArray<AuthorPreferenceCandidate>,
  dismissedSignatures: ReadonlyArray<string>,
): AuthorPreferenceCandidate[] {
  const dismissed = new Set(dismissedSignatures);
  return candidates.filter((candidate) => !dismissed.has(buildCandidateSignature(candidate)));
}

export interface ConfirmPreferenceScopeSelection {
  scope: AuthorPreferenceScope;
  /** Explicit target chapter for `once`; defaults to the chapter after the edited one. */
  chapterOrder?: number | null;
  characterId?: string | null;
  sceneTag?: string | null;
}

export type NormalizedConfirmPreferenceScope =
  | { ok: true; scope: "once"; chapterOrder: number }
  | { ok: true; scope: "scene"; sceneTag: string }
  | { ok: true; scope: "character"; characterId: string }
  | { ok: true; scope: "book" | "author_long_term" }
  | { ok: false; scope: AuthorPreferenceScope; missing: "chapterOrder" | "sceneTag" | "characterId" };

function isChapterOrder(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1;
}

/**
 * Resolves where a confirmed preference applies. A narrow scope without its target
 * is rejected: it must never widen into a book-wide rule.
 */
export function normalizeConfirmPreferenceScope(
  candidate: Pick<AuthorPreferenceCandidate, "recommendedScope">,
  chapterOrder?: number | null,
  selection?: ConfirmPreferenceScopeSelection | null,
): NormalizedConfirmPreferenceScope {
  const scope: AuthorPreferenceScope = selection?.scope ?? candidate.recommendedScope;
  if (scope === "once") {
    if (isChapterOrder(selection?.chapterOrder)) {
      return { ok: true, scope, chapterOrder: selection.chapterOrder };
    }
    return isChapterOrder(chapterOrder)
      ? { ok: true, scope, chapterOrder: chapterOrder + 1 }
      : { ok: false, scope, missing: "chapterOrder" };
  }
  if (scope === "scene") {
    const sceneTag = selection?.sceneTag?.trim();
    return sceneTag ? { ok: true, scope, sceneTag } : { ok: false, scope, missing: "sceneTag" };
  }
  if (scope === "character") {
    const characterId = selection?.characterId?.trim();
    return characterId ? { ok: true, scope, characterId } : { ok: false, scope, missing: "characterId" };
  }
  return { ok: true, scope };
}
