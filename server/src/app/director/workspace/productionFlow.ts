import type {
  DirectorProductionFlowProjection,
  ProductionFlowArtifactStatus,
  ProductionFlowChapterOption,
  ProductionFlowInvocationSummary,
  ProductionFlowNodeState,
  ProductionFlowNodeStatus,
  ProductionFlowStageId,
} from "@ai-novel/shared/types/director/productionFlow";
import { hasChapterQualityLoopReplanRequiredRiskFlags, readChapterQualityDebtDetails } from "@ai-novel/shared/types/chapterQualityLoop";
import type { VolumePlanDocument } from "@ai-novel/shared/types/novel";
import { prisma } from "../../../db/prisma";
import { AppError } from "../../../middleware/errorHandler";
import { PrismaRunRepository, type RunContract, type RunControl } from "../../../modules/director";
import { assertNovelDirectorVersion, readRunExecutionEpoch } from "../../../modules/novel/director-routing";
import { normalizeVolumeWorkspaceDocument } from "../../../services/novel/volume/volumeWorkspaceDocument";
import { directorVolumeChapterPlanFilter } from "../planning";
import { readProductionProjection } from "../projections/productionProgress";

export interface ProductionFlowArtifactFact {
  type: string;
  scope: string;
  version: number;
  status: string;
  protectedUserContent: boolean;
}

export interface ProductionFlowChapterFact {
  id: string;
  order: number;
  title: string;
  content: string | null;
  taskSheet: string | null;
  sceneCards: string | null;
  generationState: string | null;
  chapterStatus: string | null;
  riskFlags: string | null;
}

export interface ProductionFlowPlanFact {
  id: string;
  volumeId: string;
  chapterOrder: number;
  title: string;
  taskSheet: string | null;
  sceneCards: string | null;
}

export interface ProductionFlowInput {
  novelId: string;
  estimatedChapterCount: number | null;
  hasDescription: boolean;
  hasStoryMacro: boolean;
  hasBookContract: boolean;
  worldMode: "generate" | "reuse" | "skip" | null;
  worldName: string | null;
  hasWorldData: boolean;
  characterCount: number;
  volumeCount: number;
  beatCount: number;
  planCount: number;
  plans: ProductionFlowPlanFact[];
  chapters: ProductionFlowChapterFact[];
  finalCheckCount: number;
  run: {
    runId: string;
    contract: RunContract;
    control: RunControl;
    activeChapterOrder: number | null;
    activeChapterPhase: "generating_chapters" | "reviewing" | "repairing" | "finalizing" | null;
  } | null;
  artifacts: ProductionFlowArtifactFact[];
  invocations: ProductionFlowInvocationSummary[];
  requestedChapterId?: string | null;
  now?: Date;
}

const CORE_STEP_IDS = [
  "idea", "directions", "candidates", "titles", "choose",
  "story", "contract", "world", "cast",
  "strategy", "critique", "skeleton", "beats", "chapter-list",
  "mission", "check-mission", "sync", "materials",
  "draft", "review", "save", "extract", "finish",
] as const;

const STEP_STAGE_MAP: Record<string, ProductionFlowStageId> = {
  idea: "opening",
  inspiration: "opening",
  directions: "opening",
  "new-directions": "opening",
  candidates: "opening",
  titles: "opening",
  discuss: "opening",
  retitle: "opening",
  choose: "opening",
  story: "foundation",
  contract: "foundation",
  world: "foundation",
  "reuse-world": "foundation",
  cast: "foundation",
  "cast-discussion": "foundation",
  strategy: "volumes",
  critique: "volumes",
  skeleton: "volumes",
  "volume-discussion": "volumes",
  beats: "volumes",
  "chapter-list": "volumes",
  mission: "preparation",
  "check-mission": "preparation",
  "chapter-discussion": "preparation",
  sync: "preparation",
  materials: "preparation",
  draft: "writing",
  review: "writing",
  repair: "writing",
  verify: "writing",
  save: "writing",
  extract: "writing",
  "prose-discussion": "writing",
  finish: "writing",
  "final-inspection": "writing",
};

const PROMPT_TO_STEP_ID: Record<string, string> = {
  "novel.director.idea_inspiration": "inspiration",
  "novel.director.idea_constellation_options": "inspiration",
  "novel.director.idea_constellation_compose": "inspiration",
  "novel.director.direction_pair": "directions",
  "novel.director.candidates": "candidates",
  "novel.director.candidate_titles": "titles",
  "novel.director.candidate_dialogue": "discuss",
  "novel.story_macro.decomposition": "story",
  "novel.director.book_contract": "contract",
  "novel.world.generate_from_theme": "world",
  "novel.character.castAuto": "cast",
  "novel.character.castAuto.members": "cast",
  "novel.character.castAuto.relations": "cast",
  "novel.director.cast_dialogue": "cast-discussion",
  "novel.volume.strategy": "strategy",
  "novel.volume.strategy.critique": "critique",
  "novel.volume.skeleton": "skeleton",
  "novel.director.volume_dialogue": "volume-discussion",
  "novel.volume.beat_sheet": "beats",
  "novel.volume.chapter_list": "chapter-list",
  "novel.volume.chapter_title_repair": "chapter-list",
  "novel.volume.chapter_execution_contract": "mission",
  "novel.volume.chapter_task_sheet_quality": "check-mission",
  "novel.director.chapter_dialogue": "chapter-discussion",
  "novel.chapter.writer": "draft",
  "novel.chapter.acceptance_assessment": "review",
  "novel.review.patch": "repair",
  "novel.chapter.artifact_delta.extract": "extract",
  "novel.director.prose_dialogue": "prose-discussion",
  "novel.director.final_inspection": "final-inspection",
};

