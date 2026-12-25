import type {
  CharacterAliasHistory,
  EpistemicAwarenessStatus,
  EpistemicFactDefinition,
} from "@ai-novel/shared/types/novel/bookUnderstanding";
import type { ChapterWriteContext } from "@ai-novel/shared/types/chapterRuntime";
import { lookupScopedProseEvidence } from "../../context/proseEvidenceLookup";
import { resolveEpistemicPerspectiveView } from "../../understanding";

export const EPISTEMIC_FACT_DECISION_CATEGORY = "epistemic_fact_matrix";
export const CHARACTER_ALIAS_HISTORY_DECISION_CATEGORY = "character_alias_history";

const MAX_DISTANT_SCENE_QUERIES = 10;
const MAX_DISTANT_PROSE_EXCERPTS = 4;
const DISTANT_PROSE_TOKEN_BUDGET = 1200;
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

/**
 * Fetches budget-bounded distant prose excerpts strictly BEFORE `chapterOrder`
 * using F4's `lookupScopedProseEvidence` under `perspective: "reader"` so future
 * chapters and behind-the-scenes metadata can never leak into the writer prompt.
 */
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
}): Promise<string[]> {
  if (input.chapterOrder <= 1) {
    return [];
  }
  const distantSceneQueries = extractDistantSceneQueries({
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
  if (distantSceneQueries.length === 0) {
    return [];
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
      maxTokenBudget: DISTANT_PROSE_TOKEN_BUDGET,
      includeHardWorldRules: false,
    });
    const lines = result.excerpts
      .filter((ex) => (
        ex.mode === "distant_excerpt"
        && (!input.hasPreviousChapterContent || ex.chapterOrder < input.chapterOrder - 1)
      ))
      .slice(0, MAX_DISTANT_PROSE_EXCERPTS)
      .map((ex) => {
        const snippet = ex.text.replace(/\s+/g, " ").trim();
        const queryLabel = ex.matchedQuery ? `｜线索“${ex.matchedQuery}”` : "";
        return `第 ${ex.chapterOrder} 章《${ex.chapterTitle}》${queryLabel} [${ex.startOffset}..${ex.endOffset}] (hash:${ex.sourceContentHash})：${snippet}`;
      });
    return lines;
  } catch (error) {
    console.warn("[context-assembler] distant prose evidence lookup failed, continuing without distant_prose_evidence", {
      novelId: input.novelId,
      chapterOrder: input.chapterOrder,
      error: error instanceof Error ? error.message : String(error),
    });
    return [];
  }
}

export interface EpistemicMindRowInput {
  characterId: string;
  privateIntent: string | null;
  beliefsJson: string;
  misbeliefsJson: string;
  sourceChapter?: { order: number } | null;
}

export interface EpistemicDecisionRowInput {
  id: string;
  category?: string | null;
  content: string;
}

function parseExplicitEpistemicFact(raw: string): EpistemicFactDefinition | null {
  try {
    const parsed = JSON.parse(raw) as Partial<EpistemicFactDefinition>;
    if (
      !parsed
      || typeof parsed.factId !== "string"
      || !parsed.factId.trim()
      || typeof parsed.subject !== "string"
      || !parsed.subject.trim()
      || typeof parsed.worldTruthSummary !== "string"
      || typeof parsed.establishedAtChapter !== "number"
      || !Array.isArray(parsed.updates)
    ) {
      return null;
    }
    return {
      factId: parsed.factId.trim(),
      subject: parsed.subject.trim(),
      worldTruthSummary: parsed.worldTruthSummary,
      ...(typeof parsed.authorMotivation === "string" ? { authorMotivation: parsed.authorMotivation } : {}),
      establishedAtChapter: parsed.establishedAtChapter,
      updates: parsed.updates,
    };
  } catch {
    return null;
  }
}

function parseExplicitAliasHistory(raw: string): CharacterAliasHistory | null {
  try {
    const parsed = JSON.parse(raw) as Partial<CharacterAliasHistory>;
    if (
      !parsed
      || typeof parsed.characterId !== "string"
      || !parsed.characterId.trim()
      || typeof parsed.canonicalName !== "string"
      || !parsed.canonicalName.trim()
      || !Array.isArray(parsed.historicalNames)
    ) {
      return null;
    }
    return {
      characterId: parsed.characterId.trim(),
      canonicalName: parsed.canonicalName.trim(),
      historicalNames: parsed.historicalNames.filter(
        (entry) => entry && typeof entry.name === "string" && typeof entry.fromChapter === "number",
      ),
    };
  } catch {
    return null;
  }
}

/**
 * Projects D2 character & reader epistemic boundaries strictly BEFORE `chapterOrder`
 * using `resolveEpistemicPerspectiveView`.
 *
 * Guarantees:
 * - Never prints `worldTruthSummary`, `authorMotivation`, future chapter updates,
 *   or other characters' private belief summaries / secrets.
 * - Resolves historical character names valid at `chapterOrder - 1`.
 * - Returns `[]` when a novel has no epistemic facts, mind states, or alias history,
 *   keeping unbound-outline / legacy auto-writing behavior completely unchanged.
 */
