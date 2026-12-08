import { WRITING_LANGUAGES } from "@ai-novel/shared/types/novel";
import { BOOK_ANALYSIS_SECTIONS } from "@ai-novel/shared/types/bookAnalysis";
import { creativeCarryoverClosenessModeSchema } from "@ai-novel/shared/types/creativeCarryoverContract";
import { Router } from "express";
import { z } from "zod";
import type { ApiResponse } from "@ai-novel/shared/types/api";
import type {
  CreationStudioTaskProjection,
} from "@ai-novel/shared/types/creationStudio";
import { authMiddleware } from "../../../../middleware/auth";
import { validate } from "../../../../middleware/validate";
import {
  creationStudioService,
  type CreationStudioConfirmationResult,
} from "../application/CreationStudioService";

const router = Router();
router.use(authMiddleware);

const taskParamsSchema = z.object({ taskId: z.string().trim().min(1) });
const writingPlatformSchema = z.enum(["fanqie_free", "qidian_male", "jinjiang_female", "zhihu_story"]);
const writingPlatformPreferenceSchema = z.union([z.literal("ai_recommend"), writingPlatformSchema]);
const referenceSchema = z.object({
  analysisId: z.string().trim().min(1), documentId: z.string().trim().min(1),
  sectionKeys: z.array(z.enum(BOOK_ANALYSIS_SECTIONS.map((section) => section.key))).min(1).max(8).optional(),
  goal: z.string().trim().min(1).max(4000),
  closenessMode: creativeCarryoverClosenessModeSchema.optional(),
}).strict();
const interpretSchema = z.object({
  writingLanguage: z.enum(WRITING_LANGUAGES).optional(),
  reference: referenceSchema.optional(),
  idea: z.string().trim().max(12000).optional(),
  preferredNarrativeForm: z.enum(["short_story", "long_novel"]).optional(),
  targetWordCount: z.number().int().min(1500).max(3_000_000).optional(),
  writingPlatformPreference: writingPlatformPreferenceSchema.optional(),
}).superRefine((value, context) => {
  if (!value.idea && !value.reference) {
    context.addIssue({ code: "custom", path: ["idea"], message: "请先写下你想创作的内容。" });
  }
});
const regenerateSchema = z.object({
  writingLanguage: z.enum(WRITING_LANGUAGES).optional(),
  reference: referenceSchema.optional(),
  narrativeForm: z.enum(["short_story", "long_novel"]),
  targetWordCount: z.number().int().min(1500).max(3_000_000),
  feedback: z.string().trim().max(4000).optional(),
  writingPlatformPreference: writingPlatformPreferenceSchema.optional(),
});
const confirmSchema = z.object({
  writingLanguage: z.enum(WRITING_LANGUAGES).optional(),
  directionId: z.string().trim().min(1).max(80),
  narrativeForm: z.enum(["short_story", "long_novel"]),
  targetWordCount: z.number().int().min(1500).max(3_000_000),
  idempotencyKey: z.string().trim().min(8).max(160),
  writingPlatform: writingPlatformSchema,
});

router.post("/interpret", validate({ body: interpretSchema }), async (req, res, next) => {
  try {
    const data = await creationStudioService.interpret(req.body);
    res.status(201).json({ success: true, data } satisfies ApiResponse<CreationStudioTaskProjection>);
  } catch (error) {
    next(error);
  }
});

router.get("/:taskId", validate({ params: taskParamsSchema }), async (req, res, next) => {
  try {
    const data = await creationStudioService.getProjection(String(req.params.taskId));
    res.json({ success: true, data } satisfies ApiResponse<CreationStudioTaskProjection>);
  } catch (error) {
    next(error);
  }
});

router.post("/:taskId/regenerate", validate({
  params: taskParamsSchema,
  body: regenerateSchema,
}), async (req, res, next) => {
  try {
    const data = await creationStudioService.regenerate(String(req.params.taskId), req.body);
    res.json({ success: true, data } satisfies ApiResponse<CreationStudioTaskProjection>);
  } catch (error) {
    next(error);
  }
});

router.post("/:taskId/confirm", validate({
  params: taskParamsSchema,
  body: confirmSchema,
}), async (req, res, next) => {
  try {
    const data = await creationStudioService.confirm(String(req.params.taskId), req.body);
    res.json({ success: true, data } satisfies ApiResponse<CreationStudioConfirmationResult>);
  } catch (error) {
    next(error);
  }
});

export default router;
