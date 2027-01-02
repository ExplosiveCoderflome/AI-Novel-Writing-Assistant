import {
  AUTHOR_PREFERENCE_SCOPES,
  type AuthorPreferenceDimension,
  type AuthorPreferenceException,
  type AuthorPreferenceScope,
  type ConfirmedAuthorPreferenceRule,
  type ManagedAuthorPreferences,
  type ManagedNovelPersonalMemorySummary,
  type NovelPersonalInheritMode,
  type PersonalAuthorPreferenceRule,
  type PersonalAuthorPreferenceSource,
  type PersonalMemoryKind,
} from "@ai-novel/shared/types/novel/authorPersonalization";
import { prisma } from "../../../db/prisma";
import { AppError } from "../../../middleware/errorHandler";
import {
  AUTHOR_PREFERENCE_DECISION_CATEGORY,
  addAuthorPreferenceException,
  parseRule,
  serializeRule,
} from "./AuthorPersonalizationService";
import { normalizeAuthorPreferenceException } from "./authorPreferenceTargets";
import { listChapterSceneTitles } from "./chapterSceneTags";
import {
  buildManagedNovelPersonalMemorySummary,
  createPersonalAuthorPreferenceRule,
  getNovelPersonalPreferencePolicy,
  getPersonalAuthorMemoryProfile,
  saveNovelPersonalPreferencePolicy,
} from "./personalAuthorMemoryStore";

const MANAGEMENT_SCOPE_ORDER: readonly AuthorPreferenceScope[] = [
  "book",
  "character",
  "scene",
  "once",
  "author_long_term",
] satisfies ReadonlyArray<typeof AUTHOR_PREFERENCE_SCOPES[number]>;

function ruleNotFound(): AppError {
  return new AppError("找不到这条偏好，可能已经撤销。", 404, {
    uiMessage: { key: "serviceErrors:authorPreferenceNotFound" },
  });
}

/**
 * Lists every active rule of one book for the author to review. Generation uses
 * `resolveEffectiveAuthorPreferences`, which narrows the list to one chapter.
 */
export async function listManagedAuthorPreferences(
  novelId: string,
  options?: { chapterOrder?: number },
): Promise<ManagedAuthorPreferences> {
  const [rows, characters, chapter, novel, personalProfile, novelPolicy] = await Promise.all([
    prisma.creativeDecision.findMany({
      where: { novelId, category: AUTHOR_PREFERENCE_DECISION_CATEGORY },
      orderBy: { createdAt: "desc" },
    }),
    prisma.character.findMany({
      where: { novelId },
      select: { id: true, name: true },
      orderBy: { createdAt: "asc" },
    }),
    options?.chapterOrder
      ? prisma.chapter.findFirst({
        where: { novelId, order: options.chapterOrder },
        select: { sceneCards: true, targetWordCount: true },
      })
      : Promise.resolve(null),
    prisma.novel.findUnique({
      where: { id: novelId },
      select: { genre: { select: { name: true } } },
    }),
    getPersonalAuthorMemoryProfile(),
    getNovelPersonalPreferencePolicy(novelId),
  ]);

  const rules: ConfirmedAuthorPreferenceRule[] = [];
  for (const row of rows) {
    const parsed = parseRule(row.id, row.content);
    if (parsed?.active && (!parsed.novelId || parsed.novelId === novelId)) rules.push(parsed);
  }

  return {
    novelId,
    totalActive: rules.length,
    groups: MANAGEMENT_SCOPE_ORDER
      .map((scope) => ({ scope, rules: rules.filter((rule) => rule.scope === scope) }))
      .filter((group) => group.rules.length > 0),
    characters,
    sceneTagOptions: listChapterSceneTitles(chapter?.sceneCards, chapter?.targetWordCount),
    personalMemory: buildManagedNovelPersonalMemorySummary({
      profile: personalProfile,
      policy: novelPolicy,
      novelGenreName: novel?.genre?.name ?? null,
    }),
  };
}

