import { createHash } from "node:crypto";
import type {
  ChapterNextDeliveryMaterial,
  ChapterNextOmittedMaterial,
} from "@ai-novel/shared/types/director/chapterChangeReport";
import { CHAPTER_CONTEXT_DELIVERY_RECEIPT_TYPE } from "../../../modules/director/domain/auxiliaryArtifacts";
import { prisma } from "../../../db/prisma";
import {
  formatContextGroupLabel,
  resolveContextGroupLabel,
} from "../../../prompting/context/contextGroupLabels";

export { CHAPTER_CONTEXT_DELIVERY_RECEIPT_TYPE };

export interface StoredChapterContextDeliveryReceipt {
  chapterId: string;
  promptId: string;
  promptVersion: string;
  stage: string | null;
  recordedAt: string;
  includedMaterials: ChapterNextDeliveryMaterial[];
  omittedMaterials: ChapterNextOmittedMaterial[];
}

export function formatContextMaterialLabel(blockId: string, group?: string | null): string {
  const normalizedId = blockId.trim();
  const normalizedGroup = (group ?? "").trim();
  if (normalizedId.startsWith("custom_slot:")) {
    return "自定义提示词补充";
  }
  if (normalizedGroup) {
    const groupExact = formatContextGroupLabel(normalizedGroup);
    if (groupExact !== normalizedGroup) {
      return groupExact;
    }
    const groupResolved = resolveContextGroupLabel(normalizedGroup);
    if (groupResolved) {
      return groupResolved;
    }
  }
  if (normalizedId) {
    const idResolved = resolveContextGroupLabel(normalizedId);
    if (idResolved) {
      return idResolved;
    }
  }
  return normalizedGroup || normalizedId;
}

function receiptRowId(novelId: string, chapterId: string): string {
  return `${novelId}:${CHAPTER_CONTEXT_DELIVERY_RECEIPT_TYPE}:${chapterId}`;
}

export async function recordChapterContextDeliveryReceipt(input: {
  novelId: string;
  chapterId: string;
  promptId: string;
  promptVersion: string;
  stage?: string | null;
  selectedBlocks: ReadonlyArray<{ id: string; group: string; content: string }>;
  droppedBlockIds: readonly string[];
  summarizedBlockIds: readonly string[];
  allBlockGroupsById?: ReadonlyMap<string, string>;
}): Promise<void> {
  if (typeof prisma.directorNextArtifact?.upsert !== "function") {
    return;
  }
  const summarizedSet = new Set(input.summarizedBlockIds);
  const includedMaterials: ChapterNextDeliveryMaterial[] = input.selectedBlocks.map((block) => ({
    id: block.id,
    label: formatContextMaterialLabel(block.id, block.group),
    group: block.group || null,
    chars: block.content.length,
    summarized: summarizedSet.has(block.id),
  }));
  const omittedMaterials: ChapterNextOmittedMaterial[] = input.droppedBlockIds.map((blockId) => {
    const group = input.allBlockGroupsById?.get(blockId) ?? null;
    return {
      id: blockId,
      label: formatContextMaterialLabel(blockId, group),
      reason: "受单章输入预算限制，按优先级裁剪省略。",
    };
  });

  const payload: StoredChapterContextDeliveryReceipt = {
    chapterId: input.chapterId,
    promptId: input.promptId,
    promptVersion: input.promptVersion,
    stage: input.stage ?? null,
    recordedAt: new Date().toISOString(),
    includedMaterials,
    omittedMaterials,
  };
  const contentRef = JSON.stringify(payload);
  const contentHash = createHash("sha256").update(contentRef).digest("hex").slice(0, 24);
  const id = receiptRowId(input.novelId, input.chapterId);

  await prisma.directorNextArtifact.upsert({
    where: { id },
    create: {
      id,
      novelId: input.novelId,
      type: CHAPTER_CONTEXT_DELIVERY_RECEIPT_TYPE,
      scope: input.chapterId,
      version: 1,
      status: "confirmed",
      protectedUserContent: false,
      contentRef,
      contentHash,
    },
    update: {
      status: "confirmed",
      contentRef,
      contentHash,
    },
  });
}

export async function readChapterContextDeliveryReceipt(
  novelId: string,
  chapterId: string,
): Promise<StoredChapterContextDeliveryReceipt | null> {
  if (typeof prisma.directorNextArtifact?.findUnique !== "function") {
    return null;
  }
  try {
    const row = await prisma.directorNextArtifact.findUnique({
      where: { id: receiptRowId(novelId, chapterId) },
      select: { contentRef: true },
    });
    if (!row?.contentRef) return null;
    const parsed = JSON.parse(row.contentRef) as Partial<StoredChapterContextDeliveryReceipt>;
    if (!parsed || typeof parsed !== "object" || parsed.chapterId !== chapterId) {
      return null;
    }
    return {
      chapterId: parsed.chapterId,
      promptId: typeof parsed.promptId === "string" ? parsed.promptId : "novel.chapter.writer",
      promptVersion: typeof parsed.promptVersion === "string" ? parsed.promptVersion : "v1",
      stage: typeof parsed.stage === "string" ? parsed.stage : null,
      recordedAt: typeof parsed.recordedAt === "string" ? parsed.recordedAt : "",
      includedMaterials: Array.isArray(parsed.includedMaterials) ? parsed.includedMaterials : [],
      omittedMaterials: Array.isArray(parsed.omittedMaterials) ? parsed.omittedMaterials : [],
    };
  } catch {
    return null;
  }
}
