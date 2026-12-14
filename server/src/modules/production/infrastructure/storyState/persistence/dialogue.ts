import { upsertChapterInfluenceResolutionPayload } from "../../../../../services/novel/characterDialogue/influenceMetadata";
import { buildChapterArtifactContentHash } from "../../../../../services/novel/runtime/artifactSync/ChapterArtifactContentVersion";
import { compact, type ConsumerWriter } from "./types";

export const writeDialogue: ConsumerWriter = async ({ tx, context, output }) => {
  const { novelId, chapterId, order } = context.run.progress.unit;
  const contentHash = buildChapterArtifactContentHash(context.content ?? "");
  const expired = await tx.characterDialogueInfluence.updateMany({ where: { novelId, status: "active", targetEndChapterOrder: { lt: order } }, data: { status: "expired" } });
  let count = 0;
  for (const update of output.characterDialogueInfluenceResolutions) {
    if (update.status === "defer") {
      if (update.unappliedReason?.trim()) {
        const current = await tx.characterDialogueInfluence.findFirst({
          where: { id: update.influenceId, novelId, status: "active", targetStartChapterOrder: { lte: order }, targetEndChapterOrder: { gte: order } },
          select: { id: true, resolutionEvidenceJson: true },
        });
        if (current) {
          await tx.characterDialogueInfluence.updateMany({
            where: { id: current.id, novelId, status: "active" },
            data: {
              resolutionEvidenceJson: upsertChapterInfluenceResolutionPayload(current.resolutionEvidenceJson, {
                chapterId,
                chapterOrder: order,
                contentHash,
                status: "defer",
                quotes: [],
                unappliedReason: update.unappliedReason.trim(),
              }),
            },
          });
        }
      }
      continue;
    }
    if (update.status !== "applied" || !update.evidence.some(evidence => compact(context.content).includes(compact(evidence)))) continue;
    const current = await tx.characterDialogueInfluence.findFirst({
      where: { id: update.influenceId, novelId, status: "active", targetStartChapterOrder: { lte: order }, targetEndChapterOrder: { gte: order } },
      select: { id: true, resolutionEvidenceJson: true },
    });
    if (!current) continue;
    const changed = await tx.characterDialogueInfluence.updateMany({
      where: { id: current.id, novelId, status: "active", targetStartChapterOrder: { lte: order }, targetEndChapterOrder: { gte: order } },
      data: {
        status: "applied",
        appliedAt: new Date(),
        resolvedChapterId: chapterId,
        resolutionEvidenceJson: upsertChapterInfluenceResolutionPayload(current.resolutionEvidenceJson, {
          chapterId,
          chapterOrder: order,
          contentHash,
          status: "applied",
          quotes: [...new Set(update.evidence)].slice(0, 3),
        }),
      },
    });
    count += changed.count;
  }
  return { characterDialogueInfluenceExpiredCount: expired.count, characterDialogueInfluenceAppliedCount: count };
};
