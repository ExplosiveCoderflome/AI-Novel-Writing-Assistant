import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "../../../db/prisma";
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

/**
 * Re-verifies stored voice samples anchored to a chapter after prose edits or snapshot restore.
 * Invalidated attributed quotes (e.g., speaker swapped or line deleted/reverted) are immediately
 * dropped from stored evidence so stale quotes cannot leak into dialogue, prose generation, or audit.
 */
export async function reverifyChapterVoiceSamples(params: {
  novelId: string;
  chapterId: string;
  chapterContent: string | null | undefined;
  db?: Pick<PrismaClient | Prisma.TransactionClient, "characterMindSnapshot">;
}): Promise<{ checkedSnapshots: number; updatedSnapshots: number; droppedQuoteCount: number }> {
  const db = params.db ?? prisma;
  if (typeof db.characterMindSnapshot?.findMany !== "function") {
    return { checkedSnapshots: 0, updatedSnapshots: 0, droppedQuoteCount: 0 };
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

  let updatedSnapshots = 0;
  let droppedQuoteCount = 0;
  const now = new Date();

  for (const snapshot of snapshots) {
    const originalItems = parseJsonArray(snapshot.evidenceJson);
    if (originalItems.length === 0) continue;
    const verifiedItems = retainVerifiedRawMindEvidence(originalItems, {
      sourceChapterContent: params.chapterContent ?? "",
      sourceChapterHumanEditedAt: now,
      snapshotUpdatedAt: snapshot.updatedAt,
    });
    if (verifiedItems.length !== originalItems.length) {
      droppedQuoteCount += originalItems.length - verifiedItems.length;
      updatedSnapshots += 1;
      await db.characterMindSnapshot.update({
        where: { id: snapshot.id },
        data: {
          evidenceJson: JSON.stringify(verifiedItems),
        },
      });
    }
  }

  return {
    checkedSnapshots: snapshots.length,
    updatedSnapshots,
    droppedQuoteCount,
  };
}
