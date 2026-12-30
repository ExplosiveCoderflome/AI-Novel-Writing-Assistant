import { z } from "zod";
import type { UiMessage } from "../api.js";

/** D1-mini probes the opening of a book only: chapters 1 through 10. */
export const D1_MINI_COLD_READ_MIN_CHAPTER = 1;
export const D1_MINI_COLD_READ_MAX_CHAPTER = 10;

export const READER_PERSONA_TYPES = [
  "target_reader",
  "senior_editor",
  "fast_commercial",
  "relationship",
  "mystery",
  "literary",
  "casual",
] as const;

export type ReaderPersonaType = typeof READER_PERSONA_TYPES[number];

export const readerObservationItemSchema = z.object({
  kind: z.enum(["observed", "speculated", "insufficient_evidence"]),
  statement: z.string().min(1),
  exactQuote: z.string().optional().nullable(),
});

export const independentReaderChapterOutputSchema = z.object({
  understoodEvents: z.array(z.string().min(1)).max(12),
  openQuestions: z.array(z.string().min(1)).max(10),
  speculationsAndMisunderstandings: z.array(z.string().min(1)).max(10),
  characterImpressions: z.array(z.object({
    name: z.string().min(1),
    impression: z.string().min(1),
    likability: z.enum(["positive", "mixed", "negative", "neutral"]),
  })).max(12),
  memorableMoments: z.array(z.object({
    summary: z.string().min(1),
    exactQuote: z.string().optional().nullable(),
  })).max(8),
  emotionalShift: z.string().min(1),
  fatigueLevel: z.number().min(0).max(10),
  fatigueReasons: z.array(z.string().min(1)).max(6).default([]),
  continueReadingInterest: z.number().min(0).max(100),
  continueReadingReason: z.string().min(1),
  observations: z.array(readerObservationItemSchema).max(12).default([]),
  editorStructuralNotes: z.array(z.string().min(1)).max(8).optional().default([]),
});

export type IndependentReaderChapterModelOutput = z.infer<typeof independentReaderChapterOutputSchema>;

export const readingCurveDiagnosisOutputSchema = z.object({
  overallSummary: z.string().min(1),
  dropZones: z.array(z.object({
    startChapterOrder: z.number().int().min(1),
    endChapterOrder: z.number().int().min(1),
    severity: z.enum(["low", "medium", "high"]),
    rootCauses: z.array(z.string().min(1)).max(6),
    suggestedBookEditBrief: z.string().min(1),
    evidenceQuotes: z.array(z.object({
      chapterOrder: z.number().int().min(1),
      exactQuote: z.string().min(1),
    })).max(6).default([]),
  })).max(8),
});

export type ReadingCurveDiagnosisModelOutput = z.infer<typeof readingCurveDiagnosisOutputSchema>;

export interface VerifiedQuoteMatch {
  chapterOrder: number;
  chapterId: string;
  exactQuote: string;
  verified: boolean;
  /** All exact UTF-16 match occurrences in the chapter prose so repeated quotes can cycle cleanly. */
  occurrences: Array<{ from: number; to: number }>;
  rejectionReason?: string;
}

export interface IndependentReaderChapterMemory {
  chapterId: string;
  chapterOrder: number;
  chapterTitle: string;
  sourceContentHash: string;
  previousChapterContentHash: string | null;
  persona: ReaderPersonaType;
  stale: boolean;
  staleReason?: string;
  staleReasonUiMessage?: UiMessage;
  /** First chapter of the cumulative chain this memory was built on. */
  chainStartChapterOrder?: number;
  /** Digest of every upstream chapter in that chain; null when nothing was inherited. */
  upstreamChainHash?: string | null;
  /** Produced by a single-chapter read that inherited no prior memory. */
  standalone?: boolean;
  understoodEvents: string[];
  openQuestions: string[];
  speculationsAndMisunderstandings: string[];
  characterImpressions: Array<{
    name: string;
    impression: string;
    likability: "positive" | "mixed" | "negative" | "neutral";
  }>;
  memorableMoments: Array<{ summary: string; exactQuote?: string | null }>;
  emotionalShift: string;
  fatigueLevel: number;
  fatigueReasons: string[];
  continueReadingInterest: number;
  continueReadingReason: string;
  observations: Array<{
    kind: "observed" | "speculated" | "insufficient_evidence";
    statement: string;
    exactQuote?: string | null;
  }>;
  editorStructuralNotes: string[];
  verifiedQuotes: VerifiedQuoteMatch[];
  rejectedUnverifiedQuotes: VerifiedQuoteMatch[];
}

export interface ReadingCurvePoint {
  chapterOrder: number;
  chapterId: string;
  chapterTitle: string;
  interestScore: number;
  fatigueLevel: number;
  stale: boolean;
}

export interface ReadingFatigueDropZone {
  startChapterOrder: number;
  endChapterOrder: number;
  severity: "low" | "medium" | "high";
  averageInterest: number;
  rootCauses: string[];
  suggestedBookEditBrief: string;
  verifiedQuotes: VerifiedQuoteMatch[];
}

export interface IndependentReaderRunResult {
  novelId: string;
  persona: ReaderPersonaType;
  mode: "d1_mini_cold_read" | "cumulative_chapter_read";
  /** Explicit product disclaimer: simulated feedback, never a retention/contract prediction. */
  disclaimer: string;
  disclaimerUiMessage?: UiMessage;
  strictZeroPlanningInput: true;
  blockedSpoilerCategories: string[];
  chapterMemories: IndependentReaderChapterMemory[];
  readingCurve: ReadingCurvePoint[];
  dropZones: ReadingFatigueDropZone[];
  /** Chapters whose saved reading memory is still out of date after this run. */
  staleChapterOrders: number[];
  curveInsufficientDataReason?: string;
  curveInsufficientDataReasonUiMessage?: UiMessage;
  /** Chapters without saved prose that interrupt cumulative reading. */
  missingChapterOrders?: number[];
  continuityBlocked?: boolean;
  /** Later chapter that was not read because an earlier gap stopped cumulative reading. */
  blockedChapterOrder?: number;
  continuityWarning?: string;
  continuityWarningUiMessage?: UiMessage;
  standaloneMode?: boolean;
  /** Set when the first chapter continued from a previously saved reading memory. */
  inheritedMemoryChapterOrder?: number;
  /** Set for historical snapshot reads, which never write reading memory. */
  revisionId?: string;
  /** Server-persisted pre-edit baseline memories (same persona & mode) for chapters whose prose changed. */
  baselineChapterMemories?: IndependentReaderChapterMemory[];
}

export interface IndependentReaderSavedMemories {
  novelId: string;
  persona: ReaderPersonaType;
  disclaimer: string;
  disclaimerUiMessage?: UiMessage;
  memories: IndependentReaderChapterMemory[];
  /** Server-persisted pre-edit baseline memories for cross-device before/after comparison. */
  baselineMemories?: IndependentReaderChapterMemory[];
  staleChapterOrders: number[];
}