const STAGE_FALLBACK_TO_STEP_ID: Record<string, string> = {
  story_macro: "story",
  book_contract: "contract",
  world_setup: "world",
  character_setup: "cast",
  volume_strategy: "strategy",
  volume_beat_sheet: "beats",
  volume_chapter_list: "chapter-list",
  chapter_detail_bundle: "mission",
  chapter_draft: "draft",
  chapter_review: "review",
  chapter_repair: "repair",
};

const CHAPTER_SCOPED_STEPS = new Set([
  "mission", "check-mission", "chapter-discussion", "sync", "materials",
  "draft", "review", "repair", "verify", "save", "extract", "prose-discussion", "final-inspection",
]);

function normalizeArtifactStatus(status?: string | null): ProductionFlowArtifactStatus | null {
  if (status === "draft" || status === "confirmed" || status === "user_edited" || status === "stale") {
    return status;
  }
  return null;
}

function resolveChapterStatus(chapter: ProductionFlowChapterFact): { status: string; hasQualityDebt: boolean; wordCount: number; hasContent: boolean } {
  const hasContent = Boolean(chapter.content?.trim());
  const wordCount = hasContent ? Array.from(chapter.content!.trim()).length : 0;
  const qualityDebt = hasContent ? readChapterQualityDebtDetails(chapter.riskFlags) : null;
  const status = hasChapterQualityLoopReplanRequiredRiskFlags(chapter.riskFlags)
    ? "replan_required"
    : qualityDebt
      ? "quality_debt"
      : chapter.generationState === "approved" || chapter.generationState === "published"
        ? "completed"
        : chapter.chapterStatus === "generating"
          ? "generating"
          : chapter.chapterStatus === "needs_repair" || chapter.chapterStatus === "pending_review"
            ? "reviewing"
            : hasContent
              ? "waiting_writing"
              : "waiting_planning";
  return { status, hasQualityDebt: Boolean(qualityDebt), wordCount, hasContent };
}

function buildChapterOptions(
  plans: ProductionFlowPlanFact[],
  chapters: ProductionFlowChapterFact[],
): ProductionFlowChapterOption[] {
  const byOrder = new Map<number, ProductionFlowChapterOption>();
  for (const plan of plans) {
    byOrder.set(plan.chapterOrder, {
      chapterId: null,
      planId: plan.id,
      order: plan.chapterOrder,
      title: plan.title,
      status: "waiting_planning",
      hasContent: false,
      wordCount: 0,
      hasQualityDebt: false,
    });
  }
  for (const chapter of chapters) {
    const existing = byOrder.get(chapter.order);
    const resolved = resolveChapterStatus(chapter);
    byOrder.set(chapter.order, {
      chapterId: chapter.id,
      planId: existing?.planId ?? null,
      order: chapter.order,
      title: chapter.title || existing?.title || `第 ${chapter.order} 章`,
      status: resolved.status,
      hasContent: resolved.hasContent,
      wordCount: resolved.wordCount,
      hasQualityDebt: resolved.hasQualityDebt,
    });
  }
  return [...byOrder.values()].sort((a, b) => a.order - b.order);
}

function resolveInvocationStepId(inv: ProductionFlowInvocationSummary): string | null {
  if (inv.promptId && Object.hasOwn(PROMPT_TO_STEP_ID, inv.promptId)) {
    return PROMPT_TO_STEP_ID[inv.promptId];
  }
  if (inv.stage && Object.hasOwn(STAGE_FALLBACK_TO_STEP_ID, inv.stage)) {
    return STAGE_FALLBACK_TO_STEP_ID[inv.stage];
  }
  return null;
}

function latestArtifactFor(artifacts: ProductionFlowArtifactFact[], type: string): ProductionFlowArtifactFact | null {
  let best: ProductionFlowArtifactFact | null = null;
  for (const row of artifacts) {
    if (row.type !== type) continue;
    if (!best || row.version >= best.version) best = row;
  }
  return best;
}

