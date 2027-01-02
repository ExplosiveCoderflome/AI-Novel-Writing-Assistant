import { z } from "zod";
import { auditionOutputLimitSchema, auditionTargetSchema, type AuditionTarget } from "./modelAudition.js";

export const maxRechallengeQuestions = 5;

export const rechallengeSchema = z.object({
  confirmed: z.literal(true),
  revision: z.string().min(1).max(128),
  target: auditionTargetSchema,
  problems: z.array(z.string().uuid()).min(1).max(maxRechallengeQuestions),
  outputLimit: auditionOutputLimitSchema,
  totalOutputLimit: z.number().int().positive(),
}).strict().refine((value) => new Set(value.problems).size === value.problems.length
  && value.totalOutputLimit === value.problems.length * value.outputLimit);
export type RechallengeRequest = z.infer<typeof rechallengeSchema>;

export interface RechallengeProblem {
  id: string;
  version: string;
  chapterOrder: number;
  question: string;
  excerpt: string;
  language: string;
  tried: AuditionTarget[];
}

export interface RechallengeRun {
  id: string;
  startedAt: string;
  target: AuditionTarget;
  outputLimit: number;
  totalOutputLimit: number;
  status: "running" | "completed" | "failed" | "cancelled" | "stale" | "interrupted";
  items: {
    problemId: string;
    chapterOrder: number;
    attemptId?: string;
    state: "waiting" | "running" | "drafted" | "failed" | "cancelled" | "interrupted" | "skipped";
    requests?: number;
    tokens?: number;
  }[];
}

export interface RechallengeBoard {
  revision: string;
  writer?: AuditionTarget;
  targets: AuditionTarget[];
  problems: RechallengeProblem[];
  latest?: RechallengeRun;
}
