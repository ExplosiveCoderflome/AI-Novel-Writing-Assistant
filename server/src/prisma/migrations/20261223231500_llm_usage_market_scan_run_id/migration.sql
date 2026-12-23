-- AlterTable
ALTER TABLE "LlmInvocationUsageRecord" ADD COLUMN "marketScanRunId" TEXT;

-- CreateIndex
CREATE INDEX "LlmInvocationUsageRecord_marketScanRunId_startedAt_id_idx" ON "LlmInvocationUsageRecord"("marketScanRunId", "startedAt", "id");
