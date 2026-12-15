import type { VolumePlan, VolumePlanDocument, WritingLanguage } from "@ai-novel/shared/types/novel";
import type { WriteGuardItemOutcome, WriteGuardSummary } from "@ai-novel/shared/types/writeGuard";
import { evaluateWriteGuard, summarizeWriteGuardOutcomes } from "../../writeGuard";
import { runStructuredPrompt } from "../../../../prompting/core/promptRunner";
import { resolveNovelWritingLanguage } from "../../../../prompting/execution/writingLanguage";
import { chapterTitlePolishPrompt } from "../../../../prompting/prompts/novel/volume/chapterTitlePolish.prompt";
import { assessChapterTitleDiversity, normalizeChapterTitle } from "../chapterTitleDiversity";
import type { VolumeGenerateOptions } from "../volumeModels";

export interface PolishChapterTitlesNovelMeta {
  title: string;
  genreName?: string | null;
  styleTone?: string | null;
}

export interface PolishVolumeChapterTitlesOptions extends VolumeGenerateOptions {
  novelMeta?: PolishChapterTitlesNovelMeta;
  targetChapterOrders?: number[];
  draftedChapterIds?: ReadonlySet<string>;
  preservedChapterPlanIds?: ReadonlySet<string>;
  nonBlocking?: boolean;
}

export interface PolishVolumeChapterTitlesResult {
  document: VolumePlanDocument;
  evaluatedCount: number;
  polishedCount: number;
  updatedOrders: number[];
}

export type PolishChapterTitleSkipReason =
  | "version_switched"
  | "volume_missing"
  | "chapter_missing"
  | "modified_concurrently"
  | "summary_modified_concurrently"
  | "preserved"
  | "drafted_concurrently"
  | "chapter_title_modified_concurrently"
  | "duplicate_title"
  | "diversity_gate_reverted";

export interface PolishChapterTitleSkipDetail {
  chapterOrder: number;
  planId: string;
  reason: PolishChapterTitleSkipReason;
}

export interface ChapterTitlePolishPatch {
  planId: string;
  chapterOrder: number;
  originalTitle: string;
  originalSummary: string;
  nextTitle: string;
}

export interface AppliedChapterTitlePolishPatch extends ChapterTitlePolishPatch {
  linkedChapterId: string | null;
  linkedChapterOriginalTitle: string | null;
}

export interface LinkedChapterSnapshot {
  id: string;
  order: number;
  title: string;
  content: string | null;
}

function normalizeDedupKey(title: string, writingLanguage?: WritingLanguage): string {
  return normalizeChapterTitle(title, writingLanguage).toLowerCase();
}

function addTitleOwner(
  owners: Map<string, Set<string>>,
  title: string,
  owner: string,
  writingLanguage?: WritingLanguage,
): void {
  const key = normalizeDedupKey(title, writingLanguage);
  if (!key) return;
  const set = owners.get(key) ?? new Set<string>();
  set.add(owner);
  owners.set(key, set);
}

function removeTitleOwner(
  owners: Map<string, Set<string>>,
  title: string,
  owner: string,
  writingLanguage?: WritingLanguage,
): void {
  const key = normalizeDedupKey(title, writingLanguage);
  if (!key) return;
  const set = owners.get(key);
  if (!set) return;
  set.delete(owner);
  if (set.size === 0) {
    owners.delete(key);
  }
}

function hasOtherTitleOwner(
  owners: Map<string, Set<string>>,
  title: string,
  owner: string,
  writingLanguage?: WritingLanguage,
): boolean {
  const key = normalizeDedupKey(title, writingLanguage);
  if (!key) return false;
  const set = owners.get(key);
  if (!set || set.size === 0) return false;
  for (const existingOwner of set) {
    if (existingOwner !== owner) {
      return true;
    }
  }
  return false;
}

