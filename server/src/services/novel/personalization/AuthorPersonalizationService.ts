import { distinctObservations, recordObservations } from "./learning/observations";
import type { PrismaClient } from "@prisma/client";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import type {
  AuthorEditObservation,
  AuthorEditSignalSource,
  AuthorPreferenceCandidate,
  AuthorPreferenceDimension,
  AuthorPreferenceScope,
  ConfirmedAuthorPreferenceRule,
  ResolvedAuthorPreferenceStack,
} from "@ai-novel/shared/types/novel/authorPersonalization";
import { prisma } from "../../../db/prisma";
import { runStructuredPrompt } from "../../../prompting/core/promptRunner";
import { authorPreferenceExtractPrompt } from "../../../prompting/prompts/novel/personalization/authorPreference.prompts";
import {
  buildPersonalRuleDedupeKey,
  doesPersonalRuleMatchGenre,
  getNovelPersonalPreferencePolicy,
  getPersonalAuthorMemoryProfile,
  resolveEffectiveCrossBookInheritance,
} from "./personalAuthorMemoryStore";
import type {
  NovelPersonalPreferencePolicy,
  PersonalAuthorMemoryProfile,
} from "@ai-novel/shared/types/novel/authorPersonalization";
import { assertAuthorPreferenceTarget, normalizeAuthorPreferenceException } from "./authorPreferenceTargets";

export const AUTHOR_PREFERENCE_DECISION_CATEGORY = "author_preference_rule";
const MIN_ACTIVE_SIGNALS_FOR_PROPOSAL = 2;

const ACTIVE_SIGNAL_SOURCES = new Set<AuthorEditSignalSource>([
  "active_edit",
  "active_approval",
  "rejected_suggestion",
  "route_choice",
]);

function isActiveAuthorSignal(source: AuthorEditSignalSource): boolean {
  return ACTIVE_SIGNAL_SOURCES.has(source);
}

export function serializeRule(rule: Omit<ConfirmedAuthorPreferenceRule, "id">): string {
  return JSON.stringify(rule);
}

export function parseRule(id: string, raw: string): ConfirmedAuthorPreferenceRule | null {
  try {
    const parsed = JSON.parse(raw) as Partial<ConfirmedAuthorPreferenceRule>;
    if (!parsed || typeof parsed.ruleStatement !== "string" || typeof parsed.dimension !== "string") {
      return null;
    }
    return {
      id,
      novelId: parsed.novelId ?? "",
      dimension: parsed.dimension as AuthorPreferenceDimension,
      title: parsed.title ?? parsed.ruleStatement.slice(0, 24),
      ruleStatement: parsed.ruleStatement,
      scope: (parsed.scope ?? "book") as AuthorPreferenceScope,
      characterId: parsed.characterId ?? null,
      sceneTag: parsed.sceneTag ?? null,
      chapterOrder: parsed.chapterOrder ?? null,
      exceptions: Array.isArray(parsed.exceptions) ? parsed.exceptions : [],
      examples: Array.isArray(parsed.examples) ? parsed.examples : [],
      active: parsed.active !== false,
      crossBookAllowed: parsed.crossBookAllowed === true,
      confirmedAt: parsed.confirmedAt ?? new Date().toISOString(),
      revokedAt: parsed.revokedAt ?? null,
    };
  } catch {
    return null;
  }
}

/**
 * Extracts confirmable author preference candidates from author edit observations (D3).
 *
 * Deterministic Safety Gate:
 * - Passive retentions (`passive_retention`) and model auto-repairs (`model_auto_repair`)
 *   NEVER count toward preference extraction.
 * - Fewer than 2 active author signals NEVER trigger automatic preference extraction or
 *   rule creation (a single special-scene edit is never promoted to a standing rule).
 */
