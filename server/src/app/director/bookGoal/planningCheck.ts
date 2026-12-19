import type { PrismaClient } from "@prisma/client";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import type { VolumePlan, VolumeStrategyPlan } from "@ai-novel/shared/types/novel";
import type {
  BookPlanningConsistencyReport,
  CheckBookPlanningConsistencyInput,
} from "@ai-novel/shared/types/director/bookGoal";
import { planningCheckRevision } from "@ai-novel/shared/types/director/bookGoal";
import { readDirectorWorkspaceStatus } from "../workspace/workspaceStatus";
import { prisma } from "../../../db/prisma";
import { runWithLlmUsageTracking } from "../../../llm/usageTracking";
import { AppError } from "../../../middleware/errorHandler";
import { runStructuredPrompt } from "../../../prompting/core/promptRunner";
import {
  buildVolumeStrategyCritiqueContextBlocks,
  volumeStrategyCritiquePrompt,
} from "../../../prompting/prompts/novel/volume/strategy.prompts";
import { StoryMacroPlanService } from "../../../services/novel/storyMacro/StoryMacroPlanService";
import { loadGenerationContext } from "../../../services/novel/volume/generation/context";
import { readVolumeWorkspace } from "../../../services/novel/volume/read-model";
import { readEndingEvidence } from "./endingEvidence";
import { getLLMSelectionSettings } from "../../../services/settings/LLMSelectionSettingsService";

function compactOrFallback(value: string | null | undefined, fallback: string): string {
  const normalized = value?.replace(/\s+/g, " ").trim();
  return normalized || fallback;
}

/**
 * Derive a read-only VolumeStrategyPlan projection when a novel has saved volumes
 * but no persisted strategyPlan (e.g., older or manually edited books).
 */
export function buildDerivedStrategyPlanFromVolumes(volumes: readonly VolumePlan[]): VolumeStrategyPlan {
  const sorted = volumes.slice().sort((left, right) => left.sortOrder - right.sortOrder);
  const count = sorted.length;
  const hardCount = Math.min(count, Math.max(1, Math.min(3, count)));
  const first = sorted[0];
  const mid = sorted[Math.floor(count / 2)];
  const last = sorted[count - 1];

  return {
    recommendedVolumeCount: count,
    hardPlannedVolumeCount: hardCount,
    readerRewardLadder: sorted
      .map((vol) => `第${vol.sortOrder}卷：${compactOrFallback(vol.mainPromise || vol.summary, vol.title)}`)
      .join(" → ")
      .slice(0, 240),
    escalationLadder: sorted
      .map((vol) => `第${vol.sortOrder}卷：${compactOrFallback(vol.escalationMode || vol.climax, vol.title)}`)
      .join(" → ")
      .slice(0, 240),
    midpointShift: mid
      ? compactOrFallback(mid.protagonistChange || mid.climax || mid.summary, mid.title).slice(0, 200)
      : compactOrFallback(first?.summary, "无中段转向说明"),
    notes: last
      ? `由已保存的 ${count} 卷大纲投影生成，末卷《${last.title}》核心高潮：${compactOrFallback(last.climax || last.summary, "未填")}`.slice(0, 240)
      : "由已保存分卷投影生成。",
    uncertainties: [],
    volumes: sorted.map((vol, index) => ({
      sortOrder: vol.sortOrder || index + 1,
      planningMode: index < hardCount ? "hard" : "soft",
      roleLabel: compactOrFallback(vol.title, `第${index + 1}卷`).slice(0, 48),
      coreReward: compactOrFallback(vol.mainPromise || vol.summary, "待补充本卷承诺").slice(0, 120),
      escalationFocus: compactOrFallback(vol.escalationMode || vol.climax || vol.protagonistChange, "待补充本卷升级重点").slice(0, 120),
      uncertaintyLevel: index < hardCount ? "low" : "medium",
    })),
  };
}

export async function runBookPlanningConsistencyCheck(
  novelId: string,
  input: CheckBookPlanningConsistencyInput,
  db: PrismaClient = prisma,
): Promise<BookPlanningConsistencyReport> {
  const novelRow = await db.novel.findUnique({
    where: { id: novelId },
    select: { id: true, estimatedChapterCount: true },
  });
  if (!novelRow) {
    throw new AppError("小说不存在。", 404, { uiMessage: { key: "errors:bookGoalNovelMissing" } });
  }

  const sourceRevision = planningCheckRevision(await readDirectorWorkspaceStatus(novelId));
  const workspace = await readVolumeWorkspace(novelId);
  const hasStrategy = Boolean(workspace.strategyPlan && workspace.strategyPlan.volumes.length > 0);
  const hasRealVolumes = workspace.source === "volume" && workspace.volumes.length > 0;
  if (!hasStrategy && !hasRealVolumes) {
    throw new AppError("当前作品还没有生成分卷规划，请先完成分卷规划后再检查全书一致性。", 409, { uiMessage: { key: "serviceErrors:generateTheVolumePlanBeforeCheckingConsistencyAcrossTheBook" } });
  }

  const strategySource: BookPlanningConsistencyReport["strategySource"] = hasStrategy
    ? "saved_strategy"
    : "derived_from_volumes";
  const strategyPlan = hasStrategy
    ? workspace.strategyPlan!
    : buildDerivedStrategyPlanFromVolumes(workspace.volumes);

  const storyMacroPlanService = new StoryMacroPlanService();
  const { novel, storyMacroPlan } = await loadGenerationContext({
    novelId,
    workspace,
    storyMacroPlanService,
    db,
  });

  const writtenEvidence = await readEndingEvidence(db, novelId, novelRow.estimatedChapterCount, novel.writingLanguage === "en");
  const selection = await getLLMSelectionSettings();
  const provider = (input.provider || selection?.provider) as LLMProvider | undefined;
  const model = input.model || selection?.model || undefined;
  const promptInput = {
    novel,
    workspace,
    storyMacroPlan,
    strategyPlan,
  };

  const response = await runWithLlmUsageTracking(
    { novelId, stage: "book_goal_planning_check" },
    () => runStructuredPrompt({
      asset: volumeStrategyCritiquePrompt,
      promptInput,
      contextBlocks: buildVolumeStrategyCritiqueContextBlocks(promptInput, { source: strategySource, writtenEvidence }),
      options: {
        novelId,
        writingLanguage: novel.writingLanguage,
        provider,
        model,
        temperature: 0.2,
        stage: "book_goal_planning_check",
        itemKey: "book_goal_planning_check",
        scope: "book_goal_planning_check",
        entrypoint: "director_next",
      },
    }),
  );

  return {
    sourceRevision,
    overallRisk: response.output.overallRisk,
    summary: response.output.summary,
    issues: response.output.issues,
    recommendedActions: response.output.recommendedActions,
    checkedAt: new Date().toISOString(),
    strategySource,
  };
}