export async function polishVolumeChapterTitles(
  document: VolumePlanDocument,
  volume: VolumePlan,
  options: PolishVolumeChapterTitlesOptions,
): Promise<PolishVolumeChapterTitlesResult> {
  const writingLanguage = await resolveNovelWritingLanguage({
    novelId: document.novelId,
    taskId: options.taskId,
    writingLanguage: options.writingLanguage,
  });
  const chapters = [...volume.chapters].sort((a, b) => a.chapterOrder - b.chapterOrder);
  const targetOrderSet = options.targetChapterOrders?.length
    ? new Set(options.targetChapterOrders)
    : null;
  const targets = chapters.filter((chapter) => {
    const hasDraftedProse = options.draftedChapterIds
      ? Boolean(chapter.chapterId && options.draftedChapterIds.has(chapter.chapterId))
      : Boolean(chapter.chapterId);
    const hasPreservedTitle = Boolean(options.preservedChapterPlanIds?.has(chapter.id));
    return !hasDraftedProse && !hasPreservedTitle && (!targetOrderSet || targetOrderSet.has(chapter.chapterOrder));
  });
  if (targets.length === 0) {
    return {
      document,
      evaluatedCount: 0,
      polishedCount: 0,
      updatedOrders: [],
    };
  }

  const allBookTitles = new Set(
    document.volumes
      .flatMap(item => item.chapters)
      .filter(chapter => !targets.some(target => target.volumeId === chapter.volumeId && target.chapterOrder === chapter.chapterOrder))
      .map(chapter => chapter.title.trim())
      .filter(Boolean),
  );

  const replacements = new Map<number, string>();
  const updatedOrders: number[] = [];

  try {
    for (let offset = 0; offset < targets.length; offset += 16) {
      const batch = targets.slice(offset, offset + 16);
      const batchOrderSet = new Set(batch.map(chapter => chapter.chapterOrder));
      const allReservedTitles = Array.from(new Set([
        ...allBookTitles,
        ...chapters
          .filter(chapter => !batchOrderSet.has(chapter.chapterOrder))
          .map(chapter => (replacements.get(chapter.chapterOrder) ?? chapter.title).trim())
          .filter(Boolean),
      ]));
      const reservedTitles = allReservedTitles.slice(0, 120);

      const { output } = await runStructuredPrompt({
        asset: chapterTitlePolishPrompt,
        promptInput: {
          novelTitle: options.novelMeta?.title || volume.title,
          genreName: options.novelMeta?.genreName ?? null,
          styleTone: options.novelMeta?.styleTone ?? null,
          volumeTitle: volume.title,
          guidance: options.guidance?.trim() || null,
          chapters: batch.map(({ chapterOrder, title, summary }) => ({
            chapterOrder,
            title,
            summary,
          })),
          reservedTitles,
        },
        options: {
          writingLanguage,
          provider: options.provider,
          model: options.model,
          temperature: options.temperature ?? 0.6,
          automaticMaxTokens: 500 + batch.length * 100,
          novelId: document.novelId,
          volumeId: volume.id,
          taskId: options.taskId,
          stage: "structured_outline",
          itemKey: "chapter_title_polish",
          scope: "chapter_list",
          entrypoint: options.entrypoint,
          signal: options.signal,
        },
      });

      const titleOwners = new Map<string, Set<string>>();
      for (const title of allReservedTitles) {
        addTitleOwner(titleOwners, title, "reserved", writingLanguage);
      }
      const originalByOrder = new Map<number, string>();
      for (const chapter of batch) {
        const originalTitle = chapter.title.trim();
        originalByOrder.set(chapter.chapterOrder, originalTitle);
        addTitleOwner(titleOwners, originalTitle, `order:${chapter.chapterOrder}`, writingLanguage);
      }
      const expectedOrders = new Set(batchOrderSet);

      for (const item of output.chapters) {
        if (!expectedOrders.delete(item.chapterOrder)) {
          continue;
        }
        const owner = `order:${item.chapterOrder}`;
        const originalTitle = originalByOrder.get(item.chapterOrder) ?? "";
        const nextTitle = item.title.trim();
        if (!item.needsPolish || !nextTitle || nextTitle === originalTitle) {
          continue;
        }
        if (hasOtherTitleOwner(titleOwners, nextTitle, owner, writingLanguage)) {
          continue;
        }
        const singleTitleAssessment = assessChapterTitleDiversity([nextTitle], writingLanguage);
        if (singleTitleAssessment?.severity === "blocking") {
          continue;
        }
        removeTitleOwner(titleOwners, originalTitle, owner, writingLanguage);
        addTitleOwner(titleOwners, nextTitle, owner, writingLanguage);
        replacements.set(item.chapterOrder, nextTitle);
        updatedOrders.push(item.chapterOrder);
      }
    }
  } catch (error) {
    if (options.nonBlocking) {
      console.warn("[volume.chapter_title_polish] Optional chapter title polish skipped due to error", {
        novelId: document.novelId,
        volumeId: volume.id,
        error: error instanceof Error ? error.message : String(error),
      });
      return {
        document,
        evaluatedCount: targets.length,
        polishedCount: 0,
        updatedOrders: [],
      };
    }
    throw error;
  }

  // Ensure accepted polished titles never push the whole volume into a blocking or severe gate failure.
  while (replacements.size > 0) {
    const candidateTitles = chapters.map(
      (chapter) => replacements.get(chapter.chapterOrder) ?? chapter.title,
    );
    const assessment = assessChapterTitleDiversity(candidateTitles, writingLanguage);
    if (!assessment || (assessment.severity !== "blocking" && assessment.severity !== "severe")) {
      break;
    }
    const offendingSet = new Set(assessment.offendingTitles);
    let revertedOrder: number | null = null;
    for (let idx = updatedOrders.length - 1; idx >= 0; idx -= 1) {
      const order = updatedOrders[idx];
      const replacedTitle = replacements.get(order);
      if (replacedTitle && offendingSet.has(replacedTitle)) {
        revertedOrder = order;
        updatedOrders.splice(idx, 1);
        replacements.delete(order);
        break;
      }
    }
    if (revertedOrder === null) {
      break;
    }
  }

  if (replacements.size === 0) {
    return {
      document,
      evaluatedCount: targets.length,
      polishedCount: 0,
      updatedOrders: [],
    };
  }

  const nextDocument: VolumePlanDocument = {
    ...document,
    volumes: document.volumes.map(item => (item.id === volume.id
      ? {
        ...item,
        chapters: item.chapters.map(chapter => (replacements.has(chapter.chapterOrder)
          ? { ...chapter, title: replacements.get(chapter.chapterOrder)! }
          : chapter)),
      }
      : item)),
  };

  return {
    document: nextDocument,
    evaluatedCount: targets.length,
    polishedCount: replacements.size,
    updatedOrders: updatedOrders.sort((a, b) => a - b),
  };
}