function resolveActiveStepId(run: ProductionFlowInput["run"]): string | null {
  if (!run) return null;
  const { control, activeChapterPhase } = run;
  if (control.status === "waiting_gate") {
    const gateArtifact = control.gate?.artifactTypes[0];
    if (gateArtifact === "character_cast") return "cast";
    if (gateArtifact === "volume_strategy") return "skeleton";
    if (gateArtifact === "chapter_task_sheet") return "mission";
    if (gateArtifact === "chapter_execution_contract") return "sync";
    if (gateArtifact === "chapter_batch_closed") return "prose-discussion";
  }
  if (control.status === "running" || control.status === "paused") {
    switch (control.cursorStepId) {
      case "story_macro": return "story";
      case "book_contract": return "contract";
      case "world_setup": return run.contract.launchInput?.worldMode === "generate" ? "world" : "reuse-world";
      case "character_setup": return "cast";
      case "volume_strategy": return "strategy";
      case "volume_beat_sheet": return "beats";
      case "volume_chapter_list": return "chapter-list";
      case "chapter_detail_bundle": return "mission";
      case "execution_contract_sync": return "sync";
      case "chapter_batch":
        if (activeChapterPhase === "reviewing") return "review";
        if (activeChapterPhase === "repairing") return "repair";
        if (activeChapterPhase === "finalizing") return "extract";
        return "draft";
      default: return null;
    }
  }
  return null;
}