export async function proposeAuthorPreferencesFromEdits(input: {
  novelId: string;
  observations: AuthorEditObservation[];
  provider?: LLMProvider;
  model?: string;
}): Promise<{
  eligibleActiveCount: number;
  ignoredPassiveCount: number;
  candidates: AuthorPreferenceCandidate[];
  observationSaveFailed?: boolean;
  skippedReason?: string;
}> {
  const isSubstantiveActiveObservation = (obs: AuthorEditObservation): boolean => (
    obs.novelId === input.novelId
    && isActiveAuthorSignal(obs.signalSource)
    && obs.beforeText.trim() !== obs.afterText.trim()
  );
  const activeObservations = distinctObservations(input.observations.filter(isSubstantiveActiveObservation));
  const ignoredPassiveCount = input.observations.filter((obs) => obs.novelId === input.novelId).length - activeObservations.length;

  if (activeObservations.length < MIN_ACTIVE_SIGNALS_FOR_PROPOSAL) {
    return {
      eligibleActiveCount: activeObservations.length,
      ignoredPassiveCount,
      candidates: [],
      skippedReason: `仅有 ${activeObservations.length} 条主动修改/拒绝信号（不足 ${MIN_ACTIVE_SIGNALS_FOR_PROPOSAL} 条），单次特殊修改或被动保留稿件不会自动生成偏好规则`,
    };
  }

  const novel = await prisma.novel.findUnique({
    where: { id: input.novelId },
    select: { title: true },
  });

  const result = await runStructuredPrompt({
    asset: authorPreferenceExtractPrompt,
    promptInput: {
      bookTitle: novel?.title ?? "当前作品",
      observations: activeObservations,
    },
    options: {
      novelId: input.novelId,
      provider: input.provider,
      model: input.model,
      temperature: 0.2,
    },
  });

  const counts = { eligibleActiveCount: activeObservations.length, ignoredPassiveCount };
  let candidates: AuthorPreferenceCandidate[];
  try {
    candidates = await recordObservations(input.novelId, activeObservations, result.output.candidates);
  } catch (error) {
    // The paid request finished. Report the persistence error separately so the queue never sends it again.
    console.error("[author-memory] observation storage failed", error instanceof Error ? error.name : "unknown");
    return { ...counts, candidates: [], observationSaveFailed: true };
  }
  return {
    ...counts,
    candidates,
    skippedReason: result.output.skippedReason ?? undefined,
  };
}

/**
 * Confirms an author-approved preference rule and stores it in `CreativeDecision`
 * (zero destructive schema migration; strictly book-scoped unless explicitly opted in).
 */
export async function confirmAuthorPreference(
  input: {
    novelId: string;
    dimension: AuthorPreferenceDimension;
    title: string;
    ruleStatement: string;
    scope: AuthorPreferenceScope;
    characterId?: string | null;
    sceneTag?: string | null;
    chapterOrder?: number | null;
    examples?: Array<{ beforeText: string; afterText: string; chapterOrder: number }>;
    crossBookAllowed?: boolean;
  },
  tx?: { creativeDecision: Pick<typeof prisma.creativeDecision, "create"> },
): Promise<ConfirmedAuthorPreferenceRule> {
  assertAuthorPreferenceTarget(input);
  const crossBookAllowed = input.scope === "author_long_term" && input.crossBookAllowed === true;
  const payload: Omit<ConfirmedAuthorPreferenceRule, "id"> = {
    novelId: input.novelId,
    dimension: input.dimension,
    title: input.title.trim(),
    ruleStatement: input.ruleStatement.trim(),
    scope: input.scope,
    characterId: input.characterId?.trim() || null,
    sceneTag: input.sceneTag?.trim() || null,
    chapterOrder: input.chapterOrder ?? null,
    exceptions: [],
    examples: input.examples ?? [],
    active: true,
    crossBookAllowed,
    confirmedAt: new Date().toISOString(),
    revokedAt: null,
  };

  const decisionDb = tx?.creativeDecision ?? prisma.creativeDecision;
  const row = await decisionDb.create({
    data: {
      novelId: input.novelId,
      category: AUTHOR_PREFERENCE_DECISION_CATEGORY,
      content: serializeRule(payload),
      importance: input.scope === "book" || input.scope === "author_long_term" ? "high" : "normal",
      expiresAt: input.scope === "once" && typeof input.chapterOrder === "number" ? input.chapterOrder : null,
    },
  });

  return { id: row.id, ...payload };
}

/**
 * Records a local exception (e.g., "allow deliberate misunderstanding in scene X")
 * without deleting the broader book preference.
 */
export async function addAuthorPreferenceException(
  ruleId: string,
  exception: {
    sceneTag?: string | null;
    chapterOrder?: number | null;
    characterId?: string | null;
    note: string;
  },
  options?: { novelId?: string },
): Promise<ConfirmedAuthorPreferenceRule | null> {
  const row = await prisma.creativeDecision.findUnique({ where: { id: ruleId } });
  if (!row || row.category !== AUTHOR_PREFERENCE_DECISION_CATEGORY) return null;
  if (options?.novelId && row.novelId !== options.novelId) return null;
  const parsed = parseRule(row.id, row.content);
  if (!parsed?.active) return null;
  if (options?.novelId && parsed.novelId && parsed.novelId !== options.novelId) return null;

  const updated: Omit<ConfirmedAuthorPreferenceRule, "id"> = {
    ...parsed,
    exceptions: [...parsed.exceptions, normalizeAuthorPreferenceException(exception)],
  };
  await prisma.creativeDecision.update({
    where: { id: ruleId },
    data: { content: serializeRule(updated) },
  });
  return { id: ruleId, ...updated };
}

