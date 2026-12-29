import type {
  CharacterAliasHistory,
  EpistemicAwarenessStatus,
  EpistemicFactDefinition,
  EpistemicKnowledgeUpdate,
} from "@ai-novel/shared/types/novel/bookUnderstanding";
import type { ChapterWriteContext } from "@ai-novel/shared/types/chapterRuntime";
import { lookupScopedProseEvidence } from "../../context/proseEvidenceLookup";
import {
  resolveCharacterNameAsOfChapter,
  resolveEpistemicPerspectiveView,
} from "../../understanding";

const MAX_DISTANT_SCENE_QUERIES = 10;
const DEFAULT_RESERVED_EXTRA_QUERY_SLOTS = 3;
const MAX_DISTANT_PROSE_EXCERPTS = 4;
const DISTANT_PROSE_TOKEN_BUDGET = 1200;

export interface DroppedDistantQueryRecord {
  query: string;
  origin: "base" | "extra";
  reason:
    | "duplicate"
    | "invalid_or_stopword"
    | "evicted_by_reserved_extra_slot"
    | "exceeded_query_limit";
}

export interface MergedDistantSceneQueriesResult {
  selectedQueries: string[];
  droppedQueries: DroppedDistantQueryRecord[];
  reservedExtraSlotsUsed: number;
}

export interface DistantProseEvidenceResolutionTrace {
  baseQueries: string[];
  extraQueries: string[];
  selectedQueries: string[];
  droppedQueries: DroppedDistantQueryRecord[];
  recalledExcerptsCount: number;
  deliveredExcerptCount: number;
  deliveredLines: string[];
  omittedExcerpts: Array<{
    chapterOrder: number;
    chapterTitle: string;
    matchedQuery: string | null;
    reason: "already_in_previous_chapter_full_text" | "exceeded_max_excerpts_cap";
  }>;
  truncatedExcerptsCount: number;
  scopeCutoffOrder: number;
}
const MAX_EPISTEMIC_PARTICIPANTS = 6;
const MAX_EPISTEMIC_BOUNDARY_LINES = 12;

const GENERIC_QUERY_STOPWORDS = new Set([
  "主角",
  "配角",
  "反派",
  "本章",
  "章节",
  "上一章",
  "下一章",
  "推进",
  "保留",
  "伏笔",
  "关系",
  "秘密",
  "冲突",
  "目标",
  "必须",
  "不要",
  "禁止",
  "结尾",
  "钩子",
  "线索",
  "悬念",
  "真相",
  "任务",
  "剧情",
  "状态",
  "场景",
  "对话",
  "情绪",
  "代价",
]);

const EPISTEMIC_STATUS_LABELS: Record<EpistemicAwarenessStatus, string> = {
  knows_truth: "已知",
  suspects: "怀疑",
  believes_false: "误以为真",
  unaware: "未察觉",
};

function parseStringArray(raw: string | null | undefined, limit = 4): string[] {
  if (!raw || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.map((item) => String(item).trim()).filter(Boolean).slice(0, limit)
      : [];
  } catch {
    return [];
  }
}

