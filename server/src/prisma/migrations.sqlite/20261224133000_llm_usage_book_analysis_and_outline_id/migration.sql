-- AlterTable
ALTER TABLE "LlmInvocationUsageRecord" ADD COLUMN "bookAnalysisId" TEXT;
ALTER TABLE "LlmInvocationUsageRecord" ADD COLUMN "outlineProjectId" TEXT;

-- CreateIndex
CREATE INDEX "LlmInvocationUsageRecord_bookAnalysisId_startedAt_id_idx" ON "LlmInvocationUsageRecord"("bookAnalysisId", "startedAt", "id");

-- CreateIndex
CREATE INDEX "LlmInvocationUsageRecord_outlineProjectId_startedAt_id_idx" ON "LlmInvocationUsageRecord"("outlineProjectId", "startedAt", "id");