/**
 * Revokes a confirmed author preference immediately so the next chapter has ZERO residual,
 * while leaving previously written chapters completely untouched.
 */
export async function revokeAuthorPreference(
  ruleId: string,
  options?: { novelId?: string },
): Promise<boolean> {
  const row = await prisma.creativeDecision.findUnique({ where: { id: ruleId } });
  if (!row || row.category !== AUTHOR_PREFERENCE_DECISION_CATEGORY) return false;
  if (options?.novelId && row.novelId !== options.novelId) return false;
  const parsed = parseRule(row.id, row.content);
  if (!parsed) return false;
  if (options?.novelId && parsed.novelId && parsed.novelId !== options.novelId) return false;

  const updated: Omit<ConfirmedAuthorPreferenceRule, "id"> = {
    ...parsed,
    active: false,
    revokedAt: new Date().toISOString(),
  };
  await prisma.creativeDecision.update({
    where: { id: ruleId },
    data: { content: serializeRule(updated) },
  });
  return true;
}

const SCOPE_PRIORITY: Record<AuthorPreferenceScope, number> = {
  once: 5,
  scene: 4,
  character: 3,
  book: 2,
  author_long_term: 1,
};

const DIMENSION_LABELS: Record<AuthorPreferenceDimension, string> = {
  plot: "剧情",
  character: "人物",
  dialogue: "对话",
  emotion: "情绪",
  conflict: "冲突",
  language: "语言",
  structure: "结构",
  ending: "结局",
};

export interface EffectiveAuthorPreferenceQuery {
  novelId: string;
  chapterOrder?: number;
  characterId?: string;
  characterIds?: string[];
  sceneTag?: string;
  sceneTags?: string[];
  crossBookOptIn?: boolean;
  novelGenreName?: string | null;
  db?: Pick<PrismaClient, "appSetting" | "creativeDecision" | "novel">;
}

export function formatAuthorPreferenceRuleForPrompt(
  rule: Pick<ConfirmedAuthorPreferenceRule, "dimension" | "title" | "ruleStatement">
    & Partial<Pick<ConfirmedAuthorPreferenceRule, "scope" | "sceneTag" | "characterId" | "rationale">>,
  options?: { characterNames?: ReadonlyMap<string, string> },
): string {
  const dimensionLabel = DIMENSION_LABELS[rule.dimension] ?? rule.dimension;
  const title = rule.title.trim();
  const statement = rule.ruleStatement.trim();
  // The writer sees a whole chapter, so a narrow rule has to say what it is limited to.
  const characterName = rule.scope === "character" && rule.characterId
    ? options?.characterNames?.get(rule.characterId)
    : undefined;
  const limit = rule.scope === "scene" && rule.sceneTag
    ? `（仅限场景「${rule.sceneTag}」）`
    : characterName ? `（仅限角色「${characterName}」）` : "";
  const rationaleSuffix = rule.rationale?.trim() ? `（偏好原因：${rule.rationale.trim()}）` : "";
  return title
    ? `[${dimensionLabel}] ${title}${limit}：${statement}${rationaleSuffix}`
    : `[${dimensionLabel}]${limit} ${statement}${rationaleSuffix}`;
}

export function formatResolvedAuthorPreferencesForPrompt(
  stack: Pick<ResolvedAuthorPreferenceStack, "effectiveRules" | "personalWritingIdentity" | "personalRedLines">,
  options?: { characterNames?: ReadonlyMap<string, string> },
): string[] {
  const lines = stack.effectiveRules.map((rule) => formatAuthorPreferenceRuleForPrompt(rule, options));
  if (stack.personalWritingIdentity?.trim()) {
    lines.push(`[个人创作底色] ${stack.personalWritingIdentity.trim()}`);
  }
  if (Array.isArray(stack.personalRedLines)) {
    for (const redLine of stack.personalRedLines) {
      const trimmed = redLine.trim();
      if (trimmed) {
        lines.push(`[个人长期雷区] ${trimmed}`);
      }
    }
  }
  return lines;
}

