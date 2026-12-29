-- CreateTable
CREATE TABLE "BookAnalysisAppearanceScanJob" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "analysisId" TEXT NOT NULL,
    "characterId" TEXT NOT NULL,
    "targetPercent" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "error" TEXT,
    "heartbeatAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" DATETIME,
    "finishedAt" DATETIME,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "BookAnalysisAppearanceScanJob_analysisId_fkey" FOREIGN KEY ("analysisId") REFERENCES "BookAnalysis" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "BookAnalysisAppearanceScanJob_characterId_fkey" FOREIGN KEY ("characterId") REFERENCES "BookAnalysisCharacter" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "BookAnalysisAppearanceScanJob_analysisId_characterId_status_idx" ON "BookAnalysisAppearanceScanJob"("analysisId", "characterId", "status");

-- CreateIndex
CREATE INDEX "BookAnalysisAppearanceScanJob_status_heartbeatAt_idx" ON "BookAnalysisAppearanceScanJob"("status", "heartbeatAt");

-- CreateIndex
CREATE INDEX "BookAnalysisAppearanceScanJob_characterId_createdAt_idx" ON "BookAnalysisAppearanceScanJob"("characterId", "createdAt");
