ALTER TABLE "BookAnalysis" ADD COLUMN "reservationEpoch" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "KnowledgeDocumentVersion" ADD COLUMN "splitOwner" TEXT;
ALTER TABLE "KnowledgeDocumentVersion" ADD COLUMN "splitExpiresAt" DATETIME;
CREATE TABLE "BookAnalysisReservation" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "analysisId" TEXT NOT NULL REFERENCES "BookAnalysis"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "epoch" INTEGER,
    "tokens" INTEGER NOT NULL,
    "heartbeatAt" DATETIME NOT NULL
);
CREATE INDEX "BookAnalysisReservation_analysisId_heartbeatAt_idx" ON "BookAnalysisReservation"("analysisId", "heartbeatAt");