export function mergePersonalMemoryIntoResolvedStack(
  baseStack: ResolvedAuthorPreferenceStack,
  input: {
    crossBookOptIn: boolean;
    personalProfile: PersonalAuthorMemoryProfile;
    novelPolicy: NovelPersonalPreferencePolicy;
    novelGenreName?: string | null;
  },
): ResolvedAuthorPreferenceStack {
  if (!input.crossBookOptIn) {
    return { ...baseStack, crossBookOptIn: false };
  }

  const mutedRuleIds = new Set(input.novelPolicy.mutedPersonalRuleIds);
  const existingKeys = new Set(baseStack.effectiveRules.map((rule) => buildPersonalRuleDedupeKey(rule)));
  const inheritedPersonalRules: ConfirmedAuthorPreferenceRule[] = [];

  for (const personalRule of input.personalProfile.rules) {
    if (!personalRule.active) continue;
    if (mutedRuleIds.has(personalRule.id)) continue;
    if (!doesPersonalRuleMatchGenre(personalRule.genreTags, input.novelGenreName)) continue;
    const dedupeKey = buildPersonalRuleDedupeKey(personalRule);
    if (existingKeys.has(dedupeKey)) continue;
    existingKeys.add(dedupeKey);
    inheritedPersonalRules.push({
      id: personalRule.id,
      novelId: "",
      dimension: personalRule.dimension,
      title: personalRule.title,
      ruleStatement: personalRule.ruleStatement,
      scope: "author_long_term",
      characterId: null,
      sceneTag: null,
      chapterOrder: null,
      exceptions: [],
      examples: [],
      active: true,
      crossBookAllowed: true,
      confirmedAt: personalRule.createdAt,
      revokedAt: null,
      sourceOrigin: "personal_profile",
      ...(personalRule.memoryKind ? { memoryKind: personalRule.memoryKind } : {}),
      rationale: personalRule.rationale ?? null,
      genreTags: [...personalRule.genreTags],
    });
  }

  const mergedRules = [...baseStack.effectiveRules, ...inheritedPersonalRules];
  mergedRules.sort((a, b) => SCOPE_PRIORITY[b.scope] - SCOPE_PRIORITY[a.scope]);

  const personalWritingIdentity = !input.novelPolicy.muteWritingIdentity && input.personalProfile.writingIdentity.trim()
    ? input.personalProfile.writingIdentity.trim()
    : null;
  const mutedRedLines = new Set(
    input.novelPolicy.mutedRedLines.map((line) => line.trim().toLocaleLowerCase("zh-Hans-CN")),
  );
  const personalRedLines = input.personalProfile.personalRedLines.filter(
    (line) => !mutedRedLines.has(line.trim().toLocaleLowerCase("zh-Hans-CN")),
  );

  return {
    ...baseStack,
    crossBookOptIn: true,
    effectiveRules: mergedRules,
    ...(personalWritingIdentity ? { personalWritingIdentity } : {}),
    ...(personalRedLines.length > 0 ? { personalRedLines } : {}),
  };
}

function matchesException(
  rule: ConfirmedAuthorPreferenceRule,
  query: { chapterOrder?: number },
  candidateCharacterIds: ReadonlySet<string>,
  candidateSceneTags: ReadonlySet<string>,
): boolean {
  return rule.exceptions.some((ex) => {
    const chapterMatch = ex.chapterOrder == null || ex.chapterOrder === query.chapterOrder;
    const charMatch = !ex.characterId || candidateCharacterIds.has(ex.characterId);
    const sceneMatch = !ex.sceneTag || candidateSceneTags.has(ex.sceneTag);
    const hasAtLeastOneCondition = ex.chapterOrder != null || Boolean(ex.characterId) || Boolean(ex.sceneTag);
    return hasAtLeastOneCondition && chapterMatch && charMatch && sceneMatch;
  });
}

