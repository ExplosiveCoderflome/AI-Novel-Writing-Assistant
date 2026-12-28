import { createHash } from "node:crypto";
import type { UiMessage } from "@ai-novel/shared/types/api";
import type {
  ScopedProseChapter,
  StaleProjectionNotice,
  StoryReadScope,
  StoryStateReadResult,
} from "@ai-novel/shared/types/novel/storyReadScope";
import { prisma } from "../../../db/prisma";
import { readCreativeIntent } from "./creativeIntentReader";
import { readStoryFacts, readWorldFacts } from "./worldAndStoryFactsReader";
import { readCharacterKnowledge } from "./characterAndNarrativeReader";
import { readPersistedDerivedInvalidations } from "./derivedArtifactInvalidation";
import { isInternalNovelSnapshotTrigger } from "../snapshot/internalNovelSnapshots";

export const MAINLINE_BRANCH_ID = "main";

export function computeProseHash(content: string | null | undefined): string {
  return createHash("sha256")
    .update((content ?? "").replace(/\r\n/g, "\n").trim(), "utf8")
    .digest("hex")
    .slice(0, 16);
}

/**
 * Exact raw-byte prose fingerprint (preserves indentation, blank lines, and line endings)
 * used for writeback/undo conflict protection so formatting edits are never silently overwritten.
 */
export function computeExactProseHash(content: string | null | undefined): string {
  return createHash("sha256")
    .update(content ?? "", "utf8")
    .digest("hex")
    .slice(0, 24);
}

export function resolveEffectiveMaxChapterOrder(scope: StoryReadScope): number {
  const base = Math.max(0, Math.floor(scope.asOfChapter));
  return scope.boundary === "before" ? Math.max(0, base - 1) : base;
}

export function isProjectionStale(
  recordedSourceHash: string | null | undefined,
  currentSourceHash: string | null | undefined,
): boolean {
  if (!recordedSourceHash || !currentSourceHash) {
    return false;
  }
  return recordedSourceHash !== currentSourceHash;
}

interface ParsedSnapshotChapter {
  id?: string;
  order?: number;
  title?: string;
  content?: string | null;
}

function extractChaptersFromSnapshotData(snapshotData: string): ParsedSnapshotChapter[] {
  try {
    const parsed = JSON.parse(snapshotData) as {
      chapters?: ParsedSnapshotChapter[];
      novel?: { chapters?: ParsedSnapshotChapter[] };
    };
    if (Array.isArray(parsed?.chapters)) {
      return parsed.chapters;
    }
    if (Array.isArray(parsed?.novel?.chapters)) {
      return parsed.novel.chapters;
    }
  } catch {
    // Malformed snapshot JSON is reported as incomplete below.
  }
  return [];
}

/**
 * Strictly scoped, perspective-enforced historical story state reader (F4).
 *
 * v1.0 Architecture Decision:
 * - Prose and explicit NovelSnapshot revisions enforce strict version isolation.
 * - Derived projections (summaries, character cognition, reader memory) are bound
 *   to source chapter content hashes and marked stale on edit for on-demand recompute
 *   rather than migrating the entire database to event sourcing.
 * - Missing historical revisions return completeness="incomplete" and NEVER
 *   silently fall back to current latest prose or character cards.
 */
