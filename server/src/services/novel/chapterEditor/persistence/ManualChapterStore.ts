import type { Chapter, Prisma } from "@prisma/client";
import { prisma } from "../../../../db/prisma";
import { lockNovelForCharacterEdit } from "../../characters/characterEditBoundary";
import { assertNoCharacterRename } from "../../../../modules/novel/characters/renaming";
import { rejectLegacyManuscriptWrite } from "../../../../modules/novel/manuscript/application/ManuscriptIsolation";
import { AppError } from "../../../../middleware/errorHandler";
import { queueManualChapterTimeline } from "../../../../modules/timeline";
import type { ChapterInput } from "../../novelCoreShared";
import type { ChapterLockInput, ManualChapterWrites } from "../application/ManualChapterService";
import { canRemoveManualChapter, planManualChapterUpdate } from "../domain/manualChapterPolicy";
import { nextProvenanceAfterUnlock } from "../domain/chapterProvenance";
import { buildChapterArtifactContentHash } from "../../runtime/artifactSync/ChapterArtifactContentVersion";
import { reverifyChapterVoiceSamples } from "../../characterDialogue/voiceReverification";
import { evaluateWriteGuard, summarizeWriteGuardOutcomes } from "../../writeGuard";
import { markSecondDraftChapterProposalsModifiedUnverifiedInTx } from "../../editing/SecondDraftSessionService";
import { MANUAL_CHAPTER_SYNC_TYPE, queueManualChapterSync } from "../synchronization/ManualChapterSyncStore";

type SavedBody = Pick<Chapter, "id" | "novelId" | "content" | "updatedAt">;

/** Explicit adoption workflows own their confirmation and preserve an existing human lock. */
export function saveManualChapterContent(tx: Prisma.TransactionClient, existing: SavedBody, content: string, renameOperationId?: string) {
  return writeChapterBody(tx, existing, content, { source: "adoption", renameOperationId });
}

async function writeChapterBody(
  tx: Prisma.TransactionClient,
  existing: SavedBody,
  content: string,
  request: { source: "editor" } | { source: "adoption"; renameOperationId?: string },
) {
  const renameOperationId = request.source === "adoption" ? request.renameOperationId : undefined;
  await lockNovelForCharacterEdit(tx, existing.novelId, renameOperationId);
  const changed = content !== existing.content;
  const preserveLock = changed && request.source === "adoption" && (await tx.chapter.findUnique({
    where: { id: existing.id }, select: { authorProvenance: true },
  }))?.authorProvenance === "human_locked";
  const now = new Date(Math.max(Date.now(), existing.updatedAt.getTime() + 1));
  const saved = await tx.chapter.update({
    where: {
      id: existing.id, novelId: existing.novelId, content: existing.content,
      // The initial read cannot see a lock acquired while the editor is saving.
      ...(changed && request.source === "editor" ? { authorProvenance: { not: "human_locked" } } : {}),
    },
    data: {
      content, updatedAt: now,
      ...(changed ? { humanEditedAt: now, authorProvenance: preserveLock ? "human_locked" : "human_edited" } : {}),
    },
  });
  if (changed) {
    await reverifyChapterVoiceSamples({ novelId: existing.novelId, chapterId: existing.id, chapterContent: content, db: tx });
    await queueManualChapterSync(tx, saved, renameOperationId);
    await queueManualChapterTimeline(tx, saved, renameOperationId);
    await markSecondDraftChapterProposalsModifiedUnverifiedInTx(tx, {
      novelId: existing.novelId,
      chapterId: existing.id,
      newContent: content,
    });
  }
  return saved;
}

