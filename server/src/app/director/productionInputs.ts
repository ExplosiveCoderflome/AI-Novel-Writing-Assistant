import { currentOutlinePlanning } from "../../modules/planning/outline/constraints";
import { prisma } from "../../db/prisma";
import {
  DIRECTOR_EXECUTION_WINDOW_DUPLICATE_ROUTE,
  DIRECTOR_EXECUTION_WINDOW_MISSING_ROUTE,
  type StepContext,
  type RunContract,
} from "../../modules/director";
import { StoryMacroPlanService } from "../../services/novel/storyMacro/StoryMacroPlanService";
import { readNovelManualFoundationBrief } from "../../services/novel/director/state/foundationBrief";
import type { DirectorBookContractPromptInput } from "../../prompting/prompts/novel/directorPlanning.prompts";
import { parseBookGoalJson } from "@ai-novel/shared/types/director/bookGoal";
import { buildDirectorCompletionProfile } from "@ai-novel/shared/types/directorCompletion";
import { normalizeWritingLanguage, type VolumeChapterPlan, type VolumePlanDocument } from "@ai-novel/shared/types/novel";
import {directorChapterTokenLimitSchema} from "@ai-novel/shared/types/director/chapterBudget";
import { AppError } from "../../middleware/errorHandler";
import type { ChapterRouteWindowService } from "../../services/novel/planning/ChapterRouteWindowService";
import type { NovelVolumeService } from "../../services/novel/volume/NovelVolumeService";
import { formatDuplicateChapterOrders } from "../../services/novel/volume/routeWindow";
import {directorVolumeChapterPlanFilter} from "./planning";

export { DIRECTOR_EXECUTION_WINDOW_MISSING_ROUTE, DIRECTOR_EXECUTION_WINDOW_DUPLICATE_ROUTE };
export const AUTO_FILL_ROUTE_CHUNK_CHAPTERS = 30;
export const MAX_AUTO_FILL_ROUTE_CHAPTERS = AUTO_FILL_ROUTE_CHUNK_CHAPTERS;

export function requireLaunch(contract: RunContract) {
  const input = contract.launchInput;
  if (!input?.storyInput.trim() || !Number.isSafeInteger(input.estimatedChapterCount) || input.estimatedChapterCount < 1
    || !contract.modelConfig.route.trim() || contract.modelConfig.route === "default"
    || !contract.modelConfig.model.trim() || contract.modelConfig.model === "default") throw new Error("创作运行缺少故事、章数或模型快照。");
  if (contract.chapterRange && (contract.chapterRange.from < 1 || contract.chapterRange.to < contract.chapterRange.from
    || contract.chapterRange.to > input.estimatedChapterCount)) throw new Error("正文授权范围与目标章节数不一致。");
  if (input.chapterTokenLimit !== undefined) directorChapterTokenLimitSchema.parse(input.chapterTokenLimit);
  return input;
}
export function modelOptions(context: StepContext) {
  const input = requireLaunch(context.contract);
  return {provider: context.contract.modelConfig.route, model: context.contract.modelConfig.model, temperature: input.temperature};
}
const PROVISIONAL_ENDING_MARKERS = [
  "（AI 暂定参考，非作者硬锁定）",
  "(tentative AI suggestion, adjustable)",
];

export function extractExplicitEndingDirection(storyInput: string | null | undefined): string {
  if (!storyInput?.trim()) return "";
  for (const line of storyInput.split(/\r?\n/g)) {
    const match = line.trim().match(/^(?:结局方向|Ending Direction)\s*[：:]\s*(.+)$/i);
    const value = match?.[1]?.trim();
    if (!value) continue;
    // Opening launch keeps this suffix on AI-tentative endings so the story text stays adjustable.
    // Those lines are not an author-confirmed ending direction.
    if (PROVISIONAL_ENDING_MARKERS.some((marker) => value.includes(marker))) continue;
    return value;
  }
  return "";
}