function pushQueryCandidate(target: string[], seen: Set<string>, raw: string | null | undefined): void {
  const cleaned = (raw ?? "")
    .replace(/[《》「」『』“”"'()（）【】[\]]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length < 2 || cleaned.length > 18) return;
  if (GENERIC_QUERY_STOPWORDS.has(cleaned)) return;
  if (seen.has(cleaned)) return;
  seen.add(cleaned);
  target.push(cleaned);
}

function extractQuotedTerms(text: string | null | undefined): string[] {
  if (!text) return [];
  const terms: string[] = [];
  const pattern = /[《「『“"]([^》」』”"]{2,18})[》」』”"]/g;
  let match: RegExpExecArray | null = pattern.exec(text);
  while (match !== null) {
    if (match[1]) terms.push(match[1]);
    match = pattern.exec(text);
  }
  return terms;
}

/**
 * Pure, deterministic extractor for distant prose clue queries from structured
 * chapter contracts (payoffs, resources, open conflicts, and quoted mission anchors).
 */
export function extractDistantSceneQueries(input: {
  payoffDirectives?: ReadonlyArray<{ title?: string | null; reason?: string | null }>;
  payoffLedgerItems?: ReadonlyArray<{ title?: string | null }>;
  characterResourceNames?: ReadonlyArray<string | null | undefined>;
  openConflictTitles?: ReadonlyArray<string | null | undefined>;
  chapterMission?: {
    title?: string | null;
    objective?: string | null;
    expectation?: string | null;
    mustAdvance?: ReadonlyArray<string>;
    mustPreserve?: ReadonlyArray<string>;
    hookTarget?: string | null;
    taskSheet?: string | null;
  } | null;
}): string[] {
  const queries: string[] = [];
  const seen = new Set<string>();
  const add = (value: string | null | undefined) => {
    if (queries.length >= MAX_DISTANT_SCENE_QUERIES) return;
    pushQueryCandidate(queries, seen, value);
  };

  for (const directive of input.payoffDirectives ?? []) {
    add(directive.title);
    for (const quoted of extractQuotedTerms(directive.reason)) {
      add(quoted);
    }
  }
  for (const item of input.payoffLedgerItems ?? []) {
    add(item.title);
  }
  for (const resourceName of input.characterResourceNames ?? []) {
    add(resourceName);
  }
  for (const conflictTitle of input.openConflictTitles ?? []) {
    add(conflictTitle);
    for (const quoted of extractQuotedTerms(conflictTitle)) {
      add(quoted);
    }
  }
  if (input.chapterMission) {
    const missionTexts = [
      input.chapterMission.title,
      input.chapterMission.objective,
      input.chapterMission.expectation,
      input.chapterMission.hookTarget,
      input.chapterMission.taskSheet,
      ...(input.chapterMission.mustAdvance ?? []),
      ...(input.chapterMission.mustPreserve ?? []),
    ];
    for (const text of missionTexts) {
      for (const quoted of extractQuotedTerms(text)) {
        add(quoted);
      }
    }
  }

  return queries.slice(0, MAX_DISTANT_SCENE_QUERIES);
}

function normalizeQueryCandidate(raw: string | null | undefined): {
  cleaned: string;
  invalidReason: "invalid_or_stopword" | null;
} {
  const cleaned = (raw ?? "")
    .replace(/[《》「」『』“”"'()（）【】[\]]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length < 2 || cleaned.length > 18 || GENERIC_QUERY_STOPWORDS.has(cleaned)) {
    return { cleaned, invalidReason: "invalid_or_stopword" };
  }
  return { cleaned, invalidReason: null };
}

/**
 * Deterministically merges base contract queries with priority extra queries (from D4 / F4 prose-first / active lookup).
 * When base queries saturate `maxTotal`, reserves up to `reservedExtraSlots` slots for extra queries
 * and explicitly records every dropped query with its exact reason.
 */
export function mergeDistantSceneQueriesWithBudget(input: {
  baseQueries: ReadonlyArray<string>;
  extraQueries?: ReadonlyArray<string>;
  maxTotal?: number;
  reservedExtraSlots?: number;
}): MergedDistantSceneQueriesResult {
  const maxTotal = Math.max(1, Math.min(input.maxTotal ?? MAX_DISTANT_SCENE_QUERIES, 20));
  const reservedExtraSlots = Math.max(0, Math.min(input.reservedExtraSlots ?? DEFAULT_RESERVED_EXTRA_QUERY_SLOTS, maxTotal));
  const droppedQueries: DroppedDistantQueryRecord[] = [];

  const validExtra: string[] = [];
  const seenExtra = new Set<string>();
  for (const raw of input.extraQueries ?? []) {
    const { cleaned, invalidReason } = normalizeQueryCandidate(raw);
    if (invalidReason) {
      if (raw && raw.trim()) {
        droppedQueries.push({ query: raw.trim(), origin: "extra", reason: "invalid_or_stopword" });
      }
      continue;
    }
    if (seenExtra.has(cleaned)) {
      droppedQueries.push({ query: cleaned, origin: "extra", reason: "duplicate" });
      continue;
    }
    seenExtra.add(cleaned);
    validExtra.push(cleaned);
  }

  const validBase: string[] = [];
  const seenBase = new Set<string>();
  for (const raw of input.baseQueries) {
    const { cleaned, invalidReason } = normalizeQueryCandidate(raw);
    if (invalidReason) {
      if (raw && raw.trim()) {
        droppedQueries.push({ query: raw.trim(), origin: "base", reason: "invalid_or_stopword" });
      }
      continue;
    }
    // Priority extra query takes ownership so a trailing base query matching an extra query is never evicted and lost.
    if (seenBase.has(cleaned) || seenExtra.has(cleaned)) {
      droppedQueries.push({ query: cleaned, origin: "base", reason: "duplicate" });
      continue;
    }
    seenBase.add(cleaned);
    validBase.push(cleaned);
  }

  const extraNeededForReserve = Math.min(validExtra.length, reservedExtraSlots);
  const maxBaseAllowed = validExtra.length > 0
    ? Math.min(validBase.length, Math.max(0, maxTotal - extraNeededForReserve))
    : Math.min(validBase.length, maxTotal);

  const keptBase = validBase.slice(0, maxBaseAllowed);
  for (let i = maxBaseAllowed; i < validBase.length; i += 1) {
    droppedQueries.push({
      query: validBase[i],
      origin: "base",
      reason: i < maxTotal && extraNeededForReserve > 0 ? "evicted_by_reserved_extra_slot" : "exceeded_query_limit",
    });
  }

  const remainingSlots = Math.max(0, maxTotal - keptBase.length);
  const keptExtra = validExtra.slice(0, remainingSlots);
  for (let i = remainingSlots; i < validExtra.length; i += 1) {
    droppedQueries.push({
      query: validExtra[i],
      origin: "extra",
      reason: "exceeded_query_limit",
    });
  }

  return {
    selectedQueries: [...keptBase, ...keptExtra],
    droppedQueries,
    reservedExtraSlotsUsed: Math.min(keptExtra.length, extraNeededForReserve),
  };
}

/**
 * Fetches budget-bounded distant prose excerpts strictly BEFORE `chapterOrder`
 * using F4's `lookupScopedProseEvidence` under `perspective: "reader"` so future
 * chapters and behind-the-scenes metadata can never leak into the writer prompt.
 * Returns full query-drop & recall-vs-delivery trace so retrieval hits are never conflated
 * with excerpts actually seen by the model.
 */
export async function resolveDistantProseEvidenceWithTraceForWriter(input: {
  novelId: string;
  chapterId: string;
  chapterOrder: number;
  hasPreviousChapterContent: boolean;
  chapterWriteContext: Pick<
    ChapterWriteContext,
    | "chapterMission"
    | "payoffDirectives"
    | "ledgerPendingItems"
    | "ledgerUrgentItems"
    | "ledgerOverdueItems"
    | "characterResourceContext"
    | "openConflictSummaries"
  >;
  openConflictTitles?: ReadonlyArray<string | null | undefined>;
  extraDistantSceneQueries?: ReadonlyArray<string>;
  maxTokenBudget?: number;
  reservedExtraSlots?: number;
}): Promise<DistantProseEvidenceResolutionTrace> {
  if (input.chapterOrder <= 1) {
    return {
      baseQueries: [],
      extraQueries: [...(input.extraDistantSceneQueries ?? [])],
      selectedQueries: [],
      droppedQueries: [],
      recalledExcerptsCount: 0,
      deliveredExcerptCount: 0,
      deliveredLines: [],
      omittedExcerpts: [],
      truncatedExcerptsCount: 0,
      scopeCutoffOrder: input.chapterOrder,
    };
  }
  const baseQueries = extractDistantSceneQueries({
    payoffDirectives: input.chapterWriteContext.payoffDirectives,
    payoffLedgerItems: [
      ...input.chapterWriteContext.ledgerUrgentItems,
      ...input.chapterWriteContext.ledgerOverdueItems,
      ...input.chapterWriteContext.ledgerPendingItems,
    ],
    characterResourceNames: [
      ...(input.chapterWriteContext.characterResourceContext?.availableItems ?? []).map((item) => item.name),
      ...(input.chapterWriteContext.characterResourceContext?.setupNeededItems ?? []).map((item) => item.name),
    ],
    openConflictTitles: [
      ...(input.openConflictTitles ?? []),
      ...input.chapterWriteContext.openConflictSummaries,
    ],
    chapterMission: input.chapterWriteContext.chapterMission,
  });
  const merged = mergeDistantSceneQueriesWithBudget({
    baseQueries,
    extraQueries: input.extraDistantSceneQueries,
    maxTotal: MAX_DISTANT_SCENE_QUERIES,
    reservedExtraSlots: input.reservedExtraSlots,
  });
  const distantSceneQueries = merged.selectedQueries;
  if (distantSceneQueries.length === 0) {
    return {
      baseQueries,
      extraQueries: [...(input.extraDistantSceneQueries ?? [])],
      selectedQueries: [],
      droppedQueries: merged.droppedQueries,
      recalledExcerptsCount: 0,
      deliveredExcerptCount: 0,
      deliveredLines: [],
      omittedExcerpts: [],
      truncatedExcerptsCount: 0,
      scopeCutoffOrder: input.chapterOrder,
    };
  }

  try {
    const result = await lookupScopedProseEvidence({
      scope: {
        novelId: input.novelId,
        chapterId: input.chapterId,
        asOfChapter: input.chapterOrder,
        boundary: "before",
        perspective: "reader",
        purpose: "chapter_writer_distant_evidence",
      },
      recentFullChapterCount: 0,
      distantSceneQueries,
      maxTokenBudget: input.maxTokenBudget ?? DISTANT_PROSE_TOKEN_BUDGET,
      includeHardWorldRules: false,
    });
    const distantExcerpts = result.excerpts.filter((ex) => ex.mode === "distant_excerpt");
    const omittedExcerpts: DistantProseEvidenceResolutionTrace["omittedExcerpts"] = [];
    const eligible: typeof distantExcerpts = [];

    for (const ex of distantExcerpts) {
      if (input.hasPreviousChapterContent && ex.chapterOrder >= input.chapterOrder - 1) {
        omittedExcerpts.push({
          chapterOrder: ex.chapterOrder,
          chapterTitle: ex.chapterTitle,
          matchedQuery: ex.matchedQuery ?? null,
          reason: "already_in_previous_chapter_full_text",
        });
        continue;
      }
      if (eligible.length >= MAX_DISTANT_PROSE_EXCERPTS) {
        omittedExcerpts.push({
          chapterOrder: ex.chapterOrder,
          chapterTitle: ex.chapterTitle,
          matchedQuery: ex.matchedQuery ?? null,
          reason: "exceeded_max_excerpts_cap",
        });
        continue;
      }
      eligible.push(ex);
    }

    const deliveredLines = eligible.map((ex) => {
      const snippet = ex.text.replace(/\s+/g, " ").trim();
      const queryLabel = ex.matchedQuery ? `｜线索“${ex.matchedQuery}”` : "";
      return `第 ${ex.chapterOrder} 章《${ex.chapterTitle}》${queryLabel} [${ex.startOffset}..${ex.endOffset}] (hash:${ex.sourceContentHash})：${snippet}`;
    });
    return {
      baseQueries,
      extraQueries: [...(input.extraDistantSceneQueries ?? [])],
      selectedQueries: distantSceneQueries,
      droppedQueries: merged.droppedQueries,
      recalledExcerptsCount: distantExcerpts.length,
      deliveredExcerptCount: deliveredLines.length,
      deliveredLines,
      omittedExcerpts,
      truncatedExcerptsCount: eligible.filter((ex) => ex.truncated).length,
      scopeCutoffOrder: input.chapterOrder,
    };
  } catch (error) {
    console.warn("[context-assembler] distant prose evidence lookup failed, continuing without distant_prose_evidence", {
      novelId: input.novelId,
      chapterOrder: input.chapterOrder,
      error: error instanceof Error ? error.message : String(error),
    });
    return {
      baseQueries,
      extraQueries: [...(input.extraDistantSceneQueries ?? [])],
      selectedQueries: distantSceneQueries,
      droppedQueries: merged.droppedQueries,
      recalledExcerptsCount: 0,
      deliveredExcerptCount: 0,
      deliveredLines: [],
      omittedExcerpts: [],
      truncatedExcerptsCount: 0,
      scopeCutoffOrder: input.chapterOrder,
    };
  }
}

export async function resolveDistantProseEvidenceForWriter(input: {
  novelId: string;
  chapterId: string;
  chapterOrder: number;
  hasPreviousChapterContent: boolean;
  chapterWriteContext: Pick<
    ChapterWriteContext,
    | "chapterMission"
    | "payoffDirectives"
    | "ledgerPendingItems"
    | "ledgerUrgentItems"
    | "ledgerOverdueItems"
    | "characterResourceContext"
    | "openConflictSummaries"
  >;
  openConflictTitles?: ReadonlyArray<string | null | undefined>;
  extraDistantSceneQueries?: ReadonlyArray<string>;
}): Promise<string[]> {
  const trace = await resolveDistantProseEvidenceWithTraceForWriter(input);
  return trace.deliveredLines;
}

export interface EpistemicMindRowInput {
  characterId: string;
  privateIntent: string | null;
  beliefsJson: string;
  misbeliefsJson: string;
  updatedAt?: Date | string | null;
  sourceChapter?: { order: number } | null;
}

export interface EpistemicInformationStateRowInput {
  holderType: string;
  holderRefId: string | null;
  fact: string;
  status: string;
  summary: string | null;
  sourceChapterOrder: number;
}

export interface EpistemicCharacterStateRowInput {
  characterId: string;
  knownFactsJson: string | null;
  misbeliefsJson: string | null;
  sourceChapterOrder: number;
}

export interface CharacterRenameAdjustmentRowInput {
  characterId: string;
  revision: number;
  effectiveFromChapterOrder: number;
  beforeJson: string;
  afterJson: string;
}

function parseNameField(raw: string): string | null | undefined {
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== "object" || !("name" in parsed)) {
      return undefined;
    }
    if (parsed.name === null) return null;
    if (typeof parsed.name === "string") {
      const trimmed = parsed.name.trim();
      return trimmed.length > 0 ? trimmed : null;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

function mapInformationStateStatus(status: string): EpistemicAwarenessStatus {
  const normalized = status.trim().toLowerCase();
  if (normalized === "misbelief" || normalized === "believes_false" || normalized === "false_belief") {
    return "believes_false";
  }
  if (normalized === "suspects" || normalized === "suspected" || normalized === "doubt") {
    return "suspects";
  }
  if (normalized === "unaware" || normalized === "unknown") {
    return "unaware";
  }
  return "knows_truth";
}

function formatInformationStateSummary(fact: string, summary: string | null | undefined): string {
  const factKey = fact.trim();
  const detail = (summary ?? "").trim();
  if (!detail) return factKey;
  if (detail.includes(factKey)) return detail;
  return `${factKey}：${detail}`;
}

function normalizeBeliefDedupKey(text: string): string {
  return text
    .trim()
    .replace(/\s+/g, " ")
    .replace(/[：:]\s*/g, "：")
    .replace(/[。！？.!?；;]+$/g, "");
}

/**
 * Derives continuous historical character alias intervals from real production
 * `CharacterForwardAdjustment` rows written by in-story character renaming and revert.
 *
 * Returns entries ONLY for characters with an effective multi-segment rename history
 * (or a single segment differing from canonicalName), so novels without renames emit zero noise.
 */
export function buildCharacterAliasHistoriesFromForwardAdjustments(
  characters: ReadonlyArray<{ id: string; name: string }>,
  adjustments: ReadonlyArray<CharacterRenameAdjustmentRowInput>,
): CharacterAliasHistory[] {
  const charById = new Map(characters.map((ch) => [ch.id, ch]));
  const nameChangesByChar = new Map<
    string,
    Array<{ revision: number; effectiveFromChapterOrder: number; beforeName?: string | null; afterName: string }>
  >();

  for (const adj of adjustments) {
    if (!charById.has(adj.characterId)) continue;
    const afterName = parseNameField(adj.afterJson);
    if (typeof afterName !== "string" || !afterName) continue;
    const beforeName = parseNameField(adj.beforeJson);
    const list = nameChangesByChar.get(adj.characterId) ?? [];
    list.push({
      revision: adj.revision,
      effectiveFromChapterOrder: adj.effectiveFromChapterOrder,
      beforeName,
      afterName,
    });
    nameChangesByChar.set(adj.characterId, list);
  }

  const histories: CharacterAliasHistory[] = [];
  for (const [characterId, rawChanges] of nameChangesByChar) {
    const ch = charById.get(characterId)!;
    const minRevChange = rawChanges.reduce((first, item) => (item.revision < first.revision ? item : first));
    const baselineName = typeof minRevChange.beforeName === "string" && minRevChange.beforeName
      ? minRevChange.beforeName
      : ch.name;

    // Keep highest revision per effectiveFromChapterOrder (handles in-story rename revert cleanly).
    const latestByOrder = new Map<number, { revision: number; effectiveFromChapterOrder: number; afterName: string }>();
    for (const item of rawChanges) {
      const prev = latestByOrder.get(item.effectiveFromChapterOrder);
      if (!prev || item.revision > prev.revision) {
        latestByOrder.set(item.effectiveFromChapterOrder, {
          revision: item.revision,
          effectiveFromChapterOrder: item.effectiveFromChapterOrder,
          afterName: item.afterName,
        });
      }
    }

    const ordered = [...latestByOrder.values()].sort(
      (a, b) => a.effectiveFromChapterOrder - b.effectiveFromChapterOrder || a.revision - b.revision,
    );
    if (ordered.length === 0) continue;

    const rawSegments: Array<{ name: string; fromChapter: number; toChapter: number | null }> = [];
    const firstOrder = ordered[0]!.effectiveFromChapterOrder;
    if (firstOrder > 1 && baselineName) {
      rawSegments.push({ name: baselineName, fromChapter: 1, toChapter: firstOrder - 1 });
    }
    for (let i = 0; i < ordered.length; i += 1) {
      const current = ordered[i]!;
      const next = ordered[i + 1];
      rawSegments.push({
        name: current.afterName,
        fromChapter: current.effectiveFromChapterOrder,
        toChapter: next ? next.effectiveFromChapterOrder - 1 : null,
      });
    }

    // Merge consecutive identical names (e.g., reverted rename collapsed back to baseline).
    const merged: Array<{ name: string; fromChapter: number; toChapter: number | null }> = [];
    for (const seg of rawSegments) {
      const prev = merged[merged.length - 1];
      if (prev && prev.name === seg.name) {
        prev.toChapter = seg.toChapter;
      } else {
        merged.push({ ...seg });
      }
    }

    if (merged.length > 1 || (merged.length === 1 && merged[0]!.name !== ch.name)) {
      histories.push({
        characterId,
        canonicalName: ch.name,
        historicalNames: merged,
      });
    }
  }

  return histories;
}

/**
 * Projects D2 character & reader epistemic boundaries strictly BEFORE `chapterOrder`
 * using `resolveEpistemicPerspectiveView` backed by real production story state tables:
 * - `StoryStateSnapshot` -> `InformationState` & `CharacterState`
 * - Historical `CharacterMindSnapshot` (latest snapshot strictly before `chapterOrder`)
 * - In-story `CharacterForwardAdjustment` name transitions (with revert merging)
 * - Optional explicit `EpistemicFactDefinition[]` / `CharacterAliasHistory[]`
 *
 * Guarantees:
 * - Never prints `worldTruthSummary`, `authorMotivation`, future chapter updates,
 *   future fact `subject` names, or other characters' private belief summaries / secrets.
 * - Resolves character display names at `chapterOrder` (aligning with in-story rename
 *   `effectiveFromChapterOrder` and `character-name-identity.md`), while keeping epistemic
 *   facts strictly before `chapterOrder` (`chapterOrder - 1`).
 * - Deduplicates identical beliefs across `InformationState`, `CharacterState`, and
 *   `CharacterMindSnapshot` using normalized raw text and formatted summaries.
 * - Returns `[]` when a novel has no epistemic facts, mind states, or alias history,
 *   keeping unbound-outline / legacy auto-writing behavior completely unchanged.
 */
export function resolveCharacterEpistemicBoundariesForWriter(input: {
  novelId: string;
  chapterOrder: number;
  participantCharacterIds: ReadonlyArray<string>;
  characters: ReadonlyArray<{ id: string; name: string; aliases?: ReadonlyArray<string> }>;
  characterMindRows: ReadonlyArray<EpistemicMindRowInput>;
  informationStateRows?: ReadonlyArray<EpistemicInformationStateRowInput>;
  characterStateRows?: ReadonlyArray<EpistemicCharacterStateRowInput>;
  characterForwardAdjustments?: ReadonlyArray<CharacterRenameAdjustmentRowInput>;
  publicKnowledge?: ReadonlyArray<string>;
  hiddenKnowledge?: ReadonlyArray<string>;
  protectedSecrets?: ReadonlyArray<string>;
  explicitFacts?: ReadonlyArray<EpistemicFactDefinition>;
  explicitAliasHistories?: ReadonlyArray<CharacterAliasHistory>;
}): string[] {
  const effectiveMaxOrder = Math.max(0, input.chapterOrder - 1);
  // Filter explicit facts strictly by cutoff so future fact subjects can never leak.
  const eligibleExplicitFacts = (input.explicitFacts ?? []).filter(
    (fact) => fact.establishedAtChapter <= effectiveMaxOrder,
  );
  const explicitFactMetaById = new Map(eligibleExplicitFacts.map((fact) => [fact.factId, fact]));

  const facts: EpistemicFactDefinition[] = [...eligibleExplicitFacts];
  const hiddenFactIds = new Set<string>();
  const characterNameById = new Map(input.characters.map((ch) => [ch.id, ch.name]));
  const coveredReaderFacts = new Set<string>();
  const coveredCharacterFacts = new Set<string>();
  const seenBeliefByChar = new Map<string, Set<string>>();
  const markCharBelief = (characterId: string, text: string): boolean => {
    const key = normalizeBeliefDedupKey(text);
    if (!key) return false;
    const set = seenBeliefByChar.get(characterId) ?? new Set<string>();
    if (set.has(key)) return false;
    set.add(key);
    seenBeliefByChar.set(characterId, set);
    return true;
  };
  for (const fact of eligibleExplicitFacts) {
    for (const u of fact.updates) {
      if (u.perspective === "character" && u.characterId && u.effectiveChapter <= effectiveMaxOrder) {
        markCharBelief(u.characterId, u.beliefSummary);
      }
    }
  }

  // 1. Real production `StoryStateSnapshot` -> `InformationState` (strictly before chapterOrder).
  const infoFactMap = new Map<string, { fact: EpistemicFactDefinition; updates: EpistemicKnowledgeUpdate[] }>();
  const sortedInfoRows = (input.informationStateRows ?? [])
    .filter((row) => row.sourceChapterOrder <= effectiveMaxOrder && row.fact.trim().length > 0)
    .slice()
    .sort((a, b) => a.sourceChapterOrder - b.sourceChapterOrder);
  for (const row of sortedInfoRows) {
    const factKey = row.fact.trim();
    const isReader = row.holderType === "reader";
    const isCharacter = row.holderType === "character" && Boolean(row.holderRefId);
    if (!isReader && !isCharacter) continue;

    const factId = `info-state:${factKey}`;
    hiddenFactIds.add(factId);
    let bucket = infoFactMap.get(factId);
    if (!bucket) {
      bucket = {
        fact: {
          factId,
          subject: "信息状态",
          worldTruthSummary: "",
          establishedAtChapter: row.sourceChapterOrder,
          updates: [],
        },
        updates: [],
      };
      infoFactMap.set(factId, bucket);
      facts.push(bucket.fact);
    } else if (row.sourceChapterOrder < bucket.fact.establishedAtChapter) {
      bucket.fact.establishedAtChapter = row.sourceChapterOrder;
    }

    const rawSummary = (row.summary ?? "").trim();
    const beliefSummary = formatInformationStateSummary(factKey, row.summary);
    const update: EpistemicKnowledgeUpdate = {
      perspective: isReader ? "reader" : "character",
      ...(isCharacter && row.holderRefId ? { characterId: row.holderRefId } : {}),
      effectiveChapter: row.sourceChapterOrder,
      status: mapInformationStateStatus(row.status),
      beliefSummary,
      evidenceOrigin: "prose",
      sourceChapterOrder: row.sourceChapterOrder,
    };
    bucket.fact.updates.push(update);
    bucket.updates.push(update);

    if (isReader) {
      coveredReaderFacts.add(normalizeBeliefDedupKey(factKey));
      coveredReaderFacts.add(normalizeBeliefDedupKey(beliefSummary));
      if (rawSummary) {
        coveredReaderFacts.add(normalizeBeliefDedupKey(rawSummary));
      }
    } else if (row.holderRefId) {
      coveredCharacterFacts.add(normalizeBeliefDedupKey(factKey));
      coveredCharacterFacts.add(normalizeBeliefDedupKey(beliefSummary));
      if (rawSummary) {
        coveredCharacterFacts.add(normalizeBeliefDedupKey(rawSummary));
      }
      markCharBelief(row.holderRefId, factKey);
      if (rawSummary) {
        markCharBelief(row.holderRefId, rawSummary);
      }
      markCharBelief(row.holderRefId, beliefSummary);
    }
  }

  // 2. Real production `StoryStateSnapshot` -> `CharacterState` (latest pre-chapter snapshot per character).
  const latestCharStateByChar = new Map<string, EpistemicCharacterStateRowInput>();
  for (const row of input.characterStateRows ?? []) {
    if (row.sourceChapterOrder > effectiveMaxOrder) continue;
    const prev = latestCharStateByChar.get(row.characterId);
    if (!prev || row.sourceChapterOrder > prev.sourceChapterOrder) {
      latestCharStateByChar.set(row.characterId, row);
    }
  }
  for (const [characterId, row] of latestCharStateByChar) {
    const ownerLabel = characterNameById.get(characterId) ?? "角色";
    const knownFacts = parseStringArray(row.knownFactsJson, 3);
    const misbeliefs = parseStringArray(row.misbeliefsJson, 3);
    knownFacts.forEach((factText, idx) => {
      if (!markCharBelief(characterId, factText)) return;
      const factId = `char-state-known:${characterId}:${idx}`;
      hiddenFactIds.add(factId);
      facts.push({
        factId,
        subject: `${ownerLabel}已知事实`,
        worldTruthSummary: "",
        establishedAtChapter: row.sourceChapterOrder,
        updates: [{
          perspective: "character",
          characterId,
          effectiveChapter: row.sourceChapterOrder,
          status: "knows_truth",
          beliefSummary: factText,
          evidenceOrigin: "prose",
          sourceChapterOrder: row.sourceChapterOrder,
        }],
      });
    });
    misbeliefs.forEach((misbelief, idx) => {
      if (!markCharBelief(characterId, misbelief)) return;
      const factId = `char-state-misbelief:${characterId}:${idx}`;
      hiddenFactIds.add(factId);
      facts.push({
        factId,
        subject: `${ownerLabel}误解项`,
        worldTruthSummary: "",
        establishedAtChapter: row.sourceChapterOrder,
        updates: [{
          perspective: "character",
          characterId,
          effectiveChapter: row.sourceChapterOrder,
          status: "believes_false",
          beliefSummary: misbelief,
          evidenceOrigin: "prose",
          sourceChapterOrder: row.sourceChapterOrder,
        }],
      });
    });
  }

  // 3. Real production `CharacterMindSnapshot` (latest pre-chapter snapshot per character).
  // Strictly skip snapshots without a concrete source chapter order so null-source
  // whole-book refreshes/bootstraps can never leak future knowledge into earlier chapters.
  const latestMindByChar = new Map<string, EpistemicMindRowInput>();
  for (const row of input.characterMindRows) {
    const sourceOrder = row.sourceChapter?.order ?? null;
    if (sourceOrder === null || sourceOrder > effectiveMaxOrder) {
      continue;
    }
    const prev = latestMindByChar.get(row.characterId);
    if (!prev) {
      latestMindByChar.set(row.characterId, row);
      continue;
    }
    const prevOrder = prev.sourceChapter?.order ?? 0;
    const currOrder = sourceOrder;
    if (currOrder > prevOrder) {
      latestMindByChar.set(row.characterId, row);
    } else if (currOrder === prevOrder) {
      const prevTime = prev.updatedAt ? new Date(prev.updatedAt).getTime() : 0;
      const currTime = row.updatedAt ? new Date(row.updatedAt).getTime() : 0;
      if (currTime > prevTime) {
        latestMindByChar.set(row.characterId, row);
      }
    }
  }
  for (const [characterId, row] of latestMindByChar) {
    const sourceOrder = row.sourceChapter?.order;
    if (sourceOrder == null) continue;
    const effectiveChapter = sourceOrder;
    const ownerLabel = characterNameById.get(characterId) ?? "角色";
    const beliefs = parseStringArray(row.beliefsJson, 3);
    const misbeliefs = parseStringArray(row.misbeliefsJson, 3);
    beliefs.forEach((belief, idx) => {
      if (!markCharBelief(characterId, belief)) return;
      facts.push({
        factId: `mind-belief:${characterId}:${idx}`,
        subject: `${ownerLabel}认知项`,
        worldTruthSummary: "",
        establishedAtChapter: effectiveChapter,
        updates: [{
          perspective: "character",
          characterId,
          effectiveChapter,
          status: "knows_truth",
          beliefSummary: belief,
          evidenceOrigin: "prose",
          sourceChapterOrder: sourceOrder ?? undefined,
        }],
      });
    });
    misbeliefs.forEach((misbelief, idx) => {
      if (!markCharBelief(characterId, misbelief)) return;
      facts.push({
        factId: `mind-misbelief:${characterId}:${idx}`,
        subject: `${ownerLabel}误解项`,
        worldTruthSummary: "",
        establishedAtChapter: effectiveChapter,
        updates: [{
          perspective: "character",
          characterId,
          effectiveChapter,
          status: "believes_false",
          beliefSummary: misbelief,
          evidenceOrigin: "prose",
          sourceChapterOrder: sourceOrder ?? undefined,
        }],
      });
    });
    const privateIntent = (row.privateIntent ?? "").trim();
    if (privateIntent) {
      const factId = `mind-private:${characterId}`;
      hiddenFactIds.add(factId);
      facts.push({
        factId,
        subject: "角色私下意图",
        worldTruthSummary: "",
        establishedAtChapter: effectiveChapter,
        updates: [{
          perspective: "character",
          characterId,
          effectiveChapter,
          status: "knows_truth",
          beliefSummary: `仅本人知晓的私下意图：${privateIntent}`,
          evidenceOrigin: "inferred",
          sourceChapterOrder: sourceOrder ?? undefined,
        }],
      });
    }
  }

  for (const [idx, fact] of (input.publicKnowledge ?? []).slice(0, 6).entries()) {
    const trimmed = fact.trim();
    if (!trimmed || coveredReaderFacts.has(normalizeBeliefDedupKey(trimmed))) continue;
    facts.push({
      factId: `public-knowledge:${idx}`,
      subject: "已公开线索",
      worldTruthSummary: trimmed,
      establishedAtChapter: 1,
      updates: [{
        perspective: "reader",
        effectiveChapter: 1,
        status: "knows_truth",
        beliefSummary: trimmed,
        evidenceOrigin: "confirmed_archive",
        sourceChapterOrder: 1,
      }],
    });
  }

  const secretItems = Array.from(new Set([
    ...(input.hiddenKnowledge ?? []).filter((item) => !coveredCharacterFacts.has(normalizeBeliefDedupKey(item))),
    ...(input.protectedSecrets ?? []),
  ].map((item) => item.trim()).filter(Boolean))).slice(0, 8);
  secretItems.forEach((_secret, idx) => {
    const factId = `protected-secret:${idx}`;
    hiddenFactIds.add(factId);
    facts.push({
      factId,
      subject: "未揭露秘密",
      worldTruthSummary: "",
      establishedAtChapter: 1,
      updates: [],
    });
  });

  // 4. Historical alias continuity from explicit histories + real `CharacterForwardAdjustment` rows.
  const explicitAliasHistories: CharacterAliasHistory[] = [...(input.explicitAliasHistories ?? [])];
  const explicitAliasByCharId = new Set(explicitAliasHistories.map((h) => h.characterId));
  const derivedAliasHistories = buildCharacterAliasHistoriesFromForwardAdjustments(
    input.characters,
    input.characterForwardAdjustments ?? [],
  );
  for (const history of derivedAliasHistories) {
    if (explicitAliasByCharId.has(history.characterId)) continue;
    explicitAliasHistories.push(history);
    explicitAliasByCharId.add(history.characterId);
  }

  if (facts.length === 0 && explicitAliasHistories.length === 0) {
    return [];
  }

  const aliasHistories: CharacterAliasHistory[] = [...explicitAliasHistories];
  for (const ch of input.characters) {
    if (explicitAliasByCharId.has(ch.id)) continue;
    aliasHistories.push({
      characterId: ch.id,
      canonicalName: ch.name,
      historicalNames: [{ name: ch.name, fromChapter: 1, toChapter: null }],
    });
  }

  const factSubjectById = new Map(facts.map((fact) => [fact.factId, fact.subject]));
  const lines: string[] = [];
  const seen = new Set<string>();
  const addLine = (line: string) => {
    if (!line || seen.has(line) || lines.length >= MAX_EPISTEMIC_BOUNDARY_LINES) return;
    seen.add(line);
    lines.push(line);
  };

  const currentChapterOrder = Math.max(1, input.chapterOrder);
  const aliasHistoryByCharId = new Map(aliasHistories.map((history) => [history.characterId, history]));

  const targetParticipantIds = input.participantCharacterIds.length > 0
    ? input.participantCharacterIds.slice(0, MAX_EPISTEMIC_PARTICIPANTS)
    : [];

  for (const characterId of targetParticipantIds) {
    const view = resolveEpistemicPerspectiveView({
      novelId: input.novelId,
      asOfChapter: input.chapterOrder,
      boundary: "before",
      perspective: "character",
      characterId,
      facts,
      aliasHistories,
    });
    const aliasHistory = aliasHistoryByCharId.get(characterId);
    const displayName = aliasHistory
      ? resolveCharacterNameAsOfChapter(aliasHistory, currentChapterOrder)
      : (view.characterDisplayName ?? characterNameById.get(characterId) ?? characterId);
    const hasExplicitAlias = explicitAliasByCharId.has(characterId);
    const visibleSummaryParts = view.visibleFacts.slice(0, 4).map((item) => (
      `[${EPISTEMIC_STATUS_LABELS[item.status] ?? item.status}] ${item.visibleSummary}`
    ));
    const blockedCount = view.blockedSecretFactIds.length;
    // P2-1 guard: only surface explicit fact subjects when BOTH established <= cutoff
    // AND at least one update exists <= cutoff (never leak future-only fact subjects).
    const blockedExplicitSubjects = view.blockedSecretFactIds
      .filter((id) => {
        if (
          hiddenFactIds.has(id)
          || id.startsWith("mind-")
          || id.startsWith("public-")
          || id.startsWith("info-state:")
          || id.startsWith("char-state-")
          || id.startsWith("protected-secret:")
        ) {
          return false;
        }
        const meta = explicitFactMetaById.get(id);
        if (!meta) return false;
        if (meta.establishedAtChapter > effectiveMaxOrder) return false;
        return meta.updates.some((u) => u.effectiveChapter <= effectiveMaxOrder);
      })
      .map((id) => factSubjectById.get(id))
      .filter((s): s is string => Boolean(s));

    if (visibleSummaryParts.length === 0 && blockedCount === 0 && !hasExplicitAlias) {
      continue;
    }
    const segments: string[] = [];
    if (hasExplicitAlias) {
      segments.push(`第 ${currentChapterOrder} 章称呼=${displayName}`);
    }
    if (visibleSummaryParts.length > 0) {
      segments.push(`当前认知：${visibleSummaryParts.join("；")}`);
    }
    if (blockedExplicitSubjects.length > 0) {
      segments.push(`未获知事项（禁提前写出）：${blockedExplicitSubjects.join("、")}`);
    } else if (blockedCount > 0) {
      segments.push(`尚有 ${blockedCount} 项未获知/保密信息（严禁跨视角泄露）`);
    }
    addLine(`${displayName}：${segments.join(" | ")}`);
  }

  const readerView = resolveEpistemicPerspectiveView({
    novelId: input.novelId,
    asOfChapter: input.chapterOrder,
    boundary: "before",
    perspective: "reader",
    facts,
    aliasHistories,
  });
  if (readerView.visibleFacts.length > 0) {
    const readerSummary = readerView.visibleFacts
      .slice(0, 4)
      .map((item) => `[${EPISTEMIC_STATUS_LABELS[item.status] ?? item.status}] ${item.visibleSummary}`)
      .join("；");
    const blockedSuffix = readerView.blockedSecretFactIds.length > 0
      ? `（另有 ${readerView.blockedSecretFactIds.length} 项未揭露真相严禁提前点破）`
      : "";
    addLine(`读者截止第 ${effectiveMaxOrder} 章已知边界：${readerSummary}${blockedSuffix}`);
  }

  return lines;
}
