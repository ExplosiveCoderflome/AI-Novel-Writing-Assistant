import { z } from "zod";
import type { UiMessage } from "../api.js";

export const storyBranchRouteModelSchema = z.object({
  routeKey: z.string().min(1),
  label: z.string().min(1),
  summary: z.string().min(1),
  advantages: z.array(z.string().min(1)).max(5),
  risksAndCosts: z.array(z.string().min(1)).max(5),
  requiredEarlierSetups: z.array(z.string().min(1)).max(6).default([]),
  futureChapterProjections: z.array(z.object({
    chapterOrder: z.number().int().min(1),
    beatSummary: z.string().min(1),
  })).min(1).max(12),
  endingImpact: z.string().min(1),
  trialSceneDraft: z.string().optional().nullable(),
});

export const storyBranchExplorationOutputSchema = z.object({
  comparisonSummary: z.string().min(1),
  routes: z.array(storyBranchRouteModelSchema).min(2).max(4),
});

export type StoryBranchExplorationModelOutput = z.infer<typeof storyBranchExplorationOutputSchema>;

export interface IsolatedStoryBranchRoute {
  branchId: string;
  routeKey: string;
  label: string;
  summary: string;
  advantages: string[];
  risksAndCosts: string[];
  requiredEarlierSetups: string[];
  futureChapterProjections: Array<{ chapterOrder: number; beatSummary: string }>;
  endingImpact: string;
  trialSceneDraft: string | null;
}

export interface StoryBranchSession {
  sessionId: string;
  novelId: string;
  forkAfterChapterOrder: number;
  forkChapterId: string;
  baselineChapterHash: string;
  authorQuestion: string;
  comparisonSummary: string;
  routes: IsolatedStoryBranchRoute[];
  status: "draft" | "merged" | "discarded";
  /** Strictly true while status === "draft": zero mainline DB/RAG/reader writes! */
  mainlineUntouched: boolean;
  /** Server-persisted isolated session, eligible for paragraph preview. */
  savedDraft?: boolean;
  createdAt: string;
}

export interface BranchSceneRequest {
  sessionId: string;
  branchId: string;
  targetChapterId: string;
}

export interface BranchSceneTarget extends BranchSceneRequest {
  targetChapterOrder: number;
  targetHash: string;
  targetUpdatedAt: string;
  trialScene: string;
  paragraphs: Array<{ offset: number; text: string }>;
}

export interface BranchSceneSelection extends BranchSceneRequest {
  targetChapterOrder: number;
  targetHash: string;
  targetUpdatedAt: string;
  offset: number;
  original: string;
  confirmed: true;
}

export interface StoryBranchMergePreview {
  sessionId: string;
  branchId: string;
  mode: "whole_route" | "single_trial_scene";
  baselineValid: boolean;
  baselineError?: string;
  baselineErrorUiMessage?: UiMessage;
  prerequisiteWarnings: string[];
  prerequisiteWarningUiMessages?: UiMessage[];
  targetChapterOrders: number[];
  targetChapterId?: string | null;
  targetChapterOrder?: number | null;
  targetChapterHash?: string | null;
}

export interface StoryBranchMergeResult {
  merged: boolean;
  reason?: string;
  uiMessage?: UiMessage;
  snapshotId?: string;
  mergedChapterOrder?: number;
  previousContent?: string;
  mergedContent?: string;
  prerequisiteWarnings: string[];
}
