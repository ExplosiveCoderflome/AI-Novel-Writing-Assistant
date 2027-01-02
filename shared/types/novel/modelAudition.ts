import { z } from "zod";
import { clueReferenceSchema } from "./laterClues.js";
import type { UiMessage } from "../api.js";
import type { SecondDraftUndoReceiptSummary } from "./secondDraftEdit.js";

const id = z.string().trim().min(1).max(180);
const note = z.string().trim().max(800);
export const auditionTargetSchema = z.object({
  provider: id,
  model: z.string().trim().min(1).max(300),
}).strict();

export const auditionTasks = ["scene", "dialogue", "conflict", "suspense", "emotion"] as const;
export type AuditionTask = typeof auditionTasks[number];
const question = z.string().trim().min(1).max(1600);
export const auditionSourceSchema = z.object({
  chapterId: id,
  chapterOrder: z.number().int().positive(),
  question,
  task: z.enum(auditionTasks).optional(),
  note,
  // Only explicitly marked options count as preferences or rejections.
  selection: z.object({
    baselineHash: id,
    routes: z.array(z.object({
      label: z.string().max(500),
      summary: z.string().max(5000),
      trialSceneDraft: z.string().max(24000).nullish(),
      decision: z.enum(["preferred", "rejected", "unmarked"]),
    }).strict()).min(2).max(4),
  }).strict().optional(),
}).strict();

export const auditionBallots = ["a", "b", "tie", "neither", "skip"] as const;
export const auditionLimits = [512, 1024, 2048] as const;
const revision = { id, version: id };
export const auditionOutputLimitSchema = z.union([z.literal(512), z.literal(1024), z.literal(2048)]);
export const auditionCurrencies = ["CNY", "USD"] as const;
const bill = z.object({
  currency: z.enum(auditionCurrencies),
  micros: z.number().int().nonnegative().max(1_000_000_000_000),
}).strict();
export type AuditionBill = z.infer<typeof bill>;
export const auditionCommandSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("save"), source: auditionSourceSchema }).strict(),
  z.object({
    action: z.literal("start"), ...revision,
    confirmed: z.literal(true),
    targets: z.tuple([auditionTargetSchema, auditionTargetSchema]),
    reader: auditionTargetSchema.optional(),
    outputLimit: auditionOutputLimitSchema,
  }).strict(),
  z.object({
    action: z.literal("review_rechallenge"), ...revision, decision: z.enum(["prefer", "keep", "undecided"]),
  }).strict(),
  z.object({ action: z.literal("resolve"), ...revision }).strict(),
  z.object({
    action: z.literal("challenge"), ...revision, guidance: z.string().trim().max(1600), avoid: z.string().trim().max(2400),
    clue: clueReferenceSchema.optional(),
  }).strict(),
  z.object({
    action: z.literal("solve"), ...revision, confirmed: z.literal(true), target: auditionTargetSchema, outputLimit: auditionOutputLimitSchema,
  }).strict(),
  z.object({ action: z.literal("vote"), ...revision, vote: z.enum(auditionBallots), reason: note }).strict(),
  z.object({
    action: z.literal("adopt"), ...revision, confirmed: z.literal(true),
    candidate: z.enum(["a", "b"]), chapterId: id, targetHash: id, forkHash: id,
    quote: z.string().min(1).max(60000), reviewedChangedFork: z.boolean(),
  }).strict(),
  z.object({ action: z.literal("cancel"), ...revision }).strict(),
  z.object({ action: z.literal("retry"), ...revision }).strict(),
  z.object({ action: z.literal("bookmark"), ...revision, revisit: z.boolean() }).strict(),
  z.object({ action: z.literal("rework"), ...revision, question }).strict(),
  z.object({
    action: z.literal("amend"), ...revision, note,
    decision: z.object({
      vote: z.enum([...auditionBallots, "withdrawn"]), reason: note,
    }).strict().optional(),
    editingMinutes: z.number().int().min(0).max(100000).nullable(),
    bill: bill.nullable(),
  }).strict(),
  z.object({ action: z.literal("forget"), ...revision }).strict(),
]);

export type AuditionTarget = z.infer<typeof auditionTargetSchema>;
export type AuditionSource = z.infer<typeof auditionSourceSchema>;
export type AuditionCommand = z.infer<typeof auditionCommandSchema>;
export type AuditionStart = Extract<AuditionCommand, { action: "start" }>;
export type ChallengeStart = Extract<AuditionCommand, { action: "solve" }>;
export type AuditionVote = typeof auditionBallots[number];

