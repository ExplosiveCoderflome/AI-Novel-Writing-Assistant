import { z } from "zod";
import type { AuditionTarget } from "./modelAudition.js";

export const clueOutputLimit = 1200;
export const cluePartSize = 5000;
export const clueScopeSchema = z.object({
  chapterId: z.string().trim().min(1).max(180),
  part: z.number().int().nonnegative().max(100000),
}).strict();
const revision = z.string().trim().min(1).max(128);
export const scanClueSchema = clueScopeSchema.extend({ confirmed: z.literal(true), revision }).strict();
export const clueReferenceSchema = clueScopeSchema.extend({ revision, index: z.number().int().min(0).max(1) }).strict();
export type ClueScope = z.infer<typeof clueScopeSchema>;
export type ScanClue = z.infer<typeof scanClueSchema>;
export type ClueReference = z.infer<typeof clueReferenceSchema>;

export interface LaterClue {
  quote: string;
  connection: string;
  suggestion: string;
}

export interface CluePreview extends ClueScope {
  revision: string;
  chapterOrder: number;
  parts: number;
  passage: string;
  planner?: AuditionTarget;
  /** Absent until checked. An empty array is a completed check with no supported connection. */
  clues?: LaterClue[];
  busy: boolean;
}