async function mutateActiveRule(
  novelId: string,
  ruleId: string,
  change: (rule: ConfirmedAuthorPreferenceRule) => Partial<ConfirmedAuthorPreferenceRule>,
): Promise<ConfirmedAuthorPreferenceRule> {
  const row = await prisma.creativeDecision.findUnique({ where: { id: ruleId } });
  if (!row || row.category !== AUTHOR_PREFERENCE_DECISION_CATEGORY || row.novelId !== novelId) throw ruleNotFound();
  const parsed = parseRule(row.id, row.content);
  if (!parsed?.active || (parsed.novelId && parsed.novelId !== novelId)) throw ruleNotFound();

  const { id, ...updated } = { ...parsed, ...change(parsed) };
  await prisma.creativeDecision.update({ where: { id: ruleId }, data: { content: serializeRule(updated) } });
  return { id, ...updated };
}

/** Corrects the wording of a confirmed preference without changing where it applies. */
export function updateAuthorPreference(
  novelId: string,
  ruleId: string,
  patch: { title?: string; ruleStatement?: string },
): Promise<ConfirmedAuthorPreferenceRule> {
  return mutateActiveRule(novelId, ruleId, () => ({
    ...(patch.title?.trim() ? { title: patch.title.trim() } : {}),
    ...(patch.ruleStatement?.trim() ? { ruleStatement: patch.ruleStatement.trim() } : {}),
  }));
}

export async function createAuthorPreferenceException(
  novelId: string,
  ruleId: string,
  exception: AuthorPreferenceException,
): Promise<ConfirmedAuthorPreferenceRule> {
  const updated = await addAuthorPreferenceException(ruleId, exception, { novelId });
  if (!updated) throw ruleNotFound();
  return updated;
}

function assertExceptionIndex(rule: ConfirmedAuthorPreferenceRule, index: number): void {
  if (!Number.isInteger(index) || index < 0 || index >= rule.exceptions.length) {
    throw new AppError("找不到这条例外，请刷新后重试。", 404, {
      uiMessage: { key: "serviceErrors:authorPreferenceExceptionNotFound" },
    });
  }
}

export function updateAuthorPreferenceException(
  novelId: string,
  ruleId: string,
  index: number,
  exception: AuthorPreferenceException,
): Promise<ConfirmedAuthorPreferenceRule> {
  const next = normalizeAuthorPreferenceException(exception);
  return mutateActiveRule(novelId, ruleId, (rule) => {
    assertExceptionIndex(rule, index);
    return { exceptions: rule.exceptions.map((item, itemIndex) => (itemIndex === index ? next : item)) };
  });
}

export function removeAuthorPreferenceException(
  novelId: string,
  ruleId: string,
  index: number,
): Promise<ConfirmedAuthorPreferenceRule> {
  return mutateActiveRule(novelId, ruleId, (rule) => {
    assertExceptionIndex(rule, index);
    return { exceptions: rule.exceptions.filter((_item, itemIndex) => itemIndex !== index) };
  });
}

/**
 * Promotes an active book preference rule into the author's novel-independent Personal Writing Memory.
 * Private manuscript excerpts (`examples`) are explicitly excluded so prose never leaks across books.
 */
export async function promoteAuthorPreferenceToPersonalMemory(
  novelId: string,
  ruleId: string,
  options?: { genreTags?: string[]; rationale?: string | null },
): Promise<{
  personalRule: PersonalAuthorPreferenceRule;
  created: boolean;
  personalMemory: ManagedNovelPersonalMemorySummary;
}> {
  const [row, novel, currentPolicy] = await Promise.all([
    prisma.creativeDecision.findUnique({ where: { id: ruleId } }),
    prisma.novel.findUnique({
      where: { id: novelId },
      select: { title: true, genre: { select: { name: true } } },
    }),
    getNovelPersonalPreferencePolicy(novelId),
  ]);
  if (!row || row.category !== AUTHOR_PREFERENCE_DECISION_CATEGORY || row.novelId !== novelId) {
    throw ruleNotFound();
  }
  const parsed = parseRule(row.id, row.content);
  if (!parsed?.active || (parsed.novelId && parsed.novelId !== novelId)) {
    throw ruleNotFound();
  }

  const { rule: personalRule, created, profile } = await createPersonalAuthorPreferenceRule({
    dimension: parsed.dimension,
    title: parsed.title,
    ruleStatement: parsed.ruleStatement,
    rationale: options?.rationale ?? parsed.rationale ?? null,
    genreTags: options?.genreTags ?? [],
    active: true,
    source: "promoted_from_novel",
    sourceNovelId: novelId,
    sourceNovelTitle: novel?.title ?? null,
  });

  return {
    personalRule,
    created,
    personalMemory: buildManagedNovelPersonalMemorySummary({
      profile,
      policy: currentPolicy,
      novelGenreName: novel?.genre?.name ?? null,
    }),
  };
}