export async function readScopedStoryState(
  scope: StoryReadScope,
  options?: {
    /** Optional caller-supplied branch draft chapters keyed by branchId -> chapters. */
    branchDraftChapters?: Record<string, Array<{ chapterId: string; chapterOrder: number; title: string; content: string }>>;
    /** Optional caller-supplied recorded source hashes for external reader memories or cached projections. */
    recordedProjectionHashes?: Array<{
      kind: StaleProjectionNotice["kind"];
      chapterOrder: number;
      chapterId?: string;
      sourceContentHash: string;
    }>;
  },
): Promise<StoryStateReadResult> {
  const effectiveMaxChapterOrder = resolveEffectiveMaxChapterOrder(scope);
  const branchId = (scope.branchId ?? MAINLINE_BRANCH_ID).trim() || MAINLINE_BRANCH_ID;
  const missingReasons: string[] = [];
  const missingReasonUiMessages: UiMessage[] = [];
  const blockedCategories: string[] = ["future_chapters"];
  const staleProjections: StaleProjectionNotice[] = [];

  if (scope.perspective === "reader") {
    blockedCategories.push(
      "author_intent",
      "book_contract",
      "task_sheet",
      "scene_cards",
      "world_hidden_facts",
      "character_secrets",
      "unadopted_branches",
    );
  } else if (scope.perspective === "character") {
    blockedCategories.push(
      "author_intent",
      "book_contract",
      "other_character_secrets",
      "unrevealed_world_truths",
      "unadopted_branches",
    );
  } else if (scope.perspective === "world") {
    blockedCategories.push(
      "author_intent",
      "future_outline_plans",
      "unadopted_branches",
    );
  } else {
    blockedCategories.push("unadopted_other_branches");
  }

  let proseChapters: ScopedProseChapter[] = [];

  if (scope.revisionId) {
    const snapshot = await prisma.novelSnapshot.findFirst({
      where: { id: scope.revisionId, novelId: scope.novelId },
      select: { id: true, snapshotData: true, createdAt: true, triggerType: true },
    });
    if (!snapshot || isInternalNovelSnapshotTrigger(snapshot.triggerType)) {
      missingReasons.push(`未找到历史快照版本 ${scope.revisionId}，已拒绝使用最新稿本冒充历史状态`);
      missingReasonUiMessages.push({
        key: "serviceErrors:historicalSnapshotNotFound",
        params: { revisionId: scope.revisionId },
      });
      return {
        scope,
        effectiveMaxChapterOrder,
        branchId,
        completeness: "incomplete",
        missingReasons,
        missingReasonUiMessages,
        blockedCategories,
        sourceChapterHashes: {},
        staleProjections,
        proseChapters: [],
      };
    }
    if (branchId !== MAINLINE_BRANCH_ID) {
      let snapshotBranchId: string | null = null;
      try {
        const parsedMeta = JSON.parse(snapshot.snapshotData) as { branchId?: unknown };
        if (typeof parsedMeta?.branchId === "string" && parsedMeta.branchId.trim()) {
          snapshotBranchId = parsedMeta.branchId.trim();
        }
      } catch {
        snapshotBranchId = null;
      }
      if (snapshotBranchId !== branchId) {
        missingReasons.push(
          `历史快照 ${scope.revisionId} 无法证明归属实验分支 ${branchId}，已拒绝将主线历史稿标记为实验分支内容`,
        );
        missingReasonUiMessages.push({
          key: "serviceErrors:historicalSnapshotBranchMismatch",
          params: { revisionId: scope.revisionId, branchId },
        });
        return {
          scope,
          effectiveMaxChapterOrder,
          branchId,
          completeness: "incomplete",
          missingReasons,
          missingReasonUiMessages,
          blockedCategories,
          sourceChapterHashes: {},
          staleProjections,
          proseChapters: [],
        };
      }
    }
    const rawChapters = extractChaptersFromSnapshotData(snapshot.snapshotData);
    if (rawChapters.length === 0) {
      missingReasons.push(`历史快照 ${scope.revisionId} 缺少章节正文数据，无法还原历史状态`);
      missingReasonUiMessages.push({
        key: "serviceErrors:historicalSnapshotMissingProse",
        params: { revisionId: scope.revisionId },
      });
    }
    proseChapters = rawChapters
      .filter((ch): ch is Required<Pick<ParsedSnapshotChapter, "order">> & ParsedSnapshotChapter => (
        typeof ch.order === "number"
        && ch.order >= 1
        && ch.order <= effectiveMaxChapterOrder
        && typeof ch.content === "string"
        && ch.content.trim().length > 0
      ))
      .sort((a, b) => a.order - b.order)
      .map((ch) => ({
        chapterId: ch.id ?? `${scope.novelId}-snapshot-${ch.order}`,
        chapterOrder: ch.order,
        title: (ch.title ?? "").trim() || `第 ${ch.order} 章`,
        content: ch.content ?? "",
        contentHash: computeProseHash(ch.content),
        source: "historical_snapshot" as const,
        revisionId: snapshot.id,
        branchId,
      }));
  } else if (branchId !== MAINLINE_BRANCH_ID) {
    // Experimental branch isolation: ONLY read chapters explicitly belonging to branchId.
    const branchChapters = options?.branchDraftChapters?.[branchId];
    if (!branchChapters) {
      missingReasons.push(`未提供实验分支 ${branchId} 的隔离草案数据`);
      return {
        scope,
        effectiveMaxChapterOrder,
        branchId,
        completeness: "incomplete",
        missingReasons,
        blockedCategories,
        sourceChapterHashes: {},
        staleProjections,
        proseChapters: [],
      };
    }
    proseChapters = branchChapters
      .filter((ch) => ch.chapterOrder >= 1 && ch.chapterOrder <= effectiveMaxChapterOrder && ch.content.trim().length > 0)
      .sort((a, b) => a.chapterOrder - b.chapterOrder)
      .map((ch) => ({
        chapterId: ch.chapterId,
        chapterOrder: ch.chapterOrder,
        title: ch.title,
        content: ch.content,
        contentHash: computeProseHash(ch.content),
        source: "current_manuscript" as const,
        branchId,
      }));
  } else {
    const rows = await prisma.chapter.findMany({
      where: {
        novelId: scope.novelId,
        order: { lte: effectiveMaxChapterOrder },
      },
      orderBy: { order: "asc" },
      select: {
        id: true,
        order: true,
        title: true,
        content: true,
      },
    });
    proseChapters = rows
      .filter((row) => typeof row.content === "string" && row.content.trim().length > 0)
      .map((row) => ({
        chapterId: row.id,
        chapterOrder: row.order,
        title: row.title,
        content: row.content ?? "",
        contentHash: computeProseHash(row.content),
        source: "current_manuscript" as const,
        branchId: MAINLINE_BRANCH_ID,
      }));
  }

  const sourceChapterHashes: Record<number, string> = {};
  for (const ch of proseChapters) {
    sourceChapterHashes[ch.chapterOrder] = ch.contentHash;
  }

  // Detect stale caller-tracked projections (e.g., reader memory or cached mind snapshots)
  for (const proj of options?.recordedProjectionHashes ?? []) {
    if (proj.chapterOrder > effectiveMaxChapterOrder) {
      continue;
    }
    const currentHash = sourceChapterHashes[proj.chapterOrder];
    if (currentHash && isProjectionStale(proj.sourceContentHash, currentHash)) {
      staleProjections.push({
        kind: proj.kind,
        chapterOrder: proj.chapterOrder,
        chapterId: proj.chapterId,
        reason: `第 ${proj.chapterOrder} 章正文内容哈希已变更（${proj.sourceContentHash} -> ${currentHash}），派生投影需按需重算`,
      });
    }
  }

  // Merge persisted stale derived-artifact checkpoints on mainline reads
  if (!scope.revisionId && branchId === MAINLINE_BRANCH_ID && effectiveMaxChapterOrder > 0) {
    const persistedStale = await readPersistedDerivedInvalidations(scope.novelId, effectiveMaxChapterOrder);
    const seenStaleKeys = new Set(staleProjections.map((item) => `${item.kind}:${item.chapterId ?? item.chapterOrder ?? ""}`));
    for (const notice of persistedStale) {
      const key = `${notice.kind}:${notice.chapterId ?? notice.chapterOrder ?? ""}`;
      if (seenStaleKeys.has(key)) continue;
      seenStaleKeys.add(key);
      staleProjections.push(notice);
    }
  }

  if (effectiveMaxChapterOrder > 0 && proseChapters.length === 0 && missingReasons.length === 0) {
    missingReasons.push(`截至第 ${effectiveMaxChapterOrder} 章尚无已保存正文`);
  }

  // Reader perspective: strictly prose-only, ZERO non-prose / behind-the-scenes fields.
  if (scope.perspective === "reader") {
    return {
      scope,
      effectiveMaxChapterOrder,
      branchId,
      completeness: missingReasons.length === 0 ? "complete" : proseChapters.length > 0 ? "partial" : "incomplete",
      missingReasons,
      ...(missingReasonUiMessages.length > 0 ? { missingReasonUiMessages } : {}),
      blockedCategories,
      sourceChapterHashes,
      staleProjections,
      proseChapters,
    };
  }

  // Historical snapshot isolation guard: when reading a past revisionId, NEVER pull
  // live latest character cards / world / facts that may contain post-edit mutations!
  if (scope.revisionId) {
    if (scope.perspective === "character") {
      missingReasons.push("历史快照模式不从最新角色档案补入认知，请基于历史正文或绑定哈希的认知投影读取");
      missingReasonUiMessages.push({ key: "serviceErrors:historicalSnapshotNoLiveFallback" });
    }
    return {
      scope,
      effectiveMaxChapterOrder,
      branchId,
      completeness: proseChapters.length > 0 && missingReasons.length === 0
        ? "complete"
        : proseChapters.length > 0
          ? "partial"
          : "incomplete",
      missingReasons,
      ...(missingReasonUiMessages.length > 0 ? { missingReasonUiMessages } : {}),
      blockedCategories,
      sourceChapterHashes,
      staleProjections,
      proseChapters,
    };
  }

  // Experimental branch isolation guard: unadopted branch never reads mainline live mutable facts as truth
  // unless caller explicitly requests mainline.
  if (branchId !== MAINLINE_BRANCH_ID) {
    return {
      scope,
      effectiveMaxChapterOrder,
      branchId,
      completeness: proseChapters.length > 0 ? "partial" : "incomplete",
      missingReasons,
      blockedCategories,
      sourceChapterHashes,
      staleProjections,
      proseChapters,
    };
  }

  if (scope.perspective === "character") {
    if (!scope.characterId) {
      missingReasons.push("角色视角必须指定 characterId，禁止返回全书角色秘密");
      return {
        scope,
        effectiveMaxChapterOrder,
        branchId,
        completeness: "incomplete",
        missingReasons,
        blockedCategories,
        sourceChapterHashes,
        staleProjections,
        proseChapters,
      };
    }
    const charKnowledge = await readCharacterKnowledge({
      novelId: scope.novelId,
      characterId: scope.characterId,
      asOfChapter: effectiveMaxChapterOrder,
    });
    missingReasons.push(...charKnowledge.missingReasons);
    if (charKnowledge.missingReasonUiMessages?.length) {
      missingReasonUiMessages.push(...charKnowledge.missingReasonUiMessages);
    }
    return {
      scope,
      effectiveMaxChapterOrder,
      branchId,
      completeness: missingReasons.length === 0 ? "complete" : "partial",
      missingReasons,
      ...(missingReasonUiMessages.length > 0 ? { missingReasonUiMessages } : {}),
      blockedCategories,
      sourceChapterHashes,
      staleProjections,
      proseChapters,
      characterKnowledge: charKnowledge.data,
    };
  }

  if (scope.perspective === "world") {
    const [worldFactsRes, storyFactsRes] = await Promise.all([
      readWorldFacts({ novelId: scope.novelId }),
      readStoryFacts({ novelId: scope.novelId, asOfChapter: effectiveMaxChapterOrder }),
    ]);
    missingReasons.push(...worldFactsRes.missingReasons, ...storyFactsRes.missingReasons);
    if (worldFactsRes.missingReasonUiMessages?.length) {
      missingReasonUiMessages.push(...worldFactsRes.missingReasonUiMessages);
    }
    if (storyFactsRes.missingReasonUiMessages?.length) {
      missingReasonUiMessages.push(...storyFactsRes.missingReasonUiMessages);
    }
    return {
      scope,
      effectiveMaxChapterOrder,
      branchId,
      completeness: missingReasons.length === 0 ? "complete" : "partial",
      missingReasons,
      ...(missingReasonUiMessages.length > 0 ? { missingReasonUiMessages } : {}),
      blockedCategories,
      sourceChapterHashes,
      staleProjections,
      proseChapters,
      worldFacts: worldFactsRes.data,
      storyFacts: storyFactsRes.data,
    };
  }

  // Author perspective: authorized full read within effectiveMaxChapterOrder & branchId
  const [intentRes, worldFactsRes, storyFactsRes, charKnowledgeRes] = await Promise.all([
    readCreativeIntent({
      novelId: scope.novelId,
      ...(effectiveMaxChapterOrder >= 1 ? { chapterOrder: effectiveMaxChapterOrder } : {}),
    }),
    readWorldFacts({ novelId: scope.novelId }),
    readStoryFacts({ novelId: scope.novelId, asOfChapter: effectiveMaxChapterOrder }),
    readCharacterKnowledge({
      novelId: scope.novelId,
      characterId: scope.characterId,
      asOfChapter: effectiveMaxChapterOrder,
    }),
  ]);
  missingReasons.push(
    ...intentRes.missingReasons,
    ...worldFactsRes.missingReasons,
    ...storyFactsRes.missingReasons,
    ...charKnowledgeRes.missingReasons,
  );
  for (const res of [intentRes, worldFactsRes, storyFactsRes, charKnowledgeRes]) {
    if (res.missingReasonUiMessages?.length) {
      missingReasonUiMessages.push(...res.missingReasonUiMessages);
    }
  }

  return {
    scope,
    effectiveMaxChapterOrder,
    branchId,
    completeness: missingReasons.length === 0 ? "complete" : "partial",
    missingReasons,
    ...(missingReasonUiMessages.length > 0 ? { missingReasonUiMessages } : {}),
    blockedCategories,
    sourceChapterHashes,
    staleProjections,
    proseChapters,
    authorIntent: intentRes.data,
    worldFacts: worldFactsRes.data,
    storyFacts: storyFactsRes.data,
    characterKnowledge: charKnowledgeRes.data,
  };
}
