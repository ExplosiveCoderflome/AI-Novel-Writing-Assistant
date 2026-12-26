-- CreateTable
CREATE TABLE "ManuscriptReviewTask" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "novelId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "sourcePage" TEXT NOT NULL DEFAULT 'studio',
    "manuscriptVersion" TEXT NOT NULL,
    "planFingerprint" TEXT NOT NULL,
    "modelKey" TEXT NOT NULL,
    "userRequest" TEXT,
    "planJson" TEXT,
    "targetChapterIdsJson" TEXT NOT NULL DEFAULT '[]',
    "summaryReportJson" TEXT,
    "dispositionsJson" TEXT NOT NULL DEFAULT '{}',
    "executionToken" TEXT,
    "runEpoch" INTEGER NOT NULL DEFAULT 1,
    "pendingManualRecovery" BOOLEAN NOT NULL DEFAULT false,
    "pauseReason" TEXT,
    "lastError" TEXT,
    "heartbeatAt" DATETIME,
    "startedAt" DATETIME,
    "finishedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "ManuscriptReviewTask_novelId_fkey" FOREIGN KEY ("novelId") REFERENCES "Novel" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ManuscriptReviewTaskChapter" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "taskId" TEXT NOT NULL,
    "novelId" TEXT NOT NULL,
    "chapterId" TEXT NOT NULL,
    "chapterOrder" INTEGER NOT NULL,
    "chapterTitle" TEXT NOT NULL,
    "sourceHash" TEXT NOT NULL,
    "cacheKey" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "reusedFromTaskId" TEXT,
    "resultJson" TEXT,
    "errorMessage" TEXT,
    "attemptCount" INTEGER NOT NULL DEFAULT 0,
    "checkedAt" DATETIME,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "ManuscriptReviewTaskChapter_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "ManuscriptReviewTask" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ManuscriptReviewTaskChapter_chapterId_fkey" FOREIGN KEY ("chapterId") REFERENCES "Chapter" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "BookLearningSession" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "novelId" TEXT NOT NULL,
    "sessionType" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'completed',
    "sourceType" TEXT,
    "sourceRefId" TEXT,
    "sourceTitle" TEXT,
    "fromChapterOrder" INTEGER NOT NULL,
    "toChapterOrder" INTEGER NOT NULL,
    "modelKey" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "requestJson" TEXT NOT NULL DEFAULT '{}',
    "resultJson" TEXT,
    "cancelledAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "BookLearningSession_novelId_fkey" FOREIGN KEY ("novelId") REFERENCES "Novel" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "BookLearningRetrospective" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "novelId" TEXT NOT NULL,
    "sessionId" TEXT,
    "chapterOrder" INTEGER,
    "keptWhat" TEXT NOT NULL,
    "whyChanged" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "outcomeSummary" TEXT NOT NULL,
    "lessonsJson" TEXT NOT NULL DEFAULT '[]',
    "promotedRuleIdsJson" TEXT NOT NULL DEFAULT '[]',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "BookLearningRetrospective_novelId_fkey" FOREIGN KEY ("novelId") REFERENCES "Novel" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "ManuscriptReviewTask_novelId_kind_createdAt_idx" ON "ManuscriptReviewTask"("novelId", "kind", "createdAt");

-- CreateIndex
CREATE INDEX "ManuscriptReviewTask_status_heartbeatAt_idx" ON "ManuscriptReviewTask"("status", "heartbeatAt");

-- CreateIndex
CREATE UNIQUE INDEX "ManuscriptReviewTaskChapter_taskId_chapterId_key" ON "ManuscriptReviewTaskChapter"("taskId", "chapterId");

-- CreateIndex
CREATE INDEX "ManuscriptReviewTaskChapter_novelId_cacheKey_status_idx" ON "ManuscriptReviewTaskChapter"("novelId", "cacheKey", "status");

-- CreateIndex
CREATE INDEX "ManuscriptReviewTaskChapter_chapterId_sourceHash_idx" ON "ManuscriptReviewTaskChapter"("chapterId", "sourceHash");

-- CreateIndex
CREATE INDEX "BookLearningSession_novelId_sessionType_createdAt_idx" ON "BookLearningSession"("novelId", "sessionType", "createdAt");

-- CreateIndex
CREATE INDEX "BookLearningRetrospective_novelId_createdAt_idx" ON "BookLearningRetrospective"("novelId", "createdAt");
