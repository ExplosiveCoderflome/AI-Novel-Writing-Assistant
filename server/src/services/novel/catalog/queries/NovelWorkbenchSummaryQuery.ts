import { Prisma } from "@prisma/client";
import type { NovelBookProgress } from "@ai-novel/shared/types/director/bookProgress";
import {
  aggregateNovelWorkbenchSummary,
  classifyNovelWorkbenchBucket,
  type NovelWorkbenchStatusInput,
} from "@ai-novel/shared/types/novelListSummary";
import { prisma } from "../../../../db/prisma";
import { buildSqlHasNonWhitespaceExpr } from "../../../../db/sqlWhitespace";
import { readRunExecutionEpoch } from "../../../../modules/novel/director-routing";
import { readBatchShortStoryProgress } from "./NovelBookProgressQuery";

type TaskState = NonNullable<NovelWorkbenchStatusInput["latestAutoDirectorTask"]> & { novelId: string };
type Director = NonNullable<NovelBookProgress["director"]>;

// Match readNovelBookDirector's latest-run rule without materializing each book's run history.
async function readDirectorStates(books: Array<{ id: string; directorEpoch: number }>) {
  const directors = new Map<string, Director>();
  if (!books.length) return directors;
  const epochs = new Map(books.map((book) => [book.id, book.directorEpoch]));
  const rows = await prisma.$queryRaw<Array<Director & { novelId: string; contractJson: string }>>(Prisma.sql`
    SELECT n."id" AS "novelId", r."id" AS "runId", r."contractJson", c."status"
    FROM "Novel" n JOIN "DirectorNextRun" r ON r."id" = (
      SELECT d."id" FROM "DirectorNextRun" d WHERE d."novelId" = n."id"
      ORDER BY d."createdAt" DESC, d."id" DESC LIMIT 1
    ) JOIN "DirectorNextRunControl" c ON c."runId" = r."id"
    WHERE n."id" IN (${Prisma.join(books.map((book) => book.id))})`);
  for (const row of rows) {
    if (readRunExecutionEpoch(row.contractJson) === epochs.get(row.novelId)) {
      directors.set(row.novelId, { runId: row.runId, status: row.status });
    }
  }
  return directors;
}

// Select the first visible task after filtering ownership. Never fetch seeds, milestones or live steps here.
async function readTaskStates(ids: string[]) {
  if (!ids.length) return new Map<string, TaskState>();
  const rows = await prisma.$queryRaw<TaskState[]>(Prisma.sql`
    SELECT t."novelId", CAST(t."status" AS TEXT) AS "status", t."pendingManualRecovery"
    FROM "Novel" n JOIN "NovelWorkflowTask" t ON t."id" = (
      SELECT w."id" FROM "NovelWorkflowTask" w
      WHERE w."novelId" = n."id"
        AND ((n."narrativeForm" = 'short_story' AND w."lane" = 'creation_studio')
          OR (n."narrativeForm" <> 'short_story' AND w."lane" = 'auto_director'
            AND COALESCE(w."directorVersion", 'v1') = 'v1'
            AND COALESCE(w."directorEpoch", 0) = n."directorEpoch"))
        AND NOT EXISTS (SELECT 1 FROM "TaskCenterArchive" a
          WHERE a."taskKind" = 'novel_workflow' AND a."taskId" = w."id")
      ORDER BY w."updatedAt" DESC, w."id" DESC LIMIT 1
    ) WHERE n."id" IN (${Prisma.join(ids)})`);
  return new Map(rows.map((row) => [row.novelId, row]));
}

async function readCompletedStories(ids: string[]) {
  const completed = new Set<string>();
  if (!ids.length) return completed;
  const candidates = await prisma.$queryRaw<Array<{ novelId: string; writingLanguage: string }>>(Prisma.sql`
    SELECT p."novelId", n."writingLanguage" FROM "ShortStoryPlan" p JOIN "Novel" n ON n."id" = p."novelId"
    WHERE p."novelId" IN (${Prisma.join(ids)}) AND p."status" = 'completed'
      AND EXISTS (SELECT 1 FROM "ShortStorySegment" s WHERE s."planId" = p."id"
        AND ${buildSqlHasNonWhitespaceExpr(Prisma.raw('s."content"'))})`);
  // Non-whitespace is enough for Chinese. English also needs a word token, not just punctuation.
  const english: string[] = [];
  for (const row of candidates) {
    if (row.writingLanguage === "en") english.push(row.novelId);
    else completed.add(row.novelId);
  }
  for (const [id, progress] of await readBatchShortStoryProgress(english)) {
    if (progress.shortStoryCompleted) completed.add(id);
  }
  return completed;
}

export async function computeCatalogWorkbenchSummary(
  where: Prisma.NovelWhereInput,
  page: readonly (NovelWorkbenchStatusInput & { id: string })[],
) {
  const summary = aggregateNovelWorkbenchSummary(page);
  const pageIds = new Set(page.map((book) => book.id));
  const books = await prisma.novel.findMany({
    where,
    select: { id: true, narrativeForm: true, directorVersion: true, directorEpoch: true },
  });
  const remaining = books.filter((book) => !pageIds.has(book.id));
  for (let start = 0; start < remaining.length; start += 300) {
    const batch = remaining.slice(start, start + 300);
    const workflowBooks = batch.filter((book) => book.narrativeForm === "short_story" || book.directorVersion !== "v2");
    const [directors, tasks] = await Promise.all([
      readDirectorStates(batch.filter((book) => book.narrativeForm !== "short_story" && book.directorVersion !== "v1")),
      readTaskStates(workflowBooks.map((book) => book.id)),
    ]);
    const states = batch.map((book) => ({
      ...book,
      bookProgress: { director: directors.get(book.id) ?? null },
      latestCreationStudioTask: book.narrativeForm === "short_story" ? tasks.get(book.id) : null,
      latestAutoDirectorTask: book.narrativeForm !== "short_story" ? tasks.get(book.id) : null,
    }));
    // Completion only changes the bucket when an older task would otherwise show activity or an issue.
    const candidates = states.filter((state) => state.narrativeForm === "short_story"
      && classifyNovelWorkbenchBucket(state) !== "ready");
    const completed = await readCompletedStories(candidates.map((book) => book.id));
    for (const state of states) {
      summary[completed.has(state.id) ? "ready" : classifyNovelWorkbenchBucket(state)] += 1;
    }
  }
  return summary;
}