export function projectDirectorProductionFlow(input: ProductionFlowInput): DirectorProductionFlowProjection {
  const chapterOptions = buildChapterOptions(input.plans, input.chapters);
  const chapterFactMap = new Map(input.chapters.map(row => [row.id, row]));
  const planFactByOrder = new Map(input.plans.map(row => [row.chapterOrder, row]));
  const activeStepId = resolveActiveStepId(input.run);
  const activeStageId = activeStepId ? STEP_STAGE_MAP[activeStepId] ?? null : null;

  const selectedChapter =
    (input.requestedChapterId
      ? chapterOptions.find(item => item.chapterId === input.requestedChapterId || item.planId === input.requestedChapterId)
      : null)
    ?? (input.run?.activeChapterOrder != null
      ? chapterOptions.find(item => item.order === input.run!.activeChapterOrder)
      : null)
    ?? (input.run?.contract.chapterRange
      ? chapterOptions.find(item => item.order === input.run!.contract.chapterRange!.from)
      : null)
    ?? [...chapterOptions].reverse().find(item => item.hasContent)
    ?? chapterOptions[0]
    ?? null;

  const selectedChapterFact = selectedChapter?.chapterId ? chapterFactMap.get(selectedChapter.chapterId) ?? null : null;
  const selectedPlanFact = selectedChapter ? planFactByOrder.get(selectedChapter.order) ?? null : null;
  const isSelectedChapterLive = Boolean(
    input.run && selectedChapter && input.run.activeChapterOrder === selectedChapter.order,
  );

  // Group invocations by stepId
  const allByStep = new Map<string, ProductionFlowInvocationSummary[]>();
  const chapterByStep = new Map<string, ProductionFlowInvocationSummary[]>();
  let totalTokens = 0;
  for (const inv of input.invocations) {
    totalTokens += inv.totalTokens ?? 0;
    const stepId = resolveInvocationStepId(inv);
    if (!stepId) continue;
    const list = allByStep.get(stepId) ?? [];
    list.push(inv);
    allByStep.set(stepId, list);
    if (selectedChapter?.chapterId && inv.chapterId === selectedChapter.chapterId) {
      const chList = chapterByStep.get(stepId) ?? [];
      chList.push(inv);
      chapterByStep.set(stepId, chList);
    }
  }

  // Detect repair -> verify sequence for selected chapter
  const selectedRepairInvs = chapterByStep.get("repair") ?? [];
  const selectedReviewInvs = chapterByStep.get("review") ?? [];
  const firstRepairAt = selectedRepairInvs.length
    ? selectedRepairInvs[selectedRepairInvs.length - 1].startedAt
    : null;
  const verifyInvs = firstRepairAt
    ? selectedReviewInvs.filter(inv => inv.startedAt > firstRepairAt)
    : [];
  if (verifyInvs.length) {
    chapterByStep.set("verify", verifyInvs);
  }

  const control = input.run?.control ?? null;
  const gateArtifact = control?.status === "waiting_gate" ? control.gate?.artifactTypes[0] ?? null : null;
  const reviewUrl = (artifact: string) => `/lab/director/${encodeURIComponent(input.novelId)}?review=${encodeURIComponent(artifact)}`;

  const nodes: Record<string, ProductionFlowNodeState> = {};

  function setNode(
    stepId: string,
    params: {
      status: ProductionFlowNodeStatus;
      statusReason?: string | null;
      artifactType?: string | null;
      outputSummary?: string | null;
      reviewRoute?: string | null;
      invocationsOverride?: ProductionFlowInvocationSummary[];
    },
  ) {
    const stageId = STEP_STAGE_MAP[stepId] ?? "opening";
    const artifact = params.artifactType ? latestArtifactFor(input.artifacts, params.artifactType) : null;
    const scopedInvs = params.invocationsOverride
      ?? (CHAPTER_SCOPED_STEPS.has(stepId) && selectedChapter?.chapterId
        ? (chapterByStep.get(stepId) ?? (stepId === "mission" || stepId === "check-mission" ? allByStep.get(stepId) ?? [] : []))
        : (allByStep.get(stepId) ?? []));
    const sorted = [...scopedInvs].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
    nodes[stepId] = {
      stepId,
      stageId,
      status: params.status,
      statusReason: params.statusReason ?? null,
      artifactType: params.artifactType ?? null,
      artifactStatus: normalizeArtifactStatus(artifact?.status),
      protectedUserContent: Boolean(artifact?.protectedUserContent),
      reviewRoute: params.reviewRoute ?? null,
      outputSummary: params.outputSummary ?? null,
      invocationCount: sorted.length,
      totalTokens: sorted.reduce((sum, item) => sum + (item.totalTokens ?? 0), 0),
      totalDurationMs: sorted.reduce((sum, item) => sum + (item.durationMs ?? 0), 0),
      latestInvocation: sorted[0] ?? null,
      recentInvocations: sorted.slice(0, 6),
    };
  }

  // Stage 1: opening (book already exists)
  const openingDone = input.hasDescription || input.hasStoryMacro || input.characterCount > 0 || input.chapters.length > 0;
  const openingStatus: ProductionFlowNodeStatus = openingDone ? "completed" : "pending";
  setNode("idea", { status: openingStatus, outputSummary: input.hasDescription ? "已保存故事简介与开书方向" : null });
  setNode("inspiration", { status: (allByStep.get("inspiration")?.length ?? 0) > 0 ? "completed" : "skipped" });
  setNode("directions", { status: openingStatus });
  setNode("new-directions", { status: (allByStep.get("directions")?.length ?? 0) > 1 ? "completed" : "skipped" });
  setNode("candidates", { status: openingStatus });
  setNode("titles", { status: openingStatus });
  setNode("discuss", { status: (allByStep.get("discuss")?.length ?? 0) > 0 ? "completed" : "skipped" });
  setNode("retitle", { status: (allByStep.get("titles")?.length ?? 0) > 1 ? "completed" : "skipped" });
  setNode("choose", { status: openingStatus, outputSummary: openingDone ? "已确定本书方向并建书" : null });

  // Helper for running/paused override on foundation/volume steps
  function liveStatus(
    cursorId: string,
    done: boolean,
    opts: { gateFor?: string; doneReason?: string; waitingReason?: string; runningReason?: string } = {},
  ): { status: ProductionFlowNodeStatus; reason: string | null; reviewRoute: string | null } {
    if (opts.gateFor && gateArtifact === opts.gateFor) {
      return { status: "waiting_gate", reason: opts.waitingReason ?? "等待确认本阶段结果", reviewRoute: reviewUrl(opts.gateFor) };
    }
    if (control?.status === "running" && control.cursorStepId === cursorId) {
      return { status: "running", reason: opts.runningReason ?? "正在执行本步骤", reviewRoute: null };
    }
    if (control?.status === "paused" && control.cursorStepId === cursorId) {
      return { status: "paused", reason: "当前步骤已暂停，等待恢复", reviewRoute: null };
    }
    if (done) return { status: "completed", reason: opts.doneReason ?? null, reviewRoute: null };
    return { status: "pending", reason: null, reviewRoute: null };
  }

  // Stage 2: foundation
  const storyArtifact = latestArtifactFor(input.artifacts, "story_macro");
  const storyLive = liveStatus("story_macro", input.hasStoryMacro || Boolean(storyArtifact), { runningReason: "正在生成故事宏观规划" });
  setNode("story", {
    status: storyLive.status,
    statusReason: storyLive.reason,
    artifactType: "story_macro",
    outputSummary: input.hasStoryMacro ? "已生成故事主线与推进规划" : null,
  });

  const contractArtifact = latestArtifactFor(input.artifacts, "book_contract");
  const contractLive = liveStatus("book_contract", input.hasBookContract || Boolean(contractArtifact), { runningReason: "正在生成全书创作约定" });
  setNode("contract", {
    status: contractLive.status,
    statusReason: contractLive.reason,
    artifactType: "book_contract",
    outputSummary: input.hasBookContract ? "已保存核心看点、阶段爽点与创作红线" : null,
  });

  const worldArtifact = latestArtifactFor(input.artifacts, "world_skeleton");
  const worldReusedOrSkipped = input.worldMode === "reuse" || input.worldMode === "skip";
  const worldDone = input.hasWorldData || Boolean(worldArtifact);
  const worldLive = liveStatus("world_setup", worldDone, { runningReason: "正在构建本书世界设定" });
  if (worldReusedOrSkipped) {
    setNode("world", {
      status: "skipped",
      statusReason: input.worldMode === "reuse" ? "开书设定为沿用已有世界" : "开书设定为跳过世界生成",
      artifactType: "world_skeleton",
    });
    setNode("reuse-world", {
      status: worldLive.status === "running" ? "running" : "completed",
      statusReason: input.worldMode === "reuse" ? "已沿用选定世界设定" : "已按设定跳过独立世界生成",
      artifactType: "world_skeleton",
      outputSummary: input.worldName ? `当前世界：${input.worldName}` : (input.worldMode === "skip" ? "跳过世界生成" : null),
    });
  } else {
    setNode("world", {
      status: worldLive.status,
      statusReason: worldLive.reason,
      artifactType: "world_skeleton",
      outputSummary: input.worldName ? `本书世界：${input.worldName}` : (worldDone ? "已生成本书世界规则与地点" : null),
    });
    setNode("reuse-world", { status: "skipped" });
  }

  const castArtifact = latestArtifactFor(input.artifacts, "character_cast");
  const castDone = input.characterCount > 0 || Boolean(castArtifact);
  const castLive = liveStatus("character_setup", castDone, {
    gateFor: "character_cast",
    waitingReason: "等待核对并确认角色阵容",
    runningReason: "正在构建核心角色阵容与关系",
  });
  setNode("cast", {
    status: castLive.status,
    statusReason: castLive.reason,
    artifactType: "character_cast",
    reviewRoute: castLive.reviewRoute,
    outputSummary: input.characterCount > 0 ? `${input.characterCount} 位角色已建档` : null,
  });
  setNode("cast-discussion", {
    status: (allByStep.get("cast-discussion")?.length ?? 0) > 0
      ? "completed"
      : gateArtifact === "character_cast"
        ? "waiting_gate"
        : "pending",
    reviewRoute: gateArtifact === "character_cast" ? reviewUrl("character_cast") : null,
  });

  // Stage 3: volumes
  const volArtifact = latestArtifactFor(input.artifacts, "volume_strategy");
  const volDone = input.volumeCount > 0 || Boolean(volArtifact);
  const volLive = liveStatus("volume_strategy", volDone, {
    gateFor: "volume_strategy",
    waitingReason: "等待核对并确认全书分卷大纲",
    runningReason: "正在制定全书分卷策略与骨架",
  });
  const strategyRunning = control?.status === "running" && control.cursorStepId === "volume_strategy";
  setNode("strategy", {
    status: strategyRunning ? "running" : volDone ? "completed" : volLive.status,
    statusReason: strategyRunning ? "正在制定各卷职责与推进顺序" : null,
    artifactType: "volume_strategy",
    outputSummary: input.volumeCount > 0 ? `共规划 ${input.volumeCount} 卷` : null,
  });
  setNode("critique", {
    status: strategyRunning && (allByStep.get("strategy")?.length ?? 0) > 0 && !(allByStep.get("critique")?.length)
      ? "running"
      : (allByStep.get("critique")?.length ?? 0) > 0 || volDone
        ? "completed"
        : "pending",
    artifactType: "volume_strategy",
  });
  setNode("skeleton", {
    status: volLive.status,
    statusReason: volLive.reason,
    artifactType: "volume_strategy",
    reviewRoute: volLive.reviewRoute,
    outputSummary: input.volumeCount > 0 ? `${input.volumeCount} 卷骨架已生成` : null,
  });
  setNode("volume-discussion", {
    status: (allByStep.get("volume-discussion")?.length ?? 0) > 0
      ? "completed"
      : gateArtifact === "volume_strategy"
        ? "waiting_gate"
        : "pending",
    reviewRoute: gateArtifact === "volume_strategy" ? reviewUrl("volume_strategy") : null,
  });

  const beatsArtifact = latestArtifactFor(input.artifacts, "volume_beat_sheet");
  const beatsDone = input.beatCount > 0 || Boolean(beatsArtifact);
  const beatsLive = liveStatus("volume_beat_sheet", beatsDone, { runningReason: "正在排布卷内节奏段" });
  setNode("beats", {
    status: beatsLive.status,
    statusReason: beatsLive.reason,
    artifactType: "volume_beat_sheet",
    outputSummary: input.beatCount > 0 ? `${input.beatCount} 个节奏段` : null,
  });

  const listArtifact = latestArtifactFor(input.artifacts, "volume_chapter_list");
  const listDone = input.planCount > 0 || Boolean(listArtifact);
  const listLive = liveStatus("volume_chapter_list", listDone, { runningReason: "正在拆分卷内章节目录" });
  setNode("chapter-list", {
    status: listLive.status,
    statusReason: listLive.reason,
    artifactType: "volume_chapter_list",
    outputSummary: input.planCount > 0 ? `已拆分 ${input.planCount} 章目录` : null,
  });

  // Stage 4: preparation (scoped to selectedChapter)
  const hasChapterTaskSheet = Boolean(selectedPlanFact?.taskSheet?.trim() || selectedChapterFact?.taskSheet?.trim());
  const hasChapterScenes = Boolean(selectedPlanFact?.sceneCards?.trim() || selectedChapterFact?.sceneCards?.trim());
  const missionDone = hasChapterTaskSheet || hasChapterScenes || Boolean(selectedChapter?.hasContent);
  const missionGate = gateArtifact === "chapter_task_sheet";
  const missionRunning = control?.status === "running" && control.cursorStepId === "chapter_detail_bundle";
  const missionPaused = control?.status === "paused" && control.cursorStepId === "chapter_detail_bundle";
  setNode("mission", {
    status: missionGate ? "waiting_gate" : missionRunning ? "running" : missionPaused ? "paused" : missionDone ? "completed" : "pending",
    statusReason: missionGate ? "等待确认本批章节任务与场景" : missionRunning ? "正在细化本章任务单与场景卡" : null,
    artifactType: "chapter_task_sheet",
    reviewRoute: missionGate ? reviewUrl("chapter_task_sheet") : null,
    outputSummary: selectedChapter && missionDone
      ? `第 ${selectedChapter.order} 章 · ${hasChapterScenes ? "含场景卡与任务单" : "已生成任务单"}`
      : null,
  });
  setNode("check-mission", {
    status: missionRunning && (chapterByStep.get("mission")?.length ?? 0) > 0 && !(chapterByStep.get("check-mission")?.length)
      ? "running"
      : missionDone || (chapterByStep.get("check-mission")?.length ?? 0) > 0
        ? "completed"
        : "pending",
    artifactType: "chapter_task_sheet",
  });
  setNode("chapter-discussion", {
    status: (chapterByStep.get("chapter-discussion")?.length ?? 0) > 0 || (allByStep.get("chapter-discussion")?.length ?? 0) > 0
      ? "completed"
      : missionGate
        ? "waiting_gate"
        : "pending",
    reviewRoute: missionGate ? reviewUrl("chapter_task_sheet") : null,
  });

  const syncGate = gateArtifact === "chapter_execution_contract";
  const syncRunning = control?.status === "running" && control.cursorStepId === "execution_contract_sync";
  const syncDone = Boolean(selectedChapterFact?.taskSheet?.trim() || selectedChapterFact?.sceneCards?.trim() || selectedChapter?.hasContent);
  setNode("sync", {
    status: syncGate ? "waiting_gate" : syncRunning ? "running" : syncDone ? "completed" : "pending",
    statusReason: syncGate ? "等待确认同步后的执行计划" : syncRunning ? "正在同步章节执行要求" : null,
    artifactType: "chapter_execution_contract",
    reviewRoute: syncGate ? reviewUrl("chapter_execution_contract") : null,
    outputSummary: selectedChapter && syncDone ? `已绑定至第 ${selectedChapter.order} 章` : null,
  });
  setNode("materials", {
    status: syncDone ? "completed" : "pending",
    outputSummary: selectedChapter && syncDone ? "人物、世界与前文上下文已就绪" : null,
  });

  // Stage 5: writing (scoped to selectedChapter)
  const batchRunning = control?.status === "running" && control.cursorStepId === "chapter_batch" && isSelectedChapterLive;
  const batchPaused = control?.status === "paused" && control.cursorStepId === "chapter_batch" && isSelectedChapterLive;
  const proseGate = gateArtifact === "chapter_batch_closed";
  const phase = batchRunning ? input.run?.activeChapterPhase : null;

  const hasProse = Boolean(selectedChapter?.hasContent);
  const chapterCompleted = selectedChapter?.status === "completed";
  const chapterQualityDebt = Boolean(selectedChapter?.hasQualityDebt);
  const chapterReplan = selectedChapter?.status === "replan_required";

  setNode("draft", {
    status: phase === "generating_chapters"
      ? "running"
      : batchPaused && !hasProse
        ? "paused"
        : hasProse
          ? "completed"
          : "pending",
    statusReason: phase === "generating_chapters" ? `正在流式生成第 ${selectedChapter?.order ?? ""} 章正文` : null,
    artifactType: "chapter_draft",
    outputSummary: selectedChapter && hasProse ? `第 ${selectedChapter.order} 章 · ${selectedChapter.wordCount} 字` : null,
  });

  setNode("review", {
    status: phase === "reviewing"
      ? "running"
      : chapterReplan || chapterQualityDebt
        ? "attention"
        : chapterCompleted || (selectedReviewInvs.length > 0 && hasProse)
          ? "completed"
          : "pending",
    statusReason: phase === "reviewing"
      ? "正在审校本章正文与前文一致性"
      : chapterReplan
        ? "审校提示需调整规划"
        : chapterQualityDebt
          ? "已保存正文，含 1 项待复核质量提醒"
          : null,
    outputSummary: chapterQualityDebt
      ? "正文可用，带局部质量提醒"
      : selectedReviewInvs.length > 0
        ? `已完成 ${selectedReviewInvs.length} 次正文审校`
        : chapterCompleted
          ? "已通过正文验收"
          : null,
  });

  setNode("repair", {
    status: phase === "repairing"
      ? "running"
      : selectedRepairInvs.length > 0
        ? "completed"
        : hasProse && chapterCompleted
          ? "skipped"
          : "pending",
    statusReason: phase === "repairing" ? "正在针对审校问题局部修文" : selectedRepairInvs.length === 0 && chapterCompleted ? "初稿已满足要求，无需修文" : null,
    outputSummary: selectedRepairInvs.length > 0 ? `已执行 ${selectedRepairInvs.length} 次局部修文` : null,
  });

  setNode("verify", {
    status: verifyInvs.length > 0
      ? "completed"
      : selectedRepairInvs.length > 0 && phase === "reviewing"
        ? "running"
        : selectedRepairInvs.length === 0 && chapterCompleted
          ? "skipped"
          : "pending",
    invocationsOverride: verifyInvs,
  });

  setNode("save", {
    status: hasProse ? (chapterQualityDebt ? "attention" : "completed") : "pending",
    statusReason: chapterQualityDebt ? "已保存正文（带待复核提醒）" : null,
    outputSummary: selectedChapter && hasProse ? `已保存第 ${selectedChapter.order} 章正文` : null,
  });

  const extractInvs = chapterByStep.get("extract") ?? [];
  setNode("extract", {
    status: phase === "finalizing"
      ? "running"
      : chapterCompleted || extractInvs.length > 0
        ? "completed"
        : "pending",
    statusReason: phase === "finalizing" ? "正在提取本章人物变化、事实与伏笔" : null,
    outputSummary: chapterCompleted || extractInvs.length > 0 ? "章节摘要与故事状态已同步" : null,
  });

  setNode("prose-discussion", {
    status: proseGate
      ? "waiting_gate"
      : (chapterByStep.get("prose-discussion")?.length ?? 0) > 0 || (allByStep.get("prose-discussion")?.length ?? 0) > 0
        ? "completed"
        : "pending",
    statusReason: proseGate ? "等待确认本批正文并决定下一批范围" : null,
    artifactType: "chapter_batch_closed",
    reviewRoute: proseGate ? reviewUrl("chapter_batch_closed") : null,
  });

  const completedChapters = chapterOptions.filter(item => item.status === "completed" || item.status === "quality_debt").length;
  const qualityDebtCount = chapterOptions.filter(item => item.hasQualityDebt).length;
  const bookCompleted = Boolean(
    input.estimatedChapterCount && input.estimatedChapterCount > 0 && completedChapters >= input.estimatedChapterCount,
  );
  setNode("finish", {
    status: bookCompleted ? "completed" : "pending",
    outputSummary: input.estimatedChapterCount
      ? `已完成 ${completedChapters} / ${input.estimatedChapterCount} 章`
      : completedChapters > 0
        ? `已完成 ${completedChapters} 章`
        : null,
  });
  setNode("final-inspection", {
    status: input.finalCheckCount > 0 || (allByStep.get("final-inspection")?.length ?? 0) > 0
      ? "completed"
      : bookCompleted
        ? "waiting_gate"
        : "pending",
    outputSummary: input.finalCheckCount > 0 ? `已检查 ${input.finalCheckCount} 章完稿` : null,
  });

  const completedCoreSteps = CORE_STEP_IDS.filter(id => {
    const st = nodes[id]?.status;
    return st === "completed" || st === "attention" || st === "skipped";
  }).length;

  return {
    novelId: input.novelId,
    runId: input.run?.runId ?? null,
    runStatus: input.run?.control.status ?? null,
    driver: input.run?.contract.driver ?? null,
    activeStepId,
    activeStageId,
    selectedChapter,
    chapters: chapterOptions,
    summary: {
      completedCoreSteps,
      totalCoreSteps: CORE_STEP_IDS.length,
      totalInvocations: input.invocations.length,
      totalTokens,
      completedChapters,
      estimatedChapters: input.estimatedChapterCount,
      qualityDebtCount,
    },
    nodes,
    updatedAt: (input.now ?? new Date()).toISOString(),
  };
}

