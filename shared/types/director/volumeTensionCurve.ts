import { z } from "zod";

/** Planned conflict intensity for one unwritten chapter. Null stays null and is never coerced to 0. */
export const volumeTensionCurveChangeSchema = z.object({
  chapterPlanId: z.string().trim().min(1).max(160),
  expected: z.object({
    chapterOrder: z.number().int().positive(),
    conflictLevel: z.number().int().min(0).max(100).nullable(),
    conflictLevelSource: z.enum(["user", "ai"]).nullable(),
  }),
  conflictLevel: z.number().int().min(0).max(100).nullable(),
  conflictLevelSource: z.enum(["user", "ai"]).nullable(),
});

export type VolumeTensionCurveChange = z.infer<typeof volumeTensionCurveChangeSchema>;

export const saveVolumeTensionCurveInputSchema = z.object({
  changes: z.array(volumeTensionCurveChangeSchema).min(1).max(400),
});

export type SaveVolumeTensionCurveInput = z.infer<typeof saveVolumeTensionCurveInputSchema>;

export const volumeTensionCurveChapterStateSchema = z.object({
  chapterPlanId: z.string(),
  chapterId: z.string().nullable(),
  chapterOrder: z.number().int(),
  title: z.string(),
  conflictLevel: z.number().int().min(0).max(100).nullable(),
  conflictLevelSource: z.enum(["user", "ai"]).nullable(),
  revealLevel: z.number().int().min(0).max(100).nullable(),
});

export type VolumeTensionCurveChapterState = z.infer<typeof volumeTensionCurveChapterStateSchema>;

export const volumeTensionCurveReviewItemSchema = z.object({
  kind: z.enum(["chapter_outline", "reader_experience_contract"]),
  chapterPlanId: z.string(),
  chapterId: z.string().nullable(),
  chapterOrder: z.number().int(),
  title: z.string(),
  rewardLevel: z.string().nullable(),
});

export type VolumeTensionCurveReviewItem = z.infer<typeof volumeTensionCurveReviewItemSchema>;

export const saveVolumeTensionCurveResultSchema = z.object({
  volumeId: z.string(),
  planningRevision: z.string(),
  chapters: z.array(volumeTensionCurveChapterStateSchema),
  reviewItems: z.array(volumeTensionCurveReviewItemSchema),
});

export type SaveVolumeTensionCurveResult = z.infer<typeof saveVolumeTensionCurveResultSchema>;