/** Owns editor CAS and both durable synchronization obligations in one transaction. */
export class ManualChapterStore implements ManualChapterWrites {
  async createChapter(novelId: string, input: ChapterInput) {
    await rejectLegacyManuscriptWrite(prisma, novelId);
    const chapter = await prisma.$transaction(async (tx) => {
      await lockNovelForCharacterEdit(tx, novelId);
      const saved = await tx.chapter.create({
        data: {
          novelId,
          title: input.title,
          order: input.order,
          content: input.content ?? "",
          expectation: input.expectation,
          chapterStatus: input.chapterStatus,
          targetWordCount: input.targetWordCount ?? null,
          conflictLevel: input.conflictLevel ?? null,
          revealLevel: input.revealLevel ?? null,
          mustAvoid: input.mustAvoid ?? null,
          taskSheet: input.taskSheet ?? null,
          sceneCards: input.sceneCards ?? null,
          repairHistory: input.repairHistory ?? null,
          qualityScore: input.qualityScore ?? null,
          continuityScore: input.continuityScore ?? null,
          characterScore: input.characterScore ?? null,
          pacingScore: input.pacingScore ?? null,
          riskFlags: input.riskFlags ?? null,
          generationState: "planned",
          ...(input.content?.trim() ? { authorProvenance: "human_edited", humanEditedAt: new Date() } : {}),
        },
      });
      if (saved.content) {
        await queueManualChapterSync(tx, saved);
        await queueManualChapterTimeline(tx, saved);
      }
      return saved;
    });

    return chapter;
  }
  async updateChapter(novelId: string, chapterId: string, input: Partial<ChapterInput>) {
    await rejectLegacyManuscriptWrite(prisma, novelId);
    await assertNoCharacterRename(prisma, novelId);
    const exists = await prisma.chapter.findFirst({ where: { id: chapterId, novelId }, select: { id: true, novelId:true, content: true, updatedAt: true, authorProvenance: true } });
    if (!exists) {
      throw new AppError("章节不存在。", 404, { uiMessage: { key: "serviceErrors:chapterNotFound" } });
    }
    const currentContentHash = buildChapterArtifactContentHash(exists.content ?? "");
    const plan = planManualChapterUpdate({ ...exists, contentHash: currentContentHash }, input);
    if (plan.kind === "locked") {
      const outcome = evaluateWriteGuard({
        targetType: "chapter_prose",
        targetId: chapterId,
        field: "content",
        label: "章节正文",
        manualLock: true,
        manualLockReason: "本章已人工锁定，请先解除锁定后再修改正文。",
        currentValue: exists.content ?? "",
        nextValue: input.content,
        conflictMode: "conflict",
        canRegenerate: false,
      });
      throw new AppError("本章已人工锁定，请先解除锁定后再修改正文。", 409, {
        uiMessage: { key: "serviceErrors:thisChapterIsManuallyLockedUnlockItBeforeEditingThe" },
        writeGuardSummary: summarizeWriteGuardOutcomes("partial_rewrite", [outcome]),
      });
    }
    if (plan.kind === "stale") {
      const hasExpectedHash = Boolean(input.expectedContentHash?.trim());
      const outcome = evaluateWriteGuard({
        targetType: "chapter_prose",
        targetId: chapterId,
        field: "content",
        label: "章节正文",
        sourceVersion: hasExpectedHash ? input.expectedContentHash!.trim() : (input.expectedUpdatedAt ?? null),
        currentVersion: hasExpectedHash ? currentContentHash : exists.updatedAt.toISOString(),
        expectedValue: input.expectedContent ?? undefined,
        currentValue: exists.content ?? "",
        nextValue: typeof input.content === "string" ? input.content : undefined,
        conflictMode: "conflict",
        canRegenerate: true,
        normalizeWhitespace: false,
      });
      throw new AppError("本章保存版本已变化。请先查看新内容，再合并你的修改。", 409, {
        uiMessage: { key: "serviceErrors:theSavedChapterChangedReviewTheNewTextBeforeMerging" },
        writeGuardSummary: summarizeWriteGuardOutcomes("partial_rewrite", [outcome]),
      });
    }

    const chapter = await prisma.$transaction(async (tx) => {
      if (plan.kind === "body") return writeChapterBody(tx, exists, plan.content, { source: "editor" });
      await lockNovelForCharacterEdit(tx, novelId);
      const changed = typeof input.content === "string" && input.content !== exists.content;
      const now = new Date(Math.max(Date.now(), exists.updatedAt.getTime() + 1));
      const saved = await tx.chapter.update({
        where: {
          id: chapterId, novelId, updatedAt: exists.updatedAt,
          ...(changed ? { authorProvenance: { not: "human_locked" } } : {}),
        },
        data: {
          updatedAt: now,
          title: input.title,
          order: input.order,
          content: input.content,
          expectation: input.expectation,
          chapterStatus: input.chapterStatus,
          targetWordCount: input.targetWordCount,
          conflictLevel: input.conflictLevel,
          revealLevel: input.revealLevel,
          mustAvoid: input.mustAvoid,
          taskSheet: input.taskSheet,
          sceneCards: input.sceneCards,
          repairHistory: input.repairHistory,
          qualityScore: input.qualityScore,
          continuityScore: input.continuityScore,
          characterScore: input.characterScore,
          pacingScore: input.pacingScore,
          riskFlags: input.riskFlags,
          ...(changed ? { authorProvenance: "human_edited", humanEditedAt: now } : {}),
        },
      });
      if (changed && typeof input.content === "string") {
        await reverifyChapterVoiceSamples({ novelId, chapterId, chapterContent: input.content, db: tx });
        await queueManualChapterSync(tx, saved);
        await queueManualChapterTimeline(tx, saved);
        await markSecondDraftChapterProposalsModifiedUnverifiedInTx(tx, {
          novelId,
          chapterId,
          newContent: input.content,
        });
      }
      return saved;
    }).catch((error: unknown) => {
      if (error && typeof error === "object" && "code" in error && error.code === "P2025") {
        throw new AppError("本章保存版本已变化。请先查看新内容，再合并你的修改。", 409, { uiMessage: { key: "serviceErrors:theSavedChapterChangedReviewTheNewTextBeforeMerging" } });
      }
      throw error;
    });

    return chapter;
  }
  async deleteChapter(novelId: string, chapterId: string) {
    await rejectLegacyManuscriptWrite(prisma, novelId);
    const chapter = await prisma.chapter.findFirst({
      where: { id: chapterId, novelId },
      select: {
        id: true,
        content: true,
        generationState: true,
        chapterStatus: true,
        expectation: true,
        taskSheet: true,
        sceneCards: true,
        repairHistory: true,
        riskFlags: true,
      },
    });
    if (!chapter) {
      throw new AppError("章节不存在。", 404, { uiMessage: { key: "serviceErrors:chapterNotFound" } });
    }
    if (!canRemoveManualChapter(chapter)) {
      throw new AppError("只能移除尚未进入写作或规划流程的空白手动章节。", 409, {
        uiMessage: { key: "serviceErrors:onlyBlankManualChaptersCanBeRemoved" },
      });
    }
    const deleted = await prisma.chapter.deleteMany({ where: {
      id: chapterId,
      novelId,
      generationState: chapter.generationState,
      chapterStatus: chapter.chapterStatus,
      content: chapter.content,
      expectation: chapter.expectation,
      taskSheet: chapter.taskSheet,
      sceneCards: chapter.sceneCards,
      repairHistory: chapter.repairHistory,
      riskFlags: chapter.riskFlags,
    } });
    if (deleted.count === 0) {
      throw new AppError("本章内容或状态已变化，请刷新后再操作。", 409, { uiMessage: { key: "serviceErrors:theChapterContentOrStatusChangedRefreshBeforeContinuing" } });
    }
  }

