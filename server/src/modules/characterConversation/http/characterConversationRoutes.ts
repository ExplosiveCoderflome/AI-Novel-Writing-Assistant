import { Router } from "express";
import type { ApiResponse } from "@ai-novel/shared/types/api";
import {
  characterDialogueInfluenceActivateInputSchema,
  characterDialogueInfluenceDismissInputSchema,
} from "@ai-novel/shared/types/characterDialogue";
import { z } from "zod";
import { authMiddleware } from "../../../middleware/auth";
import { validate } from "../../../middleware/validate";
import { characterConversationService } from "../../../services/characterConversation/CharacterConversationService";

const subjectSchema = z.object({
  kind: z.enum(["novel_character", "base_character", "book_analysis_character", "drama_character"]),
  id: z.string().trim().min(1),
  scopeKind: z.enum(["novel", "base_library", "book_analysis", "drama_project"]),
  scopeId: z.string().trim().min(1).nullable().optional(),
  chapterAnchor: z.coerce.number().int().positive().optional(),
});
const sessionSchema = subjectSchema.extend({ sessionId: z.string().trim().min(1) });
const turnSchema = sessionSchema.extend({ message: z.string().trim().min(1).max(800) });
const scopeCheckBodySchema = subjectSchema.extend({
  influenceId: z.string().trim().min(1).optional(),
  targetStartChapterOrder: z.coerce.number().int().positive().optional(),
  targetEndChapterOrder: z.coerce.number().int().positive().optional(),
});
const activateBodySchema = subjectSchema.merge(characterDialogueInfluenceActivateInputSchema);
const dismissBodySchema = subjectSchema.merge(characterDialogueInfluenceDismissInputSchema);

export function parseCharacterConversationSubjectQuery(query: unknown) {
  return subjectSchema.parse(query);
}

const router = Router();
router.use(authMiddleware);

router.get("/context", validate({ query: subjectSchema }), async (req, res, next) => {
  try {
    const data = await characterConversationService.getContext(parseCharacterConversationSubjectQuery(req.query));
    res.json({ success: true, data } satisfies ApiResponse<typeof data>);
  } catch (error) { next(error); }
});
router.get("/sessions/active", validate({ query: subjectSchema }), async (req, res, next) => {
  try {
    const data = await characterConversationService.getActiveSession(parseCharacterConversationSubjectQuery(req.query));
    res.json({ success: true, data } satisfies ApiResponse<typeof data>);
  } catch (error) { next(error); }
});
router.post("/sessions", validate({ body: subjectSchema }), async (req, res, next) => {
  try {
    const data = await characterConversationService.startSession(req.body as z.infer<typeof subjectSchema>);
    res.status(201).json({ success: true, data } satisfies ApiResponse<typeof data>);
  } catch (error) { next(error); }
});
const turnBodySchema = subjectSchema.extend({
  message: z.string().trim().min(1).max(800),
  deferInfluenceEvaluation: z.boolean().optional(),
  asOfChapter: z.coerce.number().int().positive().optional(),
});
router.post("/sessions/:sessionId/turns", validate({ params: z.object({ sessionId: z.string().trim().min(1) }), body: turnBodySchema }), async (req, res, next) => {
  try {
    const { message, deferInfluenceEvaluation, asOfChapter, ...subject } = req.body as z.infer<typeof turnBodySchema>;
    const data = await characterConversationService.sendTurn(subject, String(req.params.sessionId), message, {
      deferInfluenceEvaluation,
      ...(asOfChapter !== undefined ? { asOfChapter } : {}),
    });
    res.json({ success: true, data } satisfies ApiResponse<typeof data>);
  } catch (error) { next(error); }
});
router.get("/influences", validate({ query: subjectSchema }), async (req, res, next) => {
  try {
    const data = await characterConversationService.listCharacterInfluences(parseCharacterConversationSubjectQuery(req.query));
    res.json({ success: true, data } satisfies ApiResponse<typeof data>);
  } catch (error) { next(error); }
});
router.post("/influences/:influenceId/withdraw", validate({ params: z.object({ influenceId: z.string().trim().min(1) }), body: subjectSchema }), async (req, res, next) => {
  try {
    const data = await characterConversationService.withdrawInfluence(req.body as z.infer<typeof subjectSchema>, String(req.params.influenceId));
    res.json({ success: true, data } satisfies ApiResponse<typeof data>);
  } catch (error) { next(error); }
});
router.post("/sessions/:sessionId/influence/scope-check", validate({ params: z.object({ sessionId: z.string().trim().min(1) }), body: scopeCheckBodySchema }), async (req, res, next) => {
  try {
    const { influenceId, targetStartChapterOrder, targetEndChapterOrder, ...subject } = req.body as z.infer<typeof scopeCheckBodySchema>;
    const data = await characterConversationService.checkInfluenceScope(subject, String(req.params.sessionId), {
      influenceId,
      targetStartChapterOrder,
      targetEndChapterOrder,
    });
    res.json({ success: true, data } satisfies ApiResponse<typeof data>);
  } catch (error) { next(error); }
});
router.post("/sessions/:sessionId/influence/activate", validate({ params: z.object({ sessionId: z.string().trim().min(1) }), body: activateBodySchema }), async (req, res, next) => {
  try {
    const {
      influenceId,
      expectedUpdatedAt,
      targetStartChapterOrder,
      targetEndChapterOrder,
      confirmSupersede,
      confirmedConflictIds,
      ...subject
    } = req.body as z.infer<typeof activateBodySchema>;
    const data = await characterConversationService.activateInfluence(subject, String(req.params.sessionId), {
      influenceId,
      expectedUpdatedAt,
      targetStartChapterOrder,
      targetEndChapterOrder,
      confirmSupersede,
      confirmedConflictIds,
    });
    res.json({ success: true, data } satisfies ApiResponse<typeof data>);
  } catch (error) { next(error); }
});
router.post("/sessions/:sessionId/influence/retry", validate({ params: z.object({ sessionId: z.string().trim().min(1) }), body: subjectSchema.extend({ turnId: z.string().trim().min(1).optional(), asOfChapter: z.coerce.number().int().positive().optional() }) }), async (req, res, next) => {
  try {
    const { turnId, asOfChapter, ...subject } = req.body as z.infer<typeof subjectSchema> & { turnId?: string; asOfChapter?: number };
    const data = await characterConversationService.retryInfluenceEvaluation(subject, String(req.params.sessionId), {
      turnId,
      ...(asOfChapter !== undefined ? { asOfChapter } : {}),
    });
    res.json({ success: true, data } satisfies ApiResponse<typeof data>);
  } catch (error) { next(error); }
});
router.post("/sessions/:sessionId/influence/dismiss", validate({ params: z.object({ sessionId: z.string().trim().min(1) }), body: dismissBodySchema }), async (req, res, next) => {
  try {
    const { influenceId, expectedUpdatedAt, ...subject } = req.body as z.infer<typeof dismissBodySchema>;
    const data = await characterConversationService.dismissInfluence(subject, String(req.params.sessionId), {
      influenceId,
      expectedUpdatedAt,
    });
    res.json({ success: true, data } satisfies ApiResponse<typeof data>);
  } catch (error) { next(error); }
});

export default router;
