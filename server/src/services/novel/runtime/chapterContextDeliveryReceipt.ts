import { createHash } from "node:crypto";
import type {
  ChapterNextDeliveryMaterial,
  ChapterNextOmittedMaterial,
} from "@ai-novel/shared/types/director/chapterChangeReport";
import { prisma } from "../../../db/prisma";

export const CHAPTER_CONTEXT_DELIVERY_RECEIPT_TYPE = "chapter_writing_context_receipt";

export interface StoredChapterContextDeliveryReceipt {
  chapterId: string;
  promptId: string;
  promptVersion: string;
  stage: string | null;
  recordedAt: string;
  includedMaterials: ChapterNextDeliveryMaterial[];
  omittedMaterials: ChapterNextOmittedMaterial[];
}

const CONTEXT_GROUP_LABELS: Record<string, string> = {
  chapter_mission: "本章任务与场景安排",
  chapter_boundary: "本章边界与禁用项",
  book_contract: "书级创作约定",
  macro_constraint: "全书硬约束",
  volume_window: "本卷节奏与章纲",
  previous_chapters_summary: "前文剧情摘要",
  previous_chapter_tail: "上一章末尾衔接",
  character_dynamics: "角色当前状态与动态",
  character_dialogue_influences: "角色对话确认倾向",
  character_voice: "角色声线与语言样例",
  character_hard_facts: "角色硬事实与称呼",
  character_resources: "角色资源与道具",
  payoff_ledger: "伏笔与回报台账",
  open_conflicts: "未解冲突与悬念",
  world_context: "世界设定切片",
  style_profile: "文风与平台写法",
  rag_context: "检索相关背景资料",
  current_draft_excerpt: "当前草稿续写片段",
  story_mode: "题材与推进模式",
};

export function formatContextMaterialLabel(blockId: string, group?: string | null): string {
  const normalizedGroup = (group ?? "").trim();
  if (normalizedGroup && CONTEXT_GROUP_LABELS[normalizedGroup]) {
    return CONTEXT_GROUP_LABELS[normalizedGroup];
  }
  const normalizedId = blockId.trim();
  if (CONTEXT_GROUP_LABELS[normalizedId]) {
    return CONTEXT_GROUP_LABELS[normalizedId];
  }
  for (const [key, label] of Object.entries(CONTEXT_GROUP_LABELS)) {
    if (normalizedId.includes(key)) {
      return label;
    }
  }
  if (normalizedId.startsWith("custom_slot:")) {
    return "自定义提示词补充";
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
      status: "completed",
      protectedUserContent: false,
      contentRef,
      contentHash,
    },
    update: {
      status: "completed",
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
