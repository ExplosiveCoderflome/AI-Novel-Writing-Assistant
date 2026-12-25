import { z } from "zod";
import type { ChapterExecutionPlan, ChapterExecutionPlanValidationResult } from "./executionPlan.js";

export const adaptiveChapterStrategyProposalSchema = z.object({
  chapterOrder: z.number().int().min(1),
  riskLevel: z.enum(["routine", "turning_point", "milestone_climax"]),
  planningDepth: z.enum(["lightweight", "standard", "deep"]),
  reviewScope: z.enum(["skip_optional", "light", "standard", "deep_consistency"]),
  recommendedTokenBudget: z.number().int().min(4000).max(120000),
  recommendedModelCalls: z.number().int().min(1).max(10),
  distantProseQueries: z.array(z.string().min(1)).max(5).default([]),
  rationale: z.string().min(1),
  allowQuietChapter: z.boolean().default(false),
});

export const adaptiveWindowStrategyOutputSchema = z.object({
  windowSummary: z.string().min(1),
  keyMilestones: z.array(z.object({
    chapterOrder: z.number().int().min(1),
    label: z.string().min(1),
    whyCritical: z.string().min(1),
  })).max(10),
  chapterPlans: z.array(adaptiveChapterStrategyProposalSchema).min(1).max(30),
});

export type AdaptiveWindowStrategyModelOutput = z.infer<typeof adaptiveWindowStrategyOutputSchema>;

export interface GuardedAdaptiveChapterDecision {
  chapterOrder: number;
  riskLevel: "routine" | "turning_point" | "milestone_climax";
  allowQuietChapter: boolean;
  distantProseQueries: string[];
  proposedPlan: ChapterExecutionPlan;
  validation: ChapterExecutionPlanValidationResult;
}

export interface AdaptiveDirectorWindowPlan {
  novelId: string;
  fromChapterOrder: number;
  toChapterOrder: number;
  windowSummary: string;
  keyMilestones: Array<{ chapterOrder: number; label: string; whyCritical: string }>;
  decisions: GuardedAdaptiveChapterDecision[];
  totalAuthorizedBudgetTokens: number;
  totalAllocatedTokens: number;
  remainingWindowBudgetTokens?: number;
  fallbackUsedCount: number;
}
