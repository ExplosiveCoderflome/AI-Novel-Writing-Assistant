import type { VolumePlan, VolumePlanDocument, WritingLanguage } from "@ai-novel/shared/types/novel";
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
  writingLanguage?: WritingLanguage;
}): {
  workspace: VolumePlanDocument;
  appliedPatches: AppliedChapterTitlePolishPatch[];
  skippedOrders: PolishChapterTitleSkipDetail[];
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
    writingLanguage,
  } = params;

  const skippedOrders: PolishChapterTitleSkipDetail[] = [];
  const latestVolume = latestWorkspace.volumes.find((item) => item.id === volumeId);
  if (!latestVolume) {
    return {
      workspace: latestWorkspace,
      appliedPatches: [],
      skippedOrders: patches.map((patch) => ({
        chapterOrder: patch.chapterOrder,
        planId: patch.planId,
        reason: "volume_missing",
      })),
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

  for (const patch of patches) {
    const latestChapter = latestByPlanId.get(patch.planId);
    if (!latestChapter) {
      skippedOrders.push({
        chapterOrder: patch.chapterOrder,
        planId: patch.planId,
        reason: "chapter_missing",
      });
      continue;
    }
    if (latestChapter.title.trim() !== patch.originalTitle.trim()) {
      skippedOrders.push({
        chapterOrder: latestChapter.chapterOrder,
        planId: latestChapter.id,
        reason: "modified_concurrently",
      });
      continue;
    }
    if ((latestChapter.summary ?? "").trim() !== patch.originalSummary.trim()) {
      skippedOrders.push({
        chapterOrder: latestChapter.chapterOrder,
        planId: latestChapter.id,
        reason: "summary_modified_concurrently",
      });
      continue;
    }
    if (latestPreservedPlanIds.has(latestChapter.id)) {
      skippedOrders.push({
        chapterOrder: latestChapter.chapterOrder,
        planId: latestChapter.id,
        reason: "preserved",
      });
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
    if (isDrafted) {
      skippedOrders.push({
        chapterOrder: latestChapter.chapterOrder,
        planId: latestChapter.id,
        reason: "drafted_concurrently",
      });
      continue;
    }
    if (linkedRow && linkedRow.title.trim() !== patch.originalTitle.trim()) {
      skippedOrders.push({
        chapterOrder: latestChapter.chapterOrder,
        planId: latestChapter.id,
        reason: "chapter_title_modified_concurrently",
      });
      continue;
    }
    const owner = `plan:${latestChapter.id}`;
    if (hasOtherTitleOwner(titleOwners, patch.nextTitle, owner, writingLanguage)) {
      skippedOrders.push({
        chapterOrder: latestChapter.chapterOrder,
        planId: latestChapter.id,
        reason: "duplicate_title",
      });
      continue;
    }
    const singleAssessment = assessChapterTitleDiversity([patch.nextTitle], writingLanguage);
    if (singleAssessment?.severity === "blocking") {
      skippedOrders.push({
        chapterOrder: latestChapter.chapterOrder,
        planId: latestChapter.id,
        reason: "diversity_gate_reverted",
      });
      continue;
    }

    removeTitleOwner(titleOwners, latestChapter.title, owner, writingLanguage);
    addTitleOwner(titleOwners, patch.nextTitle, owner, writingLanguage);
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
  }

  if (accepted.length === 0) {
    return {
      workspace: latestWorkspace,
      appliedPatches: [],
      skippedOrders: skippedOrders.sort((a, b) => a.chapterOrder - b.chapterOrder),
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
  };
}
