import { z } from "zod";
import type { CharacterAgencyCollision, CharacterAgencyRoundTurn } from "../novel/characterAgency.js";
import type { ChapterPlanningDepth, ChapterReviewScope } from "../novel/executionPlan.js";

/**
 * Strictly opt-in experimental switches for Director V2 (P1-4).
 * When omitted or false, Director V2 runtime behavior, prompts, and cost stay completely unchanged.
 */
export const directorExperimentalOptionsSchema = z.object({
  adaptiveWindowStrategy: z.boolean().optional(),
  characterAgencyDraft: z.boolean().optional(),
  characterAgencyRounds: z.union([z.literal(1), z.literal(2)]).optional(),
}).strict();

export type DirectorExperimentalOptions = z.infer<typeof directorExperimentalOptionsSchema>;

export interface DirectorAdaptiveWindowDecisionSnapshot {
  chapterOrder: number;
  riskLevel: "routine" | "turning_point" | "milestone_climax";
  allowQuietChapter: boolean;
  planningDepth: ChapterPlanningDepth;
  reviewScope: ChapterReviewScope;
  distantProseQueries: string[];
  approved: boolean;
  fallbackToStandard: boolean;
  clampedFields: string[];
  blockingErrors: string[];
  rejectedOverrides: string[];
  effectiveTokenCap: number;
  effectiveModelCalls: number;
  replayFingerprint: string;
  rationale: string;
  rationaleCode?: "standard_fallback";
  actualBehaviorNote?: string;
  deferredWork?: string[];
}

export interface DirectorAdaptiveWindowSnapshot {
  status: "applied" | "fallback" | "preflight_degraded";
  fromChapterOrder: number;
  toChapterOrder: number;
  windowSummary: string;
  summaryCode?: "preflight_degraded" | "planning_failed" | "event_log_failed";
  keyMilestones: Array<{ chapterOrder: number; label: string; whyCritical: string }>;
  totalAuthorizedBudgetTokens: number;
  totalAllocatedTokens: number;
  remainingWindowBudgetTokens?: number;
  fallbackUsedCount: number;
  fallbackReason?: string | null;
  fallbackReasonCode?: "structured_output_unsupported" | "preflight_incompatible" | "event_log_failed";
  preflightWarnings?: string[];
  decisions: DirectorAdaptiveWindowDecisionSnapshot[];
  evaluatedAt: string;
}

export interface DirectorCharacterAgencyDraftSnapshot {
  status: "completed" | "skipped" | "failed";
  atChapterOrder: number;
  triggerReason: string;
  triggerKind?: "milestone" | "window_start";
  triggerMilestoneLabel?: string;
  statusReasonCode?: "insufficient_characters" | "event_log_failed";
  draftOnly: true;
  roundsExecuted: number;
  totalModelCalls: number;
  isolatedCharactersCount: number;
  droppedExcessCharacterIds: string[];
  turns: CharacterAgencyRoundTurn[];
  detectedCollisions: CharacterAgencyCollision[];
  error?: string | null;
  generatedAt: string;
}

export interface DirectorExperimentalTelemetryView {
  adaptiveWindow?: DirectorAdaptiveWindowSnapshot | null;
  characterAgencyDrafts?: DirectorCharacterAgencyDraftSnapshot[];
}