  async setChapterProvenance(novelId: string, chapterId: string, input: ChapterLockInput) {
    await rejectLegacyManuscriptWrite(prisma, novelId);
    const exists = await prisma.chapter.findFirst({
      where: { id: chapterId, novelId },
      select: {
        id: true,
        novelId: true,
        content: true,
        updatedAt: true,
        authorProvenance: true,
        humanEditedAt: true,
        artifactSyncCheckpoints: {
          where: { artifactType: MANUAL_CHAPTER_SYNC_TYPE },
          select: { artifactType: true, contentHash: true },
        },
      },
    });
    if (!exists) {
      throw new AppError("章节不存在。", 404, { uiMessage: { key: "serviceErrors:chapterNotFound" } });
    }
    const expectedHash = input.expectedContentHash?.trim() || "";
    const hasContentBaseline = Boolean(expectedHash) || input.expectedContent !== undefined;
    if (hasContentBaseline) {
      if (expectedHash && expectedHash !== buildChapterArtifactContentHash(exists.content ?? "")) {
        throw new AppError("本章保存版本已变化。请先查看新内容，再调整锁定状态。", 409, { uiMessage: { key: "serviceErrors:theSavedChapterChangedReviewTheNewTextBeforeChanging" } });
      }
      if (input.expectedContent !== undefined) {
        const normalize = (text: string | null) => (text ?? "").replace(/\r\n?/g, "\n");
        if (normalize(exists.content) !== normalize(input.expectedContent)) {
          throw new AppError("本章保存版本已变化。请先查看新内容，再调整锁定状态。", 409, { uiMessage: { key: "serviceErrors:theSavedChapterChangedReviewTheNewTextBeforeChanging" } });
        }
      }
    } else if (input.expectedUpdatedAt && exists.updatedAt.getTime() !== new Date(input.expectedUpdatedAt).getTime()) {
      throw new AppError("本章保存版本已变化。请先查看新内容，再调整锁定状态。", 409, { uiMessage: { key: "serviceErrors:theSavedChapterChangedReviewTheNewTextBeforeChanging" } });
    }
    const nextProvenance = input.locked ? "human_locked" : nextProvenanceAfterUnlock(exists);
    if (exists.authorProvenance === nextProvenance) {
      return prisma.chapter.findUniqueOrThrow({ where: { id: chapterId } });
    }
    const updated = await prisma.chapter.updateMany({
      where: hasContentBaseline
        ? { id: chapterId, novelId, content: exists.content, authorProvenance: exists.authorProvenance }
        : { id: chapterId, novelId, updatedAt: exists.updatedAt },
      data: {
        authorProvenance: nextProvenance,
        updatedAt: new Date(Math.max(Date.now(), exists.updatedAt.getTime() + 1)),
      },
    });
    if (updated.count === 0) {
      throw new AppError("本章保存版本已变化。请先查看新内容，再调整锁定状态。", 409, { uiMessage: { key: "serviceErrors:theSavedChapterChangedReviewTheNewTextBeforeChanging" } });
    }
    return prisma.chapter.findUniqueOrThrow({ where: { id: chapterId } });
  }
}