export async function bookContractInput(context: StepContext, macroService: StoryMacroPlanService): Promise<DirectorBookContractPromptInput> {
  const input = requireLaunch(context.contract);
  const novel = await prisma.novel.findUniqueOrThrow({where: {id: context.contract.novelId}});
  const macro = await macroService.getPlan(novel.id);
  if (!macro?.decomposition) throw new Error("缺少已保存的故事宏观规划。");
  const decomposition = macro.decomposition;
  const explicitEndingDirection = extractExplicitEndingDirection(input.storyInput);
  const bookGoal = parseBookGoalJson(novel.bookGoalJson);
  const writingLanguage = normalizeWritingLanguage(novel.writingLanguage);
  const foundationBrief = await readNovelManualFoundationBrief(novel.id);
  return {idea: input.storyInput, targetChapterCount: input.estimatedChapterCount, storyMacroPlan: macro,
    ...(bookGoal ? { bookGoal } : {}), writingLanguage,
    ...(foundationBrief ? { foundationBrief } : {}),
    context: {title: novel.title, description: novel.description ?? undefined, targetAudience: novel.targetAudience ?? undefined,
      bookSellingPoint: novel.bookSellingPoint ?? undefined, genreId: novel.genreId ?? undefined,
      writingMode: novel.writingMode === "continuation" ? "continuation" : "original",
      projectMode: novel.projectMode ?? undefined, aiFreedom: novel.aiFreedom ?? undefined,
      estimatedChapterCount: input.estimatedChapterCount},
    // Only project already-structured story output. No legacy task seed or invented creative judgment.
    // The full story input is already the idea seed; repeating it here crowds the whole-book roadmap out of the budget.
    // Never substitute `ending_flavor` (ending tone/resonance) for a concrete `endingDirection`; `whole_book_direction` carries `ending_flavor` separately.
    candidate: {id: novel.id, workingTitle: novel.title, logline: novel.description?.trim() || novel.title, positioning: novel.targetAudience ?? "",
      sellingPoint: decomposition.selling_point, coreConflict: decomposition.core_conflict, protagonistPath: decomposition.growth_path,
      endingDirection: explicitEndingDirection, hookStrategy: decomposition.main_hook, progressionLoop: decomposition.progression_loop,
      whyItFits: "", toneKeywords: [], targetChapterCount: input.estimatedChapterCount}};
}

export function findTargetVolume(context: Pick<StepContext,"contract">, workspace: VolumePlanDocument): string | null {
  const input = requireLaunch(context.contract);
  if (input.targetVolumeId) {
    if (!workspace.volumes.some(volume => volume.id === input.targetVolumeId)) throw new Error("指定卷不属于当前小说。");
    return input.targetVolumeId;
  }
  if (input.targetMode !== "opening") throw new Error("启动创作需要明确选择开篇或目标卷。");
  const from = context.contract.chapterRange?.from ?? (input.outlineBinding ? 1 : undefined);
  const state = currentOutlinePlanning();
  const slot = state && [...state.mapping.volumes, ...(state.mapping.runtimeVolumes ?? [])].find(s => from != null && from >= s.from && from <= s.to);
  if (slot) return slot.volumeId;
  const match = from ? workspace.volumes.find(volume => volume.chapters.some(chapter => chapter.chapterOrder === from)) : null;
  if (match) return match.id;
  // Fresh book opening follows the explicit sort order produced by the AI volume strategy.
  if (from == null || from === 1) {
    const opening = [...workspace.volumes].sort((a,b) => a.sortOrder-b.sortOrder)[0];
    if (opening) return opening.id;
  }
  return null;
}

export function targetVolume(context: Pick<StepContext,"contract">, workspace: VolumePlanDocument): string {
  const target = findTargetVolume(context, workspace);
  if (!target) throw new Error("授权章节尚未对应到卷，请先准备目标卷路线。");
  return target;
}
function formatChapterOrderRanges(orders: readonly number[], numericOnly = false): string {
  const sorted = [...new Set(orders)].sort((a, b) => a - b);
  const parts: string[] = [];
  for (let index = 0; index < sorted.length; ) {
    const start = sorted[index];
    let end = start;
    while (index + 1 < sorted.length && sorted[index + 1] === end + 1) {
      index += 1;
      end = sorted[index];
    }
    const range = start === end ? String(start) : `${start}—${end}`;
    parts.push(numericOnly ? range : `第 ${range} 章`);
    index += 1;
  }
  return parts.join(numericOnly ? ", " : "、");
}

