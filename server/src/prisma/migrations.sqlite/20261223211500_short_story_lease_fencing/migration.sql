-- AlterTable
ALTER TABLE "CreationStudioConfirmation" ADD COLUMN "leaseToken" TEXT;
ALTER TABLE "CreationStudioConfirmation" ADD COLUMN "leaseExpiresAt" DATETIME;

-- AlterTable
ALTER TABLE "ShortStorySegment" ADD COLUMN "leaseToken" TEXT;
ALTER TABLE "ShortStorySegment" ADD COLUMN "leaseExpiresAt" DATETIME;