export async function readDirectorProductionFlow(
  novelId: string,
  options: { chapterId?: string } = {},
): Promise<DirectorProductionFlowProjection> {
  const identity = await assertNovelDirectorVersion(novelId, "v2");
  const novel = await prisma.novel.findUnique({
    where: { id: novelId },
    include: {
      storyMacroPlan: { select: { id: true } },
      bookContract: { select: { id: true } },
      world: { select: { id: true, name: true } },
      novelWorld: { select: { id: true, title: true, structuredDataJson: true } },
      characters: { select: { id: true } },
      volumePlans: {
        where: directorVolumeChapterPlanFilter(novelId),
        orderBy: { sortOrder: "asc" },
        include: {
          chapters: {
            orderBy: { chapterOrder: "asc" },
            select: { id: true, volumeId: true, chapterOrder: true, title: true, taskSheet: true, sceneCards: true },
          },
        },
      },
      chapters: {
        orderBy: { order: "asc" },
        select: {
          id: true, order: true, title: true, content: true,
          taskSheet: true, sceneCards: true,
          generationState: true, chapterStatus: true, riskFlags: true,
        },
      },
    },
  });
  if (!novel) throw new AppError("小说不存在。", 404);

  const [version, workflows, jobs, runs, finalCheckCount] = await Promise.all([
    prisma.volumePlanVersion.findFirst({ where: { novelId, status: "active" }, orderBy: { version: "desc" }, select: { contentJson: true } }),
    prisma.novelWorkflowTask.findMany({ where: { novelId }, select: { id: true } }),
    prisma.generationJob.findMany({ where: { novelId }, select: { id: true } }),
    prisma.directorNextRun.findMany({
      where: { novelId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { id: true, contractJson: true, control: { select: { status: true } } },
    }),
    prisma.directorFinalChapterCheck.count({ where: { chapter: { novelId } } }),
  ]);

  const currentEpochRuns = runs.filter(row => readRunExecutionEpoch(row.contractJson) === identity.epoch);
  const activeRunRow = currentEpochRuns.find(row => row.control && ["queued", "running", "waiting_gate", "paused"].includes(row.control.status))
    ?? currentEpochRuns[0]
    ?? null;

  const repo = new PrismaRunRepository();
  let runData: ProductionFlowInput["run"] = null;
  let artifacts: ProductionFlowArtifactFact[] = [];
  if (activeRunRow) {
    const [contract, control, ledgerRows] = await Promise.all([
      repo.getContract(activeRunRow.id),
      repo.getControl(activeRunRow.id),
      prisma.directorNextArtifact.findMany({
        where: { novelId },
        orderBy: [{ version: "asc" }],
        select: { type: true, scope: true, version: true, status: true, protectedUserContent: true },
      }),
    ]);
    artifacts = ledgerRows;
    if (contract && control) {
      let activeChapterOrder: number | null = null;
      let activeChapterPhase: "generating_chapters" | "reviewing" | "repairing" | "finalizing" | null = null;
      try {
        const prod = await readProductionProjection({ contract, control });
        activeChapterOrder = prod.chapterProgress?.current?.order ?? null;
        activeChapterPhase = prod.chapterProgress?.current?.phase ?? null;
      } catch {
        // Keep flow projection resilient even if live batch progress cannot be read.
      }
      runData = { runId: contract.runId, contract, control, activeChapterOrder, activeChapterPhase };
    }
  } else {
    artifacts = await prisma.directorNextArtifact.findMany({
      where: { novelId },
      orderBy: [{ version: "asc" }],
      select: { type: true, scope: true, version: true, status: true, protectedUserContent: true },
    });
  }

  const workflowTaskIds = workflows.map(row => row.id);
  const generationJobIds = jobs.map(row => row.id);
  const invocationRows = await prisma.llmInvocationUsageRecord.findMany({
    where: {
      OR: [
        { novelId },
        ...(workflowTaskIds.length ? [{ workflowTaskId: { in: workflowTaskIds } }] : []),
        ...(generationJobIds.length ? [{ generationJobId: { in: generationJobIds } }] : []),
      ],
    },
    orderBy: [{ startedAt: "desc" }, { id: "desc" }],
    take: 400,
    select: {
      id: true,
      promptId: true,
      promptVersion: true,
      stage: true,
      chapterId: true,
      provider: true,
      model: true,
      status: true,
      durationMs: true,
      promptTokens: true,
      completionTokens: true,
      totalTokens: true,
      startedAt: true,
      payload: { select: { usageRecordId: true } },
    },
  });

  const invocations: ProductionFlowInvocationSummary[] = invocationRows.map(row => ({
    id: row.id,
    promptId: row.promptId,
    promptVersion: row.promptVersion,
    stage: row.stage,
    chapterId: row.chapterId,
    provider: row.provider,
    model: row.model,
    status: row.status,
    durationMs: row.durationMs,
    promptTokens: row.promptTokens,
    completionTokens: row.completionTokens,
    totalTokens: row.totalTokens,
    startedAt: row.startedAt.toISOString(),
    hasPayload: Boolean(row.payload),
  }));

  const normalizedDoc: VolumePlanDocument = normalizeVolumeWorkspaceDocument(
    novelId,
    version?.contentJson ?? { volumes: novel.volumePlans },
    { source: novel.volumePlans.length ? "volume" : "empty" },
  );
  const plans: ProductionFlowPlanFact[] = novel.volumePlans.flatMap(vol => vol.chapters);
  const worldMode = runData?.contract.launchInput?.worldMode ?? null;
  const worldName = novel.novelWorld?.title?.trim() || novel.world?.name?.trim() || null;
  const hasWorldData = Boolean(novel.novelWorld?.structuredDataJson || novel.novelWorld?.title || novel.world);

  return projectDirectorProductionFlow({
    novelId,
    estimatedChapterCount: novel.estimatedChapterCount ?? null,
    hasDescription: Boolean(novel.description?.trim()),
    hasStoryMacro: Boolean(novel.storyMacroPlan),
    hasBookContract: Boolean(novel.bookContract),
    worldMode,
    worldName,
    hasWorldData,
    characterCount: novel.characters.length,
    volumeCount: normalizedDoc.volumes.length || novel.volumePlans.length,
    beatCount: normalizedDoc.beatSheets.reduce((sum, sheet) => sum + sheet.beats.length, 0),
    planCount: plans.length || normalizedDoc.volumes.reduce((sum, vol) => sum + vol.chapters.length, 0),
    plans,
    chapters: novel.chapters,
    finalCheckCount,
    run: runData,
    artifacts,
    invocations,
    requestedChapterId: options.chapterId,
  });
}