function formatVolumeLabel(volume: { id: string; sortOrder?: number; title?: string | null }, fallbackIndex: number): string {
  const order = typeof volume.sortOrder === "number" && Number.isFinite(volume.sortOrder)
    ? volume.sortOrder
    : fallbackIndex + 1;
  const title = typeof volume.title === "string" ? volume.title.trim() : "";
  return title ? `第 ${order} 卷《${title}》` : `第 ${order} 卷`;
}

export interface ExecutionWindowDuplicateConflict {
  chapterOrder: number;
  count: number;
  volumes: string[];
}

export type ExecutionWindowInspection =
  | {
    status: "ready";
    targets: Array<{ volumeId: string; chapterId: string }>;
    executionRange: { startOrder: number; endOrder: number };
  }
  | {
    status: "duplicate";
    duplicates: ExecutionWindowDuplicateConflict[];
    executionRange: { startOrder: number; endOrder: number };
  }
  | {
    status: "missing";
    missingOrders: number[];
    maxPlannedOrder: number;
    executionRange: { startOrder: number; endOrder: number };
  };

export function inspectExecutionWindow(context: StepContext, workspace: VolumePlanDocument): ExecutionWindowInspection {
  const range = context.contract.chapterRange;
  if (!range) throw new AppError("准备正文需要明确章节授权范围。", 400, { uiMessage: { key: "serviceErrors:specifyWhichChaptersTheDirectorMayDraft" } });
  if (!Number.isSafeInteger(range.from) || !Number.isSafeInteger(range.to) || range.from < 1 || range.to < range.from) {
    throw new AppError("章节授权范围无效。", 422, { uiMessage: { key: "serviceErrors:invalidChapterRange" } });
  }
  const executionRange = { startOrder: range.from, endOrder: range.to };
  const byOrder = new Map<number, Array<{ volumeId: string; volumeLabel: string; chapterId: string; chapterOrder: number }>>();
  let maxPlannedOrder = 0;

  workspace.volumes.forEach((volume, index) => {
    const volumeLabel = formatVolumeLabel(volume, index);
    for (const chapter of volume.chapters) {
      if (chapter.chapterOrder > maxPlannedOrder) {
        maxPlannedOrder = chapter.chapterOrder;
      }
      if (chapter.chapterOrder < range.from || chapter.chapterOrder > range.to) {
        continue;
      }
      const list = byOrder.get(chapter.chapterOrder) ?? [];
      list.push({
        volumeId: volume.id,
        volumeLabel,
        chapterId: chapter.id,
        chapterOrder: chapter.chapterOrder,
      });
      byOrder.set(chapter.chapterOrder, list);
    }
  });

  const duplicates: ExecutionWindowDuplicateConflict[] = [];
  const missingOrders: number[] = [];
  const targets: Array<{ volumeId: string; chapterId: string }> = [];

  for (let order = range.from; order <= range.to; order += 1) {
    const entries = byOrder.get(order) ?? [];
    if (entries.length === 0) {
      missingOrders.push(order);
    } else if (entries.length > 1) {
      duplicates.push({
        chapterOrder: order,
        count: entries.length,
        volumes: Array.from(new Set(entries.map((entry) => entry.volumeLabel))),
      });
    } else {
      targets.push({ volumeId: entries[0].volumeId, chapterId: entries[0].chapterId });
    }
  }

  if (duplicates.length > 0) {
    return { status: "duplicate", duplicates, executionRange };
  }
  if (missingOrders.length > 0) {
    return { status: "missing", missingOrders, maxPlannedOrder, executionRange };
  }
  return { status: "ready", targets, executionRange };
}