export function applyChapterTitlePatchesToLatestWorkspace(params: {
  latestWorkspace: VolumePlanDocument;
  volumeId: string;
  patches: readonly ChapterTitlePolishPatch[];
  latestDraftedChapterIds: ReadonlySet<string>;
  latestDraftedChapterOrders: ReadonlySet<number>;
  latestPreservedPlanIds: ReadonlySet<string>;
  latestChaptersById: ReadonlyMap<string, LinkedChapterSnapshot>;
  latestChaptersByOrder: ReadonlyMap<number, LinkedChapterSnapshot>;
  sourceVersionId?: string | null;
  currentVersionId?: string | null;
  writingLanguage?: WritingLanguage;
}): {
  workspace: VolumePlanDocument;
  appliedPatches: AppliedChapterTitlePolishPatch[];
  skippedOrders: PolishChapterTitleSkipDetail[];
  writeGuardSummary: WriteGuardSummary;
} {
  const {
    latestWorkspace,
    volumeId,
    patches,
    latestDraftedChapterIds,
    latestDraftedChapterOrders,
    latestPreservedPlanIds,
    latestChaptersById,
    latestChaptersByOrder,
    sourceVersionId,
    currentVersionId,
    writingLanguage,
  } = params;

  const skippedOrders: PolishChapterTitleSkipDetail[] = [];
  const guardOutcomes: WriteGuardItemOutcome[] = [];
  const latestVolume = latestWorkspace.volumes.find((item) => item.id === volumeId);
  if (!latestVolume) {
    for (const patch of patches) {
      skippedOrders.push({
        chapterOrder: patch.chapterOrder,
        planId: patch.planId,
        reason: "volume_missing",
      });
      guardOutcomes.push(evaluateWriteGuard({
        targetType: "chapter_plan",
        targetId: patch.planId,
        field: "title",
        label: `第 ${patch.chapterOrder} 章标题`,
        sourceVersion: sourceVersionId,
        currentVersion: currentVersionId,
        expectedValue: patch.originalTitle,
        nextValue: patch.nextTitle,
        targetMissing: true,
        canRegenerate: false,
      }));
    }
    return {
      workspace: latestWorkspace,
      appliedPatches: [],
      skippedOrders,
      writeGuardSummary: summarizeWriteGuardOutcomes("title_polish", guardOutcomes),
    };
  }

  const titleOwners = new Map<string, Set<string>>();
  for (const volume of latestWorkspace.volumes) {
    for (const chapter of volume.chapters) {
      addTitleOwner(titleOwners, chapter.title, `plan:${chapter.id}`, writingLanguage);
    }
  }

  const latestByPlanId = new Map(latestVolume.chapters.map((chapter) => [chapter.id, chapter]));
  const accepted: AppliedChapterTitlePolishPatch[] = [];
  const acceptedOutcomeIndexByPlanId = new Map<string, number>();

  for (const patch of patches) {
    const latestChapter = latestByPlanId.get(patch.planId);
    const label = `第 ${latestChapter?.chapterOrder ?? patch.chapterOrder} 章标题`;
    if (!latestChapter) {
      skippedOrders.push({
        chapterOrder: patch.chapterOrder,
        planId: patch.planId,
        reason: "chapter_missing",
      });
      guardOutcomes.push(evaluateWriteGuard({
        targetType: "chapter_plan",
        targetId: patch.planId,
        field: "title",
        label,
        sourceVersion: sourceVersionId,
        currentVersion: currentVersionId,
        expectedValue: patch.originalTitle,
        nextValue: patch.nextTitle,
        targetMissing: true,
        canRegenerate: false,
      }));
      continue;
    }

    const linkedRow = (latestChapter.chapterId ? latestChaptersById.get(latestChapter.chapterId) : undefined)
      ?? latestChaptersByOrder.get(latestChapter.chapterOrder)
      ?? null;
    const isDrafted = Boolean(
      (latestChapter.chapterId && latestDraftedChapterIds.has(latestChapter.chapterId))
      || latestDraftedChapterOrders.has(latestChapter.chapterOrder)
      || (linkedRow?.content?.trim()),
    );
    const titleModifiedConcurrently = latestChapter.title.trim() !== patch.originalTitle.trim();
    const summaryModifiedConcurrently = (latestChapter.summary ?? "").trim() !== patch.originalSummary.trim();
    const isPreserved = latestPreservedPlanIds.has(latestChapter.id);
    const linkedTitleModified = Boolean(linkedRow && linkedRow.title.trim() !== patch.originalTitle.trim());
    const owner = `plan:${latestChapter.id}`;
    const isDuplicateTitle = hasOtherTitleOwner(titleOwners, patch.nextTitle, owner, writingLanguage);
    const singleAssessment = assessChapterTitleDiversity([patch.nextTitle], writingLanguage);
    const isBlockingDiversity = singleAssessment?.severity === "blocking";

    // Preserve exact legacy skip priority while evaluating through the shared write guard.
    let skipReason: PolishChapterTitleSkipReason | null = null;
    let outcome: WriteGuardItemOutcome;
    if (titleModifiedConcurrently) {
      skipReason = "modified_concurrently";
      outcome = evaluateWriteGuard({
        targetType: "chapter_plan",
        targetId: latestChapter.id,
        field: "title",
        label,
        sourceVersion: sourceVersionId,
        currentVersion: currentVersionId,
        expectedValue: patch.originalTitle,
        currentValue: latestChapter.title,
        nextValue: patch.nextTitle,
        canRegenerate: true,
      });
    } else if (summaryModifiedConcurrently) {
      skipReason = "summary_modified_concurrently";
      outcome = evaluateWriteGuard({
        targetType: "chapter_plan",
        targetId: latestChapter.id,
        field: "title",
        label,
        sourceVersion: sourceVersionId,
        currentVersion: currentVersionId,
        expectedValue: patch.originalTitle,
        currentValue: latestChapter.title,
        nextValue: patch.nextTitle,
        relatedContextChanged: true,
        relatedContextReason: `「${label}」的章节摘要在润色期间已有新修改，已保留当前标题。`,
        canRegenerate: true,
      });
    } else if (isPreserved) {
      skipReason = "preserved";
      outcome = evaluateWriteGuard({
        targetType: "chapter_plan",
        targetId: latestChapter.id,
        field: "title",
        label,
        sourceVersion: sourceVersionId,
        currentVersion: currentVersionId,
        expectedValue: patch.originalTitle,
        currentValue: latestChapter.title,
        nextValue: patch.nextTitle,
        manualLock: true,
        manualLockReason: `「${label}」已设为大纲保留字段，已自动保留作者标题。`,
        canRegenerate: false,
      });
    } else if (isDrafted) {
      skipReason = "drafted_concurrently";
      outcome = evaluateWriteGuard({
        targetType: "chapter_plan",
        targetId: latestChapter.id,
        field: "title",
        label,
        sourceVersion: sourceVersionId,
        currentVersion: currentVersionId,
        expectedValue: patch.originalTitle,
        currentValue: latestChapter.title,
        nextValue: patch.nextTitle,
        proseProtected: true,
        canRegenerate: false,
      });
    } else if (linkedTitleModified) {
      skipReason = "chapter_title_modified_concurrently";
      outcome = evaluateWriteGuard({
        targetType: "chapter_plan",
        targetId: latestChapter.id,
        field: "title",
        label,
        sourceVersion: sourceVersionId,
        currentVersion: currentVersionId,
        expectedValue: patch.originalTitle,
        currentValue: linkedRow!.title,
        nextValue: patch.nextTitle,
        canRegenerate: true,
      });
    } else if (isDuplicateTitle) {
      skipReason = "duplicate_title";
      outcome = evaluateWriteGuard({
        targetType: "chapter_plan",
        targetId: latestChapter.id,
        field: "title",
        label,
        sourceVersion: sourceVersionId,
        currentVersion: currentVersionId,
        expectedValue: patch.originalTitle,
        currentValue: latestChapter.title,
        nextValue: patch.nextTitle,
        duplicateOrNoop: true,
        duplicateOrNoopReason: `候选标题「${patch.nextTitle}」与全书其他章节重名，已保留原标题。`,
        canRegenerate: true,
      });
    } else if (isBlockingDiversity) {
      skipReason = "diversity_gate_reverted";
      outcome = evaluateWriteGuard({
        targetType: "chapter_plan",
        targetId: latestChapter.id,
        field: "title",
        label,
        sourceVersion: sourceVersionId,
        currentVersion: currentVersionId,
        expectedValue: patch.originalTitle,
        currentValue: latestChapter.title,
        nextValue: patch.nextTitle,
        policyRejected: true,
        policyRejectedReason: `候选标题「${patch.nextTitle}」未通过章名多样性检查，已保留原标题。`,
        canRegenerate: true,
      });
    } else {
      outcome = evaluateWriteGuard({
        targetType: "chapter_plan",
        targetId: latestChapter.id,
        field: "title",
        label,
        sourceVersion: sourceVersionId,
        currentVersion: currentVersionId,
        expectedValue: patch.originalTitle,
        currentValue: latestChapter.title,
        nextValue: patch.nextTitle,
      });
    }

    if (skipReason || outcome.decision !== "apply") {
      skippedOrders.push({
        chapterOrder: latestChapter.chapterOrder,
        planId: latestChapter.id,
        reason: skipReason ?? "modified_concurrently",
      });
      guardOutcomes.push(outcome);
      continue;
    }

    removeTitleOwner(titleOwners, latestChapter.title, owner, writingLanguage);
    addTitleOwner(titleOwners, patch.nextTitle, owner, writingLanguage);
    acceptedOutcomeIndexByPlanId.set(latestChapter.id, guardOutcomes.length);
    guardOutcomes.push(outcome);
    accepted.push({
      planId: latestChapter.id,
      chapterOrder: latestChapter.chapterOrder,
      originalTitle: latestChapter.title,
      originalSummary: patch.originalSummary,
      nextTitle: patch.nextTitle,
      linkedChapterId: linkedRow?.id ?? null,
      linkedChapterOriginalTitle: linkedRow?.title ?? null,
    });
  }

  const sortedLatestChapters = [...latestVolume.chapters].sort((a, b) => a.chapterOrder - b.chapterOrder);
  while (accepted.length > 0) {
    const acceptedByPlanId = new Map(accepted.map((item) => [item.planId, item.nextTitle]));
    const candidateTitles = sortedLatestChapters.map(
      (chapter) => acceptedByPlanId.get(chapter.id) ?? chapter.title,
    );
    const assessment = assessChapterTitleDiversity(candidateTitles, writingLanguage);
    if (!assessment || (assessment.severity !== "blocking" && assessment.severity !== "severe")) {
      break;
    }
    const offendingSet = new Set(assessment.offendingTitles);
    let revertedIdx = -1;
    for (let idx = accepted.length - 1; idx >= 0; idx -= 1) {
      if (offendingSet.has(accepted[idx].nextTitle)) {
        revertedIdx = idx;
        break;
      }
    }
    if (revertedIdx < 0) {
      break;
    }
    const [reverted] = accepted.splice(revertedIdx, 1);
    skippedOrders.push({
      chapterOrder: reverted.chapterOrder,
      planId: reverted.planId,
      reason: "diversity_gate_reverted",
    });
    const outcomeIdx = acceptedOutcomeIndexByPlanId.get(reverted.planId);
    if (outcomeIdx !== undefined) {
      guardOutcomes[outcomeIdx] = evaluateWriteGuard({
        targetType: "chapter_plan",
        targetId: reverted.planId,
        field: "title",
        label: `第 ${reverted.chapterOrder} 章标题`,
        sourceVersion: sourceVersionId,
        currentVersion: currentVersionId,
        expectedValue: reverted.originalTitle,
        currentValue: reverted.originalTitle,
        nextValue: reverted.nextTitle,
        policyRejected: true,
        policyRejectedReason: `候选标题「${reverted.nextTitle}」会导致卷内章名句式重复，已保留原标题。`,
        canRegenerate: true,
      });
    }
  }

  const writeGuardSummary = summarizeWriteGuardOutcomes("title_polish", guardOutcomes);

  if (accepted.length === 0) {
    return {
      workspace: latestWorkspace,
      appliedPatches: [],
      skippedOrders: skippedOrders.sort((a, b) => a.chapterOrder - b.chapterOrder),
      writeGuardSummary,
    };
  }

  const titleByPlanId = new Map(accepted.map((item) => [item.planId, item.nextTitle]));
  const nextWorkspace: VolumePlanDocument = {
    ...latestWorkspace,
    volumes: latestWorkspace.volumes.map((item) => (item.id === volumeId
      ? {
        ...item,
        chapters: item.chapters.map((chapter) => (titleByPlanId.has(chapter.id)
          ? { ...chapter, title: titleByPlanId.get(chapter.id)! }
          : chapter)),
      }
      : item)),
  };

  return {
    workspace: nextWorkspace,
    appliedPatches: accepted.sort((a, b) => a.chapterOrder - b.chapterOrder),
    skippedOrders: skippedOrders.sort((a, b) => a.chapterOrder - b.chapterOrder),
    writeGuardSummary,
  };
}
