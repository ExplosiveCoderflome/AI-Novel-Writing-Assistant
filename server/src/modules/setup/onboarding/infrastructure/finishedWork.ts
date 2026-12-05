import { Prisma } from "@prisma/client";
import type { FirstNovelOnboardingProjection } from "@ai-novel/shared/types/onboarding";
import { prisma } from "../../../../db/prisma";

type Novel = NonNullable<FirstNovelOnboardingProjection["novel"]>;
interface FinishedWorkRow extends Novel {
  chapterId: string | null;
  chapterTitle: string | null;
}

// Match saved text in both database engines without transferring the manuscript to the guide.
function hasText(column: Prisma.Sql) {
  return Prisma.sql`LENGTH(TRIM(REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(${column}, ''), ${"\n"}, ''), ${"\r"}, ''), ${"\t"}, ''), ${"　"}, ''))) > 0`;
}

export async function readFinishedWork(db: Pick<typeof prisma, "$queryRaw"> = prisma) {
  const [row] = await db.$queryRaw<FinishedWorkRow[]>(Prisma.sql`
    SELECT n.id, n.title, n."creationExperience", n."narrativeForm",
           c.id AS "chapterId", c.title AS "chapterTitle"
      FROM "Novel" n
      LEFT JOIN "Chapter" c ON n."narrativeForm" = 'long_novel'
        AND c."novelId" = n.id AND c."order" = 1
        AND (c."chapterStatus" = 'completed' OR c."generationState" IN ('approved', 'published'))
        AND ${hasText(Prisma.sql`c.content`)}
        AND (NOT EXISTS (SELECT 1 FROM "ManuscriptProject" m WHERE m."novelId" = n.id)
          OR EXISTS (SELECT 1 FROM "ManuscriptUnit" u JOIN "ManuscriptProject" m ON m.id = u."projectId"
            WHERE m."novelId" = n.id AND u."chapterId" = c.id AND u.status = 'active' AND u."displayOrder" = 1))
      LEFT JOIN "ShortStoryPlan" p ON n."narrativeForm" = 'short_story'
        AND p."novelId" = n.id AND p.status = 'completed'
     WHERE n.id NOT LIKE 'demo-sample-novel-%'
       AND (c.id IS NOT NULL OR (p.id IS NOT NULL
         AND EXISTS (SELECT 1 FROM "ShortStorySegment" s WHERE s."planId" = p.id)
         AND NOT EXISTS (SELECT 1 FROM "ShortStorySegment" s WHERE s."planId" = p.id
           AND (s.status <> 'completed' OR NOT (${hasText(Prisma.sql`s.content`)})))))
     ORDER BY n."updatedAt" DESC, n.id DESC, c."updatedAt" DESC, c.id DESC
     LIMIT 1`);
  if (!row) return null;
  const { chapterId, chapterTitle, ...novel } = row;
  const chapter = chapterId && chapterTitle !== null
    ? { id: chapterId, title: chapterTitle, novelId: novel.id, order: 1 }
    : null;
  return { novel, chapter };
}