export function resolveEffectiveAuthorPreferencesFromRows(
  rows: ReadonlyArray<{ id: string; category?: string | null; content: string }>,
  query: EffectiveAuthorPreferenceQuery,
): ResolvedAuthorPreferenceStack {
  const crossBookOptIn = query.crossBookOptIn === true;
  const effectiveRules: ConfirmedAuthorPreferenceRule[] = [];
  const suppressedByExceptionRuleIds: string[] = [];
  const candidateCharacterIds = new Set<string>([
    ...(query.characterId ? [query.characterId] : []),
    ...(Array.isArray(query.characterIds) ? query.characterIds.filter(Boolean) : []),
  ]);
  const candidateSceneTags = new Set<string>([
    ...(query.sceneTag ? [query.sceneTag] : []),
    ...(Array.isArray(query.sceneTags) ? query.sceneTags.filter(Boolean) : []),
  ]);

  for (const row of rows) {
    if (row.category && row.category !== AUTHOR_PREFERENCE_DECISION_CATEGORY) continue;
    const parsed = parseRule(row.id, row.content);
    if (!parsed || !parsed.active) continue;

    const isSameBook = parsed.novelId === query.novelId;
    if (!isSameBook) {
      if (!crossBookOptIn || !parsed.crossBookAllowed || parsed.scope !== "author_long_term") {
        continue;
      }
    }

    // Scope eligibility checks: local scopes (`once` / `character` / `scene`) require an explicit target match.
    if (parsed.scope === "once" && (parsed.chapterOrder == null || query.chapterOrder == null || parsed.chapterOrder !== query.chapterOrder)) {
      continue;
    }
    if (parsed.scope === "character" && (!parsed.characterId || !candidateCharacterIds.has(parsed.characterId))) {
      continue;
    }
    if (parsed.scope === "scene" && (!parsed.sceneTag || !candidateSceneTags.has(parsed.sceneTag))) {
      continue;
    }

    // Local exception suppression check
    if (matchesException(parsed, query, candidateCharacterIds, candidateSceneTags)) {
      suppressedByExceptionRuleIds.push(parsed.id);
      continue;
    }

    // Prevent private manuscript prose leakage across books when reusing long-term preference!
    effectiveRules.push(isSameBook ? parsed : { ...parsed, examples: [] });
  }

  effectiveRules.sort((a, b) => SCOPE_PRIORITY[b.scope] - SCOPE_PRIORITY[a.scope]);

  return {
    novelId: query.novelId,
    chapterOrder: query.chapterOrder,
    characterId: query.characterId,
    sceneTag: query.sceneTag,
    crossBookOptIn,
    effectiveRules,
    suppressedByExceptionRuleIds,
    suppressedByHardConstraintNote: "所有作者偏好均服从已发生事实、作者绝对禁区与已锁定角色设定，不得悄悄突破硬约束。",
  };
}

/**
 * Resolves the hierarchical effective author preference stack for a writing/revision task:
 * once/scene/character local choices > book preference > opted-in author_long_term.
 *
 * - Cross-book long-term preferences are strictly OFF unless `crossBookOptIn === true`
 *   AND the rule itself was explicitly authorized with `crossBookAllowed === true`.
 * - Exported/shared long-term rules strip private manuscript excerpts from other novels!
 */
export async function resolveEffectiveAuthorPreferences(
  query: EffectiveAuthorPreferenceQuery,
): Promise<ResolvedAuthorPreferenceStack> {
  const db = query.db ?? prisma;
  const [personalProfile, novelPolicy] = await Promise.all([
    getPersonalAuthorMemoryProfile(db),
    getNovelPersonalPreferencePolicy(query.novelId, db),
  ]);
  const crossBookOptIn = resolveEffectiveCrossBookInheritance(query.crossBookOptIn, novelPolicy, personalProfile);

  const [rows, novelGenreRow] = await Promise.all([
    db.creativeDecision.findMany({
      where: crossBookOptIn
        ? { category: AUTHOR_PREFERENCE_DECISION_CATEGORY }
        : { novelId: query.novelId, category: AUTHOR_PREFERENCE_DECISION_CATEGORY },
      orderBy: { createdAt: "desc" },
    }),
    crossBookOptIn && query.novelGenreName === undefined
      ? db.novel.findUnique({
        where: { id: query.novelId },
        select: { genre: { select: { name: true } } },
      })
      : Promise.resolve(null),
  ]);

  const baseStack = resolveEffectiveAuthorPreferencesFromRows(rows, {
    ...query,
    crossBookOptIn,
  });
  const novelGenreName = query.novelGenreName !== undefined
    ? query.novelGenreName
    : (novelGenreRow?.genre?.name ?? null);

  return mergePersonalMemoryIntoResolvedStack(baseStack, {
    crossBookOptIn,
    personalProfile,
    novelPolicy,
    novelGenreName,
  });
}

/**
 * Exports sanitized, model-agnostic author preferences (portable across model switches,
 * zero credentials, zero private cross-book prose when `stripManuscriptExcerpts` is true).
 */
export async function exportAuthorPreferences(input: {
  novelId: string;
  stripManuscriptExcerpts?: boolean;
}): Promise<ConfirmedAuthorPreferenceRule[]> {
  const rows = await prisma.creativeDecision.findMany({
    where: {
      novelId: input.novelId,
      category: AUTHOR_PREFERENCE_DECISION_CATEGORY,
    },
    orderBy: { createdAt: "asc" },
  });
  const rules: ConfirmedAuthorPreferenceRule[] = [];
  for (const row of rows) {
    const parsed = parseRule(row.id, row.content);
    if (!parsed || !parsed.active) continue;
    rules.push(input.stripManuscriptExcerpts ? { ...parsed, examples: [] } : parsed);
  }
  return rules;
}
