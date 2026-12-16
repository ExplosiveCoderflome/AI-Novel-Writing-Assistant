import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "../../../db/prisma";
import { buildChapterArtifactContentHash } from "../runtime/artifactSync/contracts";
import { retainVerifiedRawMindEvidence } from "./voiceContext";

function parseJsonArray(raw: string | null | undefined): string[] {
  if (!raw?.trim()) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map((item) => String(item).trim()).filter(Boolean) : [];
  } catch {
    return [];
  }
}

async function isChapterContentStillMatching(
  db: Pick<PrismaClient | Prisma.TransactionClient, "chapter"> | undefined,
  chapterId: string,
  expectedHash: string,
): Promise<boolean> {
  if (!db || typeof db.chapter?.findUnique !== "function") {
    return true;
  }
  const liveChapter = await db.chapter.findUnique({
    where: { id: chapterId },
    select: { content: true },
  });
  if (!liveChapter) {
    return true;
  }
  return buildChapterArtifactContentHash(liveChapter.content ?? "") === expectedHash;
}

/**
 * Re-verifies stored voice samples anchored to a chapter after prose edits or snapshot restore.
 * Invalidated attributed quotes (e.g., speaker swapped or line deleted/reverted) are immediately
 * dropped from stored evidence so stale quotes cannot leak into dialogue, prose generation, or audit.
 *
 * When executed outside a caller-owned write transaction, every write atomically re-verifies the
 * live chapter contentHash and snapshot evidenceJson inside a transaction so an in-flight retry for
 * an older prose version can never delete or overwrite a newer version's valid voice evidence.
 */
export async function reverifyChapterVoiceSamples(params: {
  novelId: string;
  chapterId: string;
  chapterContent: string | null | undefined;
  db?: Pick<PrismaClient | Prisma.TransactionClient, "characterMindSnapshot">
    & Partial<Pick<PrismaClient | Prisma.TransactionClient, "chapter">>;
}): Promise<{ checkedSnapshots: number; updatedSnapshots: number; droppedQuoteCount: number; skippedStaleVersion?: boolean }> {
  const db = params.db ?? prisma;
  if (typeof db.characterMindSnapshot?.findMany !== "function") {
    return { checkedSnapshots: 0, updatedSnapshots: 0, droppedQuoteCount: 0 };
  }

  const expectedHash = buildChapterArtifactContentHash(params.chapterContent ?? "");
  const chapterDb = params.db
    ? (typeof params.db.chapter?.findUnique === "function" ? params.db as Pick<Prisma.TransactionClient, "chapter"> : undefined)
    : prisma;

  if (!(await isChapterContentStillMatching(chapterDb, params.chapterId, expectedHash))) {
    return { checkedSnapshots: 0, updatedSnapshots: 0, droppedQuoteCount: 0, skippedStaleVersion: true };
  }

  const snapshots = await db.characterMindSnapshot.findMany({
    where: {
      novelId: params.novelId,
      sourceChapterId: params.chapterId,
    },
    select: {
      id: true,
      evidenceJson: true,
      updatedAt: true,
    },
  });

  const now = new Date();
  const pendingUpdates: Array<{
    id: string;
    originalEvidenceJson: string;
    nextEvidenceJson: string;
    droppedCount: number;
  }> = [];

  for (const snapshot of snapshots) {
    const originalItems = parseJsonArray(snapshot.evidenceJson);
    if (originalItems.length === 0) continue;
    const verifiedItems = retainVerifiedRawMindEvidence(originalItems, {
      sourceChapterContent: params.chapterContent ?? "",
      sourceChapterHumanEditedAt: now,
      snapshotUpdatedAt: snapshot.updatedAt,
    });
    if (verifiedItems.length !== originalItems.length && typeof snapshot.evidenceJson === "string") {
      pendingUpdates.push({
        id: snapshot.id,
        originalEvidenceJson: snapshot.evidenceJson,
        nextEvidenceJson: JSON.stringify(verifiedItems),
        droppedCount: originalItems.length - verifiedItems.length,
      });
    }
  }

  if (pendingUpdates.length === 0) {
    return {
      checkedSnapshots: snapshots.length,
      updatedSnapshots: 0,
      droppedQuoteCount: 0,
    };
  }

  const applyUpdates = async (
    writeDb: Pick<PrismaClient | Prisma.TransactionClient, "characterMindSnapshot">
      & Partial<Pick<PrismaClient | Prisma.TransactionClient, "chapter">>,
  ): Promise<{ updatedSnapshots: number; droppedQuoteCount: number; skippedStaleVersion?: boolean }> => {
    if (typeof writeDb.chapter?.findUnique === "function") {
      const stillCurrent = await isChapterContentStillMatching(
        writeDb as Pick<Prisma.TransactionClient, "chapter">,
        params.chapterId,
        expectedHash,
      );
      if (!stillCurrent) {
        return { updatedSnapshots: 0, droppedQuoteCount: 0, skippedStaleVersion: true };
      }
    }

    let updatedSnapshots = 0;
    let droppedQuoteCount = 0;
    for (const item of pendingUpdates) {
      if (typeof writeDb.characterMindSnapshot.updateMany === "function") {
        const res = await writeDb.characterMindSnapshot.updateMany({
          where: {
            id: item.id,
            evidenceJson: item.originalEvidenceJson,
          },
          data: {
            evidenceJson: item.nextEvidenceJson,
          },
        });
        if (res.count > 0) {
          updatedSnapshots += 1;
          droppedQuoteCount += item.droppedCount;
        }
      } else {
        await writeDb.characterMindSnapshot.update({
          where: { id: item.id },
          data: {
            evidenceJson: item.nextEvidenceJson,
          },
        });
        updatedSnapshots += 1;
        droppedQuoteCount += item.droppedCount;
      }
    }
    return { updatedSnapshots, droppedQuoteCount };
  };

  if (!params.db && typeof prisma.$transaction === "function") {
    const txResult = await prisma.$transaction((tx) => applyUpdates(tx));
    return {
      checkedSnapshots: snapshots.length,
      updatedSnapshots: txResult.updatedSnapshots,
      droppedQuoteCount: txResult.droppedQuoteCount,
      ...(txResult.skippedStaleVersion ? { skippedStaleVersion: true } : {}),
    };
  }

  const directResult = await applyUpdates(db);
  return {
    checkedSnapshots: snapshots.length,
    updatedSnapshots: directResult.updatedSnapshots,
    droppedQuoteCount: directResult.droppedQuoteCount,
    ...(directResult.skippedStaleVersion ? { skippedStaleVersion: true } : {}),
  };
}
