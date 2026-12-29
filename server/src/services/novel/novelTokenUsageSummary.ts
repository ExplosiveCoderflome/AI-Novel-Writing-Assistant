import type { TaskTokenUsageSummary } from "@ai-novel/shared/types/task";
import { Prisma } from "@prisma/client";
import { prisma } from "../../db/prisma";
import { toTaskTokenUsageSummary } from "../task/taskTokenUsageSummary";

export async function listNovelTokenUsageByNovelIds(novelIds: string[]): Promise<Map<string, TaskTokenUsageSummary | null>> {
  const ids = Array.from(new Set(novelIds.filter(id => id.trim().length > 0)));
  if (!ids.length) return new Map();
  const rows = await prisma.$queryRaw<Array<{
    novelId: string; promptTokens: bigint | number | null; completionTokens: bigint | number | null;
    totalTokens: bigint | number | null; llmCallCount: bigint | number; lastTokenRecordedAt: Date | string | number | bigint | null;
  }>>(Prisma.sql`
    WITH linked AS (
      SELECT t."novelId", u."id" FROM "NovelWorkflowTask" t
        JOIN "LlmInvocationUsageRecord" u ON u."workflowTaskId" = t."id"
        WHERE t."novelId" IN (${Prisma.join(ids)}) AND u."novelId" IS NULL
      UNION
      SELECT j."novelId", u."id" FROM "GenerationJob" j
        JOIN "LlmInvocationUsageRecord" u ON u."generationJobId" = j."id"
        WHERE j."novelId" IN (${Prisma.join(ids)}) AND u."novelId" IS NULL
    ), scoped AS (
      SELECT "novelId", "promptTokens", "completionTokens", "totalTokens", "startedAt"
        FROM "LlmInvocationUsageRecord" WHERE "novelId" IN (${Prisma.join(ids)})
      UNION ALL
      SELECT linked."novelId", u."promptTokens", u."completionTokens", u."totalTokens", u."startedAt"
        FROM linked JOIN "LlmInvocationUsageRecord" u ON u."id" = linked."id"
    )
    SELECT "novelId", SUM("promptTokens") AS "promptTokens", SUM("completionTokens") AS "completionTokens",
      SUM("totalTokens") AS "totalTokens", COUNT(*) AS "llmCallCount", MAX("startedAt") AS "lastTokenRecordedAt"
    FROM scoped GROUP BY "novelId"`);
  const summaries = new Map<string, TaskTokenUsageSummary | null>(
    ids.map(id => [id, null]),
  );
  for (const row of rows) {
    if (row.totalTokens == null) continue;
    const summary = toTaskTokenUsageSummary({
      promptTokens: Number(row.promptTokens ?? 0),
      completionTokens: Number(row.completionTokens ?? 0),
      totalTokens: Number(row.totalTokens ?? 0),
      llmCallCount: Number(row.llmCallCount),
      lastTokenRecordedAt: row.lastTokenRecordedAt == null ? null
        : new Date(typeof row.lastTokenRecordedAt === "bigint" ? Number(row.lastTokenRecordedAt) : row.lastTokenRecordedAt),
    });
    summaries.set(row.novelId, summary);
  }
  return summaries;
}