export function executionWindow(context: StepContext, workspace: VolumePlanDocument) {
  const inspection = inspectExecutionWindow(context, workspace);
  if (inspection.status === "duplicate") {
    const summary = inspection.duplicates
      .slice(0, 3)
      .map((item) => (
        item.volumes.length === 1
          ? `第 ${item.chapterOrder} 章在「${item.volumes[0]}」中重复出现 ${item.count} 次`
          : `第 ${item.chapterOrder} 章在「${item.volumes.join("、")}」中重复出现`
      ))
      .join("；");
    const suffix = inspection.duplicates.length > 3 ? ` 等 ${inspection.duplicates.length} 处` : "";
    throw new AppError(
      `授权范围缺少唯一的章节路线：${summary}${suffix}。请前往本书「节奏 / 拆章」规划页清理重复章序后再继续，或取消本次创作并重新选择范围。`,
      422,
      {
        uiMessage: { key: "serviceErrors:theApprovedRangeNeedsOneRoutePerChapterRemoveDuplicate", params: { value: inspection.duplicates.slice(0, 3).map(item => item.chapterOrder).join(", "), second: inspection.duplicates.length } },
        code: DIRECTOR_EXECUTION_WINDOW_DUPLICATE_ROUTE,
        duplicates: inspection.duplicates,
        executionRange: inspection.executionRange,
      },
    );
  }
  if (inspection.status === "missing") {
    throw new AppError(
      `授权范围缺少唯一的章节路线：${formatChapterOrderRanges(inspection.missingOrders)}尚未生成章节路线。请前往本书「节奏 / 拆章」规划页补齐对应章节路线后再继续，或取消本次创作并缩小本次写作范围。`,
      422,
      {
        uiMessage: { key: "serviceErrors:chaptersHaveNoUniqueRouteCompleteTheMissingRoutesIn", params: { value: formatChapterOrderRanges(inspection.missingOrders, true) } },
        code: DIRECTOR_EXECUTION_WINDOW_MISSING_ROUTE,
        missingOrders: inspection.missingOrders,
        executionRange: inspection.executionRange,
      },
    );
  }
  return { targets: inspection.targets, executionRange: inspection.executionRange };
}

function readStructuredFailureCode(error: unknown): string | null {
  if (typeof error !== "object" || error === null || !("details" in error)) {
    return null;
  }
  const code = (error as { details?: { code?: unknown } }).details?.code;
  return typeof code === "string" ? code : null;
}

function readDuplicateOrders(error: unknown): number[] {
  if (typeof error !== "object" || error === null || !("details" in error)) {
    return [];
  }
  const raw = (error as { details?: { duplicateOrders?: unknown } }).details?.duplicateOrders;
  if (!Array.isArray(raw)) {
    return [];
  }
  return Array.from(new Set(raw.filter((item): item is number => Number.isSafeInteger(item) && item >= 1)))
    .sort((left, right) => left - right);
}

export async function ensureExecutionWindowRoutes(
  context: StepContext,
  dependencies: {
    volumes: Pick<NovelVolumeService, "getVolumes">;
    routeService: Pick<ChapterRouteWindowService, "ensureRouteWindow">;
  },
) {
  let workspace = await dependencies.volumes.getVolumes(context.contract.novelId, { hydrateCanonical: false });
  let inspection = inspectExecutionWindow(context, workspace);
  if (inspection.status === "ready") {
    return { workspace, targets: inspection.targets, executionRange: inspection.executionRange };
  }
  if (inspection.status === "duplicate") {
    return { workspace, ...executionWindow(context, workspace) };
  }

  const launch = requireLaunch(context.contract);
  let needsRefresh = false;
  while (inspection.status === "missing") {
    const previousMissingCount = inspection.missingOrders.length;
    const previousMaxPlannedOrder = inspection.maxPlannedOrder;
    const cursor = Math.min(inspection.missingOrders[0], Math.max(1, inspection.maxPlannedOrder + 1));
    const remaining = inspection.executionRange.endOrder - cursor + 1;
    const chunk = Math.min(AUTO_FILL_ROUTE_CHUNK_CHAPTERS, remaining);
    needsRefresh = true;
    try {
      await dependencies.routeService.ensureRouteWindow(context.contract.novelId, cursor, {
        ...modelOptions(context),
        min: chunk,
        target: chunk,
        taskId: context.runId,
        completionProfile: buildDirectorCompletionProfile(launch.estimatedChapterCount),
        ...(launch.polishChapterTitles ? { polishChapterTitles: true } : {}),
      });
    } catch (error) {
      const code = readStructuredFailureCode(error);
      if (code === DIRECTOR_EXECUTION_WINDOW_DUPLICATE_ROUTE) {
        const duplicateOrders = readDuplicateOrders(error);
        const fallbackDetail = duplicateOrders.length > 0
          ? `小说存在重复章序（${formatDuplicateChapterOrders(duplicateOrders)}），请前往本书「节奏 / 拆章」规划页清理重复章序后再继续。`
          : "小说存在重复章序，请前往本书「节奏 / 拆章」规划页清理重复章序后再继续。";
        const rawDetail = error instanceof Error && error.message.trim()
          ? error.message.trim()
          : fallbackDetail;
        const detail = duplicateOrders.length > 0 && !rawDetail.includes(`第 ${duplicateOrders[0]} 章`)
          ? `${rawDetail}（冲突章号：${formatDuplicateChapterOrders(duplicateOrders)}）`
          : rawDetail;
        const message = detail.startsWith("授权范围缺少唯一的章节路线：")
          ? detail
          : `授权范围缺少唯一的章节路线：${detail}`;
        throw new AppError(message, 422, {
          code: DIRECTOR_EXECUTION_WINDOW_DUPLICATE_ROUTE,
          ...(duplicateOrders.length > 0 ? { duplicateOrders } : {}),
          executionRange: inspection.executionRange,
        });
      }
      if (code === DIRECTOR_EXECUTION_WINDOW_MISSING_ROUTE) {
        break;
      }
      throw error;
    }
    workspace = await dependencies.volumes.getVolumes(context.contract.novelId, { hydrateCanonical: false });
    needsRefresh = false;
    inspection = inspectExecutionWindow(context, workspace);
    if (inspection.status !== "missing") {
      break;
    }
    const progressed = inspection.missingOrders.length < previousMissingCount
      || inspection.maxPlannedOrder > previousMaxPlannedOrder;
    if (!progressed) {
      break;
    }
  }
  if (needsRefresh) {
    workspace = await dependencies.volumes.getVolumes(context.contract.novelId, { hydrateCanonical: false });
  }
  return { workspace, ...executionWindow(context, workspace) };
}

