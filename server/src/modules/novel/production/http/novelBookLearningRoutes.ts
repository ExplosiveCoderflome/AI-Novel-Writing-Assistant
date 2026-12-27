import type { Router } from "express";
import { z } from "zod";
import { validate } from "../../../../middleware/validate";
import {
  AUTHOR_PREFERENCE_DIMENSIONS,
  AUTHOR_PREFERENCE_SCOPES,
} from "@ai-novel/shared/types/novel/authorPersonalization";
import {
  COMPARATIVE_SOURCE_TYPES,
  RETROSPECTIVE_OUTCOMES,
} from "@ai-novel/shared/types/novel/bookLearning";
import {
  cancelLearningSession,
  createRetrospective,
  listAuthorizedReferenceSources,
  listLearningSessions,
  listRetrospectives,
  promoteRetrospectiveLessonsToPreferences,
  runComparativeStudy,
  runPostRevisionRecheck,
} from "../../../../services/novel/learning";

const sessionParamsSchema = z.object({
  id: z.string().trim().min(1),
  sessionId: z.string().trim().min(1),
});

const retrospectiveParamsSchema = z.object({
  id: z.string().trim().min(1),
  retrospectiveId: z.string().trim().min(1),
});

const comparativeStudyBodySchema = z.object({
  sourceType: z.enum(COMPARATIVE_SOURCE_TYPES),
  sourceRefId: z.string().trim().min(1),
  fromChapterOrder: z.number().int().min(1),
  toChapterOrder: z.number().int().min(1),
  focusQuestion: z.string().trim().max(800).optional(),
  provider: z.string().trim().min(1).optional(),
  model: z.string().trim().min(1).optional(),
  async: z.boolean().optional(),
}).refine((v) => v.toChapterOrder >= v.fromChapterOrder, {
  message: "结束章号不能小于起始章号",
});

const postRevisionRecheckBodySchema = z.object({
  originalQuestion: z.string().trim().min(1).max(800),
  fromChapterOrder: z.number().int().min(1),
  toChapterOrder: z.number().int().min(1),
  revisions: z.array(z.object({
    chapterOrder: z.number().int().min(1),
    beforeContent: z.string().min(1),
    afterContent: z.string().optional(),
  })).min(1).max(20),
  provider: z.string().trim().min(1).optional(),
  model: z.string().trim().min(1).optional(),
}).refine((v) => v.toChapterOrder >= v.fromChapterOrder, {
  message: "结束章号不能小于起始章号",
});

const createRetrospectiveBodySchema = z.object({
  sessionId: z.string().trim().optional().nullable(),
  chapterOrder: z.number().int().min(1).optional().nullable(),
  keptWhat: z.string().trim().min(1).max(1200),
  whyChanged: z.string().trim().min(1).max(1200),
  outcome: z.enum(RETROSPECTIVE_OUTCOMES),
  outcomeSummary: z.string().trim().min(1).max(1200),
  lessons: z.array(z.object({
    lessonId: z.string().trim().min(1).max(80),
    dimension: z.enum(AUTHOR_PREFERENCE_DIMENSIONS),
    title: z.string().trim().min(1).max(120),
    ruleStatement: z.string().trim().min(1).max(600),
    scope: z.enum(AUTHOR_PREFERENCE_SCOPES),
    selected: z.boolean().optional(),
  })).max(12).default([]),
});

const promoteBodySchema = z.object({
  selectedLessonIds: z.array(z.string().trim().min(1)).min(1).max(12),
});

function paramStr(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

export function registerNovelBookLearningRoutes(deps: {
  router: Router;
  idParamsSchema: z.ZodType<{ id: string }>;
}): void {
  const { router, idParamsSchema } = deps;

  router.get(
    "/:id/v1/learning/sources",
    validate({ params: idParamsSchema }),
    async (req, res, next) => {
      try {
        const data = await listAuthorizedReferenceSources(paramStr(req.params.id));
        res.json({ success: true, data });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/:id/v1/learning/sessions",
    validate({ params: idParamsSchema }),
    async (req, res, next) => {
      try {
        const data = await listLearningSessions(paramStr(req.params.id));
        res.json({ success: true, data });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/:id/v1/learning/comparative-study",
    validate({ params: idParamsSchema, body: comparativeStudyBodySchema }),
    async (req, res, next) => {
      try {
        const data = await runComparativeStudy({
          novelId: paramStr(req.params.id),
          ...req.body,
        });
        res.status(req.body.async ? 202 : 201).json({ success: true, data });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/:id/v1/learning/sessions/:sessionId/cancel",
    validate({ params: sessionParamsSchema }),
    async (req, res, next) => {
      try {
        const data = await cancelLearningSession(
          paramStr(req.params.id),
          paramStr(req.params.sessionId),
        );
        res.json({ success: true, data });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/:id/v1/learning/post-revision-recheck",
    validate({ params: idParamsSchema, body: postRevisionRecheckBodySchema }),
    async (req, res, next) => {
      try {
        const data = await runPostRevisionRecheck({
          novelId: paramStr(req.params.id),
          ...req.body,
        });
        res.status(201).json({ success: true, data });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/:id/v1/learning/retrospectives",
    validate({ params: idParamsSchema }),
    async (req, res, next) => {
      try {
        const data = await listRetrospectives(paramStr(req.params.id));
        res.json({ success: true, data });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/:id/v1/learning/retrospectives",
    validate({ params: idParamsSchema, body: createRetrospectiveBodySchema }),
    async (req, res, next) => {
      try {
        const data = await createRetrospective({
          novelId: paramStr(req.params.id),
          ...req.body,
        });
        res.status(201).json({ success: true, data });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/:id/v1/learning/retrospectives/:retrospectiveId/promote",
    validate({ params: retrospectiveParamsSchema, body: promoteBodySchema }),
    async (req, res, next) => {
      try {
        const data = await promoteRetrospectiveLessonsToPreferences({
          novelId: paramStr(req.params.id),
          retrospectiveId: paramStr(req.params.retrospectiveId),
          selectedLessonIds: req.body.selectedLessonIds,
        });
        res.json({ success: true, data });
      } catch (error) {
        next(error);
      }
    },
  );
}
