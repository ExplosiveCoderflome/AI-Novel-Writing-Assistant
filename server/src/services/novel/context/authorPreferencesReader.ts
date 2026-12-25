import { createHash } from "node:crypto";
import type {
  AuthorPreferencesQuery,
  AuthorPreferencesSnapshot,
  NovelContextReadResult,
  NovelContextSourceRef,
} from "@ai-novel/shared/types/novel/contextReader";
import { prisma } from "../../../db/prisma";

function computeVersionHash(payload: unknown): string {
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex").slice(0, 16);
}

interface RawContrastPair {
  aiPattern?: unknown;
  preferred?: unknown;
  note?: unknown;
}

function extractContrastPairs(languageRulesJson: string | null | undefined): Array<{
  aiPattern: string;
  preferred: string;
  note: string | null;
  scope: "book";
}> {
  if (!languageRulesJson) return [];
  try {
    const parsed = JSON.parse(languageRulesJson) as { contrastPairs?: unknown };
    if (!Array.isArray(parsed.contrastPairs)) return [];
    return parsed.contrastPairs
      .filter((item): item is RawContrastPair => Boolean(item) && typeof item === "object")
      .map((item) => ({
        aiPattern: typeof item.aiPattern === "string" ? item.aiPattern.trim() : "",
        preferred: typeof item.preferred === "string" ? item.preferred.trim() : "",
        note: typeof item.note === "string" && item.note.trim() ? item.note.trim() : null,
        scope: "book" as const,
      }))
      .filter((item) => item.aiPattern.length > 0 && item.preferred.length > 0);
  } catch {
    return [];
  }
}

/**
 * Reads book-scoped author preferences & confirmed decisions.
 * Cross-book preferences are strictly disabled by default (`allowCrossBook !== true`);
 * single-chapter temporary instructions are never promoted to book-wide rules.
 */
export async function readAuthorPreferences(
  query: AuthorPreferencesQuery,
): Promise<NovelContextReadResult<AuthorPreferencesSnapshot>> {
  const crossBookAuthorized = query.allowCrossBook === true;

  const [bindings, decisions] = await Promise.all([
    prisma.styleBinding.findMany({
      where: {
        targetType: "novel",
        targetId: query.novelId,
        enabled: true,
      },
      include: {
        styleProfile: {
          select: {
            id: true,
            name: true,
            sourceType: true,
            languageRulesJson: true,
            updatedAt: true,
          },
        },
      },
      orderBy: [{ priority: "desc" }, { updatedAt: "desc" }],
    }),
    prisma.creativeDecision.findMany({
      where: {
        novelId: query.novelId,
        category: { not: "author_preference_rule" },
      },
      orderBy: [{ createdAt: "desc" }],
      take: 40,
    }),
  ]);

  const styleFeedbackPairs = bindings
    .filter((b) => b.styleProfile?.sourceType === "from_current_work")
    .flatMap((b) => extractContrastPairs(b.styleProfile?.languageRulesJson));

  const activeStyleProfileNames = Array.from(
    new Set(
      bindings
        .map((b) => b.styleProfile?.name?.trim())
        .filter((name): name is string => Boolean(name)),
    ),
  );

  // Exclude chapter-temporary decisions unless they match the exact requested chapterOrder
  const confirmedDecisions = decisions
    .filter((d) => {
      if (typeof d.expiresAt === "number" && typeof query.chapterOrder === "number" && d.expiresAt < query.chapterOrder) {
        return false;
      }
      const isChapterTemp = d.category === "chapter_temporary" || d.category === "temporary";
      if (isChapterTemp) {
        return typeof query.chapterOrder === "number" && d.expiresAt === query.chapterOrder;
      }
      return true;
    })
    .map((d) => ({
      id: d.id,
      category: d.category,
      content: d.content,
      importance: d.importance,
      scope: (d.category === "chapter_temporary" || d.category === "temporary")
        ? ("chapter" as const)
        : ("book" as const),
    }));

  const sources: NovelContextSourceRef[] = [
    ...bindings.map((b) => ({
      table: "StyleBinding",
      id: b.id,
      version: b.styleProfile?.updatedAt?.toISOString() ?? null,
      authority: "author_confirmed" as const,
    })),
    ...decisions.slice(0, 15).map((d) => ({
      table: "CreativeDecision",
      id: d.id,
      chapterOrder: d.expiresAt ?? null,
      authority: "author_confirmed" as const,
    })),
  ];

  const missingReasons: string[] = [];
  if (styleFeedbackPairs.length === 0 && confirmedDecisions.length === 0 && activeStyleProfileNames.length === 0) {
    missingReasons.push("本书暂无已确认的作者偏好或写法反馈（无偏好时仍可正常写作）");
  }

  const data: AuthorPreferencesSnapshot = {
    bookScopedOnly: !crossBookAuthorized,
    styleFeedbackPairs,
    confirmedDecisions,
    activeStyleProfileNames,
  };

  return {
    novelId: query.novelId,
    domain: "author_preferences",
    version: computeVersionHash(data),
    effectiveScope: {
      asOfChapter: query.chapterOrder ?? null,
      perspective: "author",
      crossBookAuthorized,
    },
    completeness: missingReasons.length === 0 ? "complete" : "partial",
    missingReasons,
    sources,
    data,
  };
}