/**
 * Saves a preference confirmed inside a book directly to the author's novel-independent
 * Personal Writing Memory (stripping private excerpts) and enables inheritance on this book
 * if it was still on default-off so the author sees immediate effect without altering other books.
 */
export async function saveConfirmedPreferenceToPersonalMemory(
  novelId: string,
  input: {
    dimension: AuthorPreferenceDimension;
    title: string;
    ruleStatement: string;
    rationale?: string | null;
    genreTags?: string[];
    source?: PersonalAuthorPreferenceSource;
    memoryKind?: PersonalMemoryKind;
  },
  learning?: { db: Pick<typeof prisma, "novel" | "appSetting">; keepPolicy: boolean },
): Promise<{
  rule: ConfirmedAuthorPreferenceRule;
  personalRule: PersonalAuthorPreferenceRule;
  created: boolean;
  personalMemory: ManagedNovelPersonalMemorySummary;
}> {
  const db = learning?.db ?? prisma;
  const [novel, currentPolicy] = await Promise.all([
    db.novel.findUnique({
      where: { id: novelId },
      select: { title: true, genre: { select: { name: true } } },
    }),
    getNovelPersonalPreferencePolicy(novelId, db),
  ]);

  const { rule: personalRule, created, profile } = await createPersonalAuthorPreferenceRule({
    dimension: input.dimension,
    title: input.title,
    ruleStatement: input.ruleStatement,
    rationale: input.rationale ?? null,
    genreTags: input.genreTags ?? [],
    active: true,
    source: input.source ?? "candidate_confirmed",
    memoryKind: input.memoryKind,
    sourceNovelId: novelId,
    sourceNovelTitle: novel?.title ?? null,
  }, db, !!learning);

  let effectivePolicy = currentPolicy;
  if (!learning?.keepPolicy && currentPolicy.inheritMode === "default" && !profile.defaultInheritForNovels) {
    effectivePolicy = await saveNovelPersonalPreferencePolicy(novelId, { inheritMode: "enabled" }, db);
  } else if (!learning?.keepPolicy && currentPolicy.mutedPersonalRuleIds.includes(personalRule.id)) {
    effectivePolicy = await saveNovelPersonalPreferencePolicy(novelId, {
      mutedPersonalRuleIds: currentPolicy.mutedPersonalRuleIds.filter((id) => id !== personalRule.id),
    }, db);
  }

  const rule: ConfirmedAuthorPreferenceRule = {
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
    active: personalRule.active,
    crossBookAllowed: true,
    confirmedAt: personalRule.createdAt,
    revokedAt: null,
    sourceOrigin: "personal_profile",
    rationale: personalRule.rationale ?? null,
    genreTags: [...personalRule.genreTags],
  };

  return {
    rule,
    personalRule,
    created,
    personalMemory: buildManagedNovelPersonalMemorySummary({
      profile,
      policy: effectivePolicy,
      novelGenreName: novel?.genre?.name ?? null,
    }),
  };
}

export async function updateNovelPersonalMemoryPolicy(
  novelId: string,
  patch: {
    inheritMode?: NovelPersonalInheritMode;
    mutedPersonalRuleIds?: string[];
    muteWritingIdentity?: boolean;
    mutedRedLines?: string[];
  },
): Promise<ManagedNovelPersonalMemorySummary> {
  const [policy, profile, novel] = await Promise.all([
    saveNovelPersonalPreferencePolicy(novelId, patch),
    getPersonalAuthorMemoryProfile(),
    prisma.novel.findUnique({
      where: { id: novelId },
      select: { genre: { select: { name: true } } },
    }),
  ]);
  return buildManagedNovelPersonalMemorySummary({
    profile,
    policy,
    novelGenreName: novel?.genre?.name ?? null,
  });
}