export interface AuditionReceipt {
  target: AuditionTarget;
  actual: AuditionTarget | null;
  attempts: number;
  elapsedMs: number;
  tokens: { input: number; output: number; total: number } | null;
  status: "complete" | "failed" | "cancelled" | "budget" | "mismatch" | "unverified";
}

export interface AuditionEntry {
  reworked?: boolean;
  revisit?: boolean;
  resolved?: boolean;
  challengeOf?: string;
  rechallengeId?: string;
  reviewDecision?: Extract<AuditionCommand, { action: "review_rechallenge" }>["decision"];
  lastClueCheck?: { chapterId: string; order: number; part: number; found: boolean };
  id: string;
  version: string;
  createdAt: string;
  question: string;
  chapterOrder: number;
  state: "saved" | "running" | "blind" | "revealed" | "drafted" | "failed" | "cancelled" | "interrupted";
}

export type AuditionAdoption = Extract<AuditionCommand, { action: "adopt" }>;

export interface AuditionPassage {
  chapterId: string;
  chapterOrder: number;
  targetHash: string;
  content: string;
  forkHash: string;
  changedExcerpt?: string;
}

export interface AuditionView extends AuditionEntry {
  clueChapterOrder?: number;
  guidance?: string;
  avoid?: string;
  draft?: { text: string; receipt: AuditionReceipt };
  adoption?: {
    candidate: AuditionAdoption["candidate"];
    state: "adopted" | "undone" | "unavailable";
    receipt?: SecondDraftUndoReceiptSummary;
  };
  warnings?: UiMessage[];
  editingMinutes?: number;
  bill?: AuditionBill;
  voteChanged?: boolean;
  source: AuditionSource;
  excerpt: string;
  language: string;
  clipped: boolean;
  outputLimit?: number;
  candidates?: [string, string];
  outcome?: {
    vote: AuditionVote | "withdrawn";
    reason: string;
    writers: [AuditionReceipt, AuditionReceipt];
    readings?: Array<{ quote: string; observation: string; receipt: AuditionReceipt }>;
  };
  unsuccessful?: AuditionReceipt[];
}

export interface AuditionModelSummary extends AuditionTarget {
  wins: number;
  ties: number;
  losses: number;
  neither: number;
  adopted: number;
  undone: number;
}

export interface AuditionTaskSummary {
  task: AuditionTask;
  valid: number;
  distinct: number;
  firstChapter?: number;
  lastChapter?: number;
  skipped: number;
  amended: number;
  failed: number;
  waiting: number;
  cost: {
    finished: number;
    tokens: number;
    unknownUsage: number;
    minutes: number;
    timed: number;
    bills: number;
    totals: Partial<Record<AuditionBill["currency"], number>>;
    perRetained?: AuditionBill;
  };
  unavailable: number;
  models: AuditionModelSummary[];
}

export const minimumComparisonBriefs = 3;
export const recommendationOutputLimit = 1024;
export const requestRecommendationSchema = z.object({
  confirmed: z.literal(true),
  revision: z.string().min(1).max(128),
}).strict();
export type RequestRecommendation = z.infer<typeof requestRecommendationSchema>;

export interface AuditionSuggestion {
  task: AuditionTask;
  preferred: AuditionTarget;
  alternative: AuditionTarget;
  basis: "preference" | "retained";
  outputLimit: AuditionStart["outputLimit"];
  distinct: number;
  wins: number;
  losses: number;
  ties: number;
  neither: number;
  mixed: number;
  retained: number;
  alternativeRetained: number;
  undone: number;
  alternativeUndone: number;
}

export interface AuditionRecommendations {
  revision: string;
  planner?: AuditionTarget;
  generatedAt?: string;
  stale: boolean;
  tasks: Array<{
    task: AuditionTask;
    state: "insufficient" | "unavailable" | "inconclusive" | "ready" | "abstained" | "recommended";
    distinct: number;
    suggestion?: AuditionSuggestion;
  }>;
}

export interface AuditionInsights {
  recommendations?: AuditionRecommendations;
  tasks: AuditionTaskSummary[];
  reworked: number;
}