export function resolveCharacterEpistemicBoundariesForWriter(input: {
  novelId: string;
  chapterOrder: number;
  participantCharacterIds: ReadonlyArray<string>;
  characters: ReadonlyArray<{ id: string; name: string; aliases?: ReadonlyArray<string> }>;
  characterMindRows: ReadonlyArray<EpistemicMindRowInput>;
  publicKnowledge?: ReadonlyArray<string>;
  hiddenKnowledge?: ReadonlyArray<string>;
  protectedSecrets?: ReadonlyArray<string>;
  epistemicDecisionRows?: ReadonlyArray<EpistemicDecisionRowInput>;
}): string[] {
  const effectiveMaxOrder = Math.max(0, input.chapterOrder - 1);
  const explicitFacts: EpistemicFactDefinition[] = [];
  const explicitAliasHistories: CharacterAliasHistory[] = [];

  for (const row of input.epistemicDecisionRows ?? []) {
    if (row.category === EPISTEMIC_FACT_DECISION_CATEGORY) {
      const parsed = parseExplicitEpistemicFact(row.content);
      if (parsed) explicitFacts.push(parsed);
    } else if (row.category === CHARACTER_ALIAS_HISTORY_DECISION_CATEGORY) {
      const parsed = parseExplicitAliasHistory(row.content);
      if (parsed) explicitAliasHistories.push(parsed);
    }
  }

  const facts: EpistemicFactDefinition[] = [...explicitFacts];
  const hiddenFactIds = new Set<string>();
  const characterNameById = new Map(input.characters.map((ch) => [ch.id, ch.name]));

  // Derive strictly pre-chapter mind beliefs/misbeliefs/private intents.
  for (const row of input.characterMindRows) {
    const sourceOrder = row.sourceChapter?.order ?? null;
    if (sourceOrder !== null && sourceOrder >= input.chapterOrder) {
      continue;
    }
    const effectiveChapter = sourceOrder ?? 1;
    const ownerLabel = characterNameById.get(row.characterId) ?? "角色";
    const beliefs = parseStringArray(row.beliefsJson, 3);
    const misbeliefs = parseStringArray(row.misbeliefsJson, 3);
    beliefs.forEach((belief, idx) => {
      facts.push({
        factId: `mind-belief:${row.characterId}:${idx}`,
        subject: `${ownerLabel}认知项`,
        worldTruthSummary: "",
        establishedAtChapter: effectiveChapter,
        updates: [{
          perspective: "character",
          characterId: row.characterId,
          effectiveChapter,
          status: "knows_truth",
          beliefSummary: belief,
          evidenceOrigin: "prose",
          sourceChapterOrder: sourceOrder ?? undefined,
        }],
      });
    });
    misbeliefs.forEach((misbelief, idx) => {
      facts.push({
        factId: `mind-misbelief:${row.characterId}:${idx}`,
        subject: `${ownerLabel}误解项`,
        worldTruthSummary: "",
        establishedAtChapter: effectiveChapter,
        updates: [{
          perspective: "character",
          characterId: row.characterId,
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
      const factId = `mind-private:${row.characterId}`;
      hiddenFactIds.add(factId);
      facts.push({
        factId,
        subject: "角色私下意图",
        worldTruthSummary: "",
        establishedAtChapter: effectiveChapter,
        updates: [{
          perspective: "character",
          characterId: row.characterId,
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
    if (!trimmed) continue;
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
    ...(input.hiddenKnowledge ?? []),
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

  if (facts.length === 0 && explicitAliasHistories.length === 0) {
    return [];
  }

  const explicitAliasByCharId = new Set(explicitAliasHistories.map((h) => h.characterId));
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
    const displayName = view.characterDisplayName ?? characterNameById.get(characterId) ?? characterId;
    const hasExplicitAlias = explicitAliasByCharId.has(characterId);
    const visibleSummaryParts = view.visibleFacts.slice(0, 4).map((item) => (
      `[${EPISTEMIC_STATUS_LABELS[item.status] ?? item.status}] ${item.visibleSummary}`
    ));
    const blockedCount = view.blockedSecretFactIds.length;
    const blockedExplicitSubjects = view.blockedSecretFactIds
      .filter((id) => !hiddenFactIds.has(id) && !id.startsWith("mind-") && !id.startsWith("public-"))
      .map((id) => factSubjectById.get(id))
      .filter((s): s is string => Boolean(s));

    if (visibleSummaryParts.length === 0 && blockedCount === 0 && !hasExplicitAlias) {
      continue;
    }
    const segments: string[] = [];
    if (hasExplicitAlias) {
      segments.push(`截止第 ${effectiveMaxOrder} 章称呼=${displayName}`);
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
