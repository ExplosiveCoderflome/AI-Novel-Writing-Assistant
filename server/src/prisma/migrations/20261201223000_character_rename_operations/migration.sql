CREATE TABLE "CharacterRenameOperation" (
 "id" TEXT NOT NULL PRIMARY KEY,
 "novelId" TEXT NOT NULL,
 "characterId" TEXT NOT NULL,
 "activeNovelId" TEXT,
 "requestId" TEXT NOT NULL,
 "requestHash" TEXT NOT NULL,
 "sourceFingerprint" TEXT,
 "mode" TEXT NOT NULL,
 "oldName" TEXT NOT NULL,
 "newName" TEXT NOT NULL,
 "oldAliasesJson" TEXT NOT NULL,
 "oldCharacterUpdatedAt" TIMESTAMP(3) NOT NULL,
 "metadataAppliedAt" TIMESTAMP(3),
 "effectiveFromChapterOrder" INTEGER,
 "status" TEXT NOT NULL DEFAULT 'preview',
 "selectionJson" TEXT NOT NULL DEFAULT '{}',
 "warningsJson" TEXT NOT NULL DEFAULT '[]',
 "leaseOwner" TEXT,
 "leaseExpiresAt" TIMESTAMP(3),
 "error" TEXT,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE UNIQUE INDEX "CharacterRenameOperation_activeNovelId_key" ON "CharacterRenameOperation"("activeNovelId");
CREATE UNIQUE INDEX "CharacterRenameOperation_novelId_requestId_key" ON "CharacterRenameOperation"("novelId", "requestId");
CREATE INDEX "CharacterRenameOperation_novelId_characterId_createdAt_idx" ON "CharacterRenameOperation"("novelId", "characterId", "createdAt");
CREATE TABLE "CharacterRenameItem" (
 "id" TEXT NOT NULL PRIMARY KEY,
 "operationId" TEXT NOT NULL,
 "model" TEXT NOT NULL,
 "entityId" TEXT NOT NULL,
 "field" TEXT NOT NULL,
 "category" TEXT NOT NULL,
 "title" TEXT NOT NULL,
 "chapterId" TEXT,
 "chapterOrder" INTEGER,
 "beforeText" TEXT NOT NULL,
 "afterText" TEXT,
 "appliedEntityId" TEXT,
 "expectedUpdatedAt" TIMESTAMP(3),
 "occurrencesJson" TEXT NOT NULL,
 "status" TEXT NOT NULL DEFAULT 'pending',
 "error" TEXT,
 "updatedAt" TIMESTAMP(3) NOT NULL,
 CONSTRAINT "CharacterRenameItem_operationId_fkey" FOREIGN KEY ("operationId") REFERENCES "CharacterRenameOperation" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "CharacterRenameItem_operationId_model_entityId_field_key" ON "CharacterRenameItem"("operationId", "model", "entityId", "field");
CREATE INDEX "CharacterRenameItem_operationId_status_id_idx" ON "CharacterRenameItem"("operationId", "status", "id");

ALTER TABLE "CharacterRenameOperation" ADD CONSTRAINT "CharacterRenameOperation_novelId_fkey" FOREIGN KEY ("novelId") REFERENCES "Novel"("id") ON DELETE CASCADE ON UPDATE CASCADE;
