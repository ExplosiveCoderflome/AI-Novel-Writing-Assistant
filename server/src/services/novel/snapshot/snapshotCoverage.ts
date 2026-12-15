import type { NovelSnapshotCoverage } from "@ai-novel/shared/types/novelSnapshot";
import type { StoredNovelSnapshotPayload } from "./novelSnapshotPayload";

const DEFAULT_NOT_INCLUDED_ITEMS = [
  "角色状态与人物关系",
  "时间线事件与物品伏笔台账",
  "创作偏好、记忆索引与运行进度",
] as const;

export function hasNonEmptySnapshotProse(content: string | null | undefined): boolean {
  return typeof content === "string" && content.trim().length > 0;
}

/**
 * Derives an authoritative, payload-driven coverage summary for any v1/v2 novel snapshot.
 * Never counts empty or whitespace-only chapters as written prose, and never presents
 * checksum-only world slice metadata as a restorable full world snapshot.
 */
export function deriveNovelSnapshotCoverage(
  payload: StoredNovelSnapshotPayload,
): NovelSnapshotCoverage {
  const chapters = Array.isArray(payload.chapters) ? payload.chapters : [];
  const chapterEntryCount = chapters.length;
  let writtenChapterCount = 0;
  for (const chapter of chapters) {
    if (hasNonEmptySnapshotProse(chapter?.content)) {
      writtenChapterCount += 1;
    }
  }
  const emptyChapterCount = Math.max(0, chapterEntryCount - writtenChapterCount);

  const hasOutline = typeof payload.outline === "string" && payload.outline.trim().length > 0;
  const hasStructuredOutline =
    typeof payload.structuredOutline === "string" && payload.structuredOutline.trim().length > 0;
  const volumeCount = Array.isArray(payload.volumes) ? payload.volumes.length : 0;
  const hasVolumePlan = volumeCount > 0;
  const hasOutlineBinding = Boolean(payload.outlineBinding?.projectId);
  const hasWorldSliceChecksum = Boolean(payload.worldSlice?.hash);

  const restorableItems: string[] = [];
  if (hasOutline || hasStructuredOutline) {
    restorableItems.push(
      hasOutline && hasStructuredOutline
        ? "作品大纲与结构化大纲"
        : hasOutline
          ? "作品大纲"
          : "结构化大纲",
    );
  }
  if (chapterEntryCount > 0) {
    if (writtenChapterCount === 0) {
      restorableItems.push(`章节目录（${chapterEntryCount} 章条目，均无正文）`);
    } else if (emptyChapterCount === 0) {
      restorableItems.push(`章节目录与正文（${chapterEntryCount} 章条目，${writtenChapterCount} 章有正文）`);
    } else {
      restorableItems.push(
        `章节目录与正文（${chapterEntryCount} 章条目，${writtenChapterCount} 章有正文，${emptyChapterCount} 章为空）`,
      );
    }
  }
  if (hasVolumePlan) {
    restorableItems.push(`分卷规划（${volumeCount} 卷）`);
  }

  const referenceOnlyItems: string[] = [];
  if (hasOutlineBinding) {
    referenceOnlyItems.push("独立大纲关联引用（恢复时仅校验版本，不回写独立大纲项目）");
  }
  if (hasWorldSliceChecksum) {
    referenceOnlyItems.push("世界切片校验与摘要（仅用于变更比对，不含完整世界设定）");
  }

  const notIncludedItems: string[] = [...DEFAULT_NOT_INCLUDED_ITEMS];
  if (!hasVolumePlan) {
    notIncludedItems.push("分卷与章纲规划");
  }
  if (!hasWorldSliceChecksum) {
    notIncludedItems.push("完整世界设定");
  } else {
    notIncludedItems.push("完整世界设定（仅含校验摘要）");
  }

  const chapterSummaryPart = chapterEntryCount === 0
    ? "0 章条目"
    : writtenChapterCount === chapterEntryCount
      ? `${chapterEntryCount} 章条目（${writtenChapterCount} 章有正文）`
      : writtenChapterCount === 0
        ? `${chapterEntryCount} 章条目（0 章有正文）`
        : `${chapterEntryCount} 章条目（${writtenChapterCount} 章有正文）`;

  const scopeParts = [
    chapterSummaryPart,
    hasOutline || hasStructuredOutline ? "含大纲" : null,
    hasVolumePlan ? `${volumeCount} 卷规划` : null,
    hasOutlineBinding ? "含独立大纲引用" : null,
    hasWorldSliceChecksum ? "世界切片仅含校验摘要" : null,
  ].filter(Boolean);

  const scopeSummary = scopeParts.join(" · ");

  const noteSegments: string[] = [];
  if (restorableItems.length > 0) {
    noteSegments.push(`可直接还原：${restorableItems.join("、")}。`);
  } else {
    noteSegments.push("此快照未包含可还原的大纲、章节或分卷内容。");
  }
  if (referenceOnlyItems.length > 0) {
    noteSegments.push(`仅含校验或引用：${referenceOnlyItems.join("；")}。`);
  }
  noteSegments.push(`不含${notIncludedItems.join("、")}。`);

  return {
    chapterEntryCount,
    writtenChapterCount,
    emptyChapterCount,
    hasOutline,
    hasStructuredOutline,
    volumeCount,
    hasVolumePlan,
    hasOutlineBinding,
    hasWorldSliceChecksum,
    restorableItems,
    referenceOnlyItems,
    notIncludedItems,
    scopeSummary,
    scopeNote: noteSegments.join(""),
  };
}
