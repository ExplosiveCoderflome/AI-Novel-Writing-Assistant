-- AlterTable
ALTER TABLE "CreationStudioConfirmation" ADD COLUMN "leaseToken" TEXT,
ADD COLUMN "leaseExpiresAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "ShortStorySegment" ADD COLUMN "leaseToken" TEXT,
ADD COLUMN "leaseExpiresAt" TIMESTAMP(3);