type SavedChapterPlanFields = Pick<VolumeChapterPlan, "id" | "volumeId" | "chapterOrder" | "taskSheet" | "sceneCards" | "targetWordCount" | "mustAvoid">;

/** Use saved task and scene fields for one chapter, retaining the rest of the version. */
export function applySavedChapterPlanFields(workspace: VolumePlanDocument, saved: SavedChapterPlanFields): VolumePlanDocument {
  const {id, volumeId, chapterOrder, taskSheet, sceneCards, targetWordCount, mustAvoid} = saved;
  return {...workspace, volumes: workspace.volumes.map(volume => volume.id !== volumeId ? volume : {
    ...volume, chapters: volume.chapters.map(chapter => chapter.id === id && chapter.chapterOrder === chapterOrder
      ? {...chapter, taskSheet, sceneCards, targetWordCount, mustAvoid} : chapter),
  })};
}

export async function readExecutionWindow(context: StepContext, workspace: VolumePlanDocument) {
  const {targets, executionRange} = executionWindow(context, workspace);
  const {novelId, launchInput} = context.contract;
  const orders = new Map(workspace.volumes.flatMap(volume => volume.chapters.map(chapter => [chapter.id, chapter.chapterOrder] as const)));
  const rows = await prisma.volumeChapterPlan.findMany({where: {volume: directorVolumeChapterPlanFilter(novelId), chapterOrder: {gte: executionRange.startOrder, lte: executionRange.endOrder}}});
  const matched = new Set<string>();
  let hydrated = workspace;
  for (const target of targets) {
    const order = orders.get(target.chapterId) ?? executionRange.startOrder;
    const candidates = rows.filter(row => row.id === target.chapterId && row.volumeId === target.volumeId);
    const saved = candidates[0];
    if (candidates.length !== 1 || (launchInput?.targetVolumeId && saved.volumeId !== launchInput.targetVolumeId)) {
      throw new AppError(`无法定位第 ${order} 章的已保存计划，请重新读取本书。`, 409, { uiMessage: { key: "serviceErrors:noSavedPlanForChapterReloadTheBook", params: { value: String(order) } } });
    }
    matched.add(saved.id);
    hydrated = applySavedChapterPlanFields(hydrated, saved);
  }
  if (matched.size !== rows.length) {
    const extra = rows.find(row => !matched.has(row.id));
    throw new AppError(`第 ${extra?.chapterOrder ?? executionRange.startOrder} 章的已保存计划不唯一，请重新读取本书。`, 409, { uiMessage: { key: "serviceErrors:multiplePlansFoundForChapterReloadTheBook", params: { value: String(extra?.chapterOrder ?? executionRange.startOrder) } } });
  }
  return {workspace: hydrated, executionRange};
}
