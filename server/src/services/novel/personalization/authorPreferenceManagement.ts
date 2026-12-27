import {
  AUTHOR_PREFERENCE_SCOPES,
  type AuthorPreferenceException,
  type AuthorPreferenceScope,
  type ConfirmedAuthorPreferenceRule,
  type ManagedAuthorPreferences,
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
  const [rows, characters, chapter] = await Promise.all([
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
