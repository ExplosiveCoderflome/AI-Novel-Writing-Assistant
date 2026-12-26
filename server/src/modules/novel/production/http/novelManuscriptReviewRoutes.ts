import type { Router } from "express";
import { z } from "zod";
import { validate } from "../../../../middleware/validate";
import {
  MANUSCRIPT_REVIEW_TASK_KINDS,
  REVIEW_ITEM_DISPOSITIONS,
  focusedReviewPlanSchema,
} from "@ai-novel/shared/types/novel/manuscriptReview";
import {
  cancelReviewTask,
  createAndStartReviewTask,
  generateReviewCandidatePreview,
  listReviewTasks,
  pauseReviewTask,
  planFocusedReview,
  projectTaskView,
  recheckAffectedChapters,
  resumeReviewTask,
  retryReviewTaskChapter,
  updateTaskItemDisposition,
} from "../../../../services/novel/manuscriptReview";

const taskParamsSchema = z.object({
  id: z.string().trim().min(1),
  taskId: z.string().trim().min(1),
});

const taskChapterParamsSchema = z.object({
  id: z.string().trim().min(1),
  taskId: z.string().trim().min(1),
  chapterId: z.string().trim().min(1),
});

const planBodySchema = z.object({
  userRequest: z.string().trim().min(1).max(1200),
  currentChapterOrder: z.number().int().min(1).nullable().optional(),
  clarificationAnswers: z.string().trim().max(1200).optional(),
  provider: z.string().trim().min(1).optional(),
  model: z.string().trim().min(1).optional(),
});

const createTaskBodySchema = z.object({
  kind: z.enum(MANUSCRIPT_REVIEW_TASK_KINDS),
  sourcePage: z.enum(["final_review", "reader", "studio"]).optional(),
  userRequest: z.string().trim().max(1200).nullable().optional(),
  plan: focusedReviewPlanSchema.nullable().optional(),
  fromChapterOrder: z.number().int().min(1).optional(),
  toChapterOrder: z.number().int().min(1).optional(),
  provider: z.string().trim().min(1).optional(),
  model: z.string().trim().min(1).optional(),
});

const dispositionBodySchema = z.object({
  itemKey: z.string().trim().min(1).max(160),
  status: z.enum(REVIEW_ITEM_DISPOSITIONS),
  note: z.string().trim().max(600).optional(),
});

const candidatePreviewBodySchema = z.object({
  chapterOrder: z.number().int().min(1),
  paragraph: z.number().int().positive(),
  issueTitle: z.string().trim().min(1).max(200),
  issueImpact: z.string().trim().max(600).default(""),
  suggestedDirection: z.string().trim().min(1).max(800),
  itemKey: z.string().trim().max(160).optional(),
  provider: z.string().trim().min(1).optional(),
  model: z.string().trim().min(1).optional(),
});

function paramStr(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

export function registerNovelManuscriptReviewRoutes(deps: {
  router: Router;
  idParamsSchema: z.ZodType<{ id: string }>;
}): void {
  const { router, idParamsSchema } = deps;

  router.post(
    "/:id/v1/review-tasks/plan",
    validate({ params: idParamsSchema, body: planBodySchema }),
    async (req, res, next) => {
      try {
        const data = await planFocusedReview({
          novelId: paramStr(req.params.id),
          ...req.body,
        });
        res.json({ success: true, data });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/:id/v1/review-tasks",
    validate({ params: idParamsSchema }),
    async (req, res, next) => {
      try {
        const kindParam = typeof req.query.kind === "string"
          && (MANUSCRIPT_REVIEW_TASK_KINDS as readonly string[]).includes(req.query.kind)
          ? (req.query.kind as (typeof MANUSCRIPT_REVIEW_TASK_KINDS)[number])
          : undefined;
        const limitParam = typeof req.query.limit === "string" && Number.isFinite(Number(req.query.limit))
          ? Number(req.query.limit)
          : undefined;
        const data = await listReviewTasks(paramStr(req.params.id), {
          kind: kindParam,
          limit: limitParam,
        });
        res.json({ success: true, data });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/:id/v1/review-tasks",
    validate({ params: idParamsSchema, body: createTaskBodySchema }),
    async (req, res, next) => {
      try {
        const data = await createAndStartReviewTask({
          novelId: paramStr(req.params.id),
          ...req.body,
        });
        res.status(202).json({ success: true, data });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/:id/v1/review-tasks/:taskId",
    validate({ params: taskParamsSchema }),
    async (req, res, next) => {
      try {
        const data = await projectTaskView(paramStr(req.params.id), paramStr(req.params.taskId));
        res.json({ success: true, data });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/:id/v1/review-tasks/:taskId/pause",
    validate({ params: taskParamsSchema }),
    async (req, res, next) => {
      try {
        const data = await pauseReviewTask(paramStr(req.params.id), paramStr(req.params.taskId));
        res.json({ success: true, data });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/:id/v1/review-tasks/:taskId/resume",
    validate({ params: taskParamsSchema }),
    async (req, res, next) => {
      try {
        const data = await resumeReviewTask(paramStr(req.params.id), paramStr(req.params.taskId));
        res.json({ success: true, data });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/:id/v1/review-tasks/:taskId/cancel",
    validate({ params: taskParamsSchema }),
    async (req, res, next) => {
      try {
        const data = await cancelReviewTask(paramStr(req.params.id), paramStr(req.params.taskId));
        res.json({ success: true, data });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/:id/v1/review-tasks/:taskId/chapters/:chapterId/retry",
    validate({ params: taskChapterParamsSchema }),
    async (req, res, next) => {
      try {
        const data = await retryReviewTaskChapter(
          paramStr(req.params.id),
          paramStr(req.params.taskId),
          paramStr(req.params.chapterId),
        );
        res.json({ success: true, data });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/:id/v1/review-tasks/:taskId/recheck-affected",
    validate({ params: taskParamsSchema }),
    async (req, res, next) => {
      try {
        const data = await recheckAffectedChapters(
          paramStr(req.params.id),
          paramStr(req.params.taskId),
        );
        res.json({ success: true, data });
      } catch (error) {
        next(error);
      }
    },
  );

  router.patch(
    "/:id/v1/review-tasks/:taskId/dispositions",
    validate({ params: taskParamsSchema, body: dispositionBodySchema }),
    async (req, res, next) => {
      try {
        const data = await updateTaskItemDisposition({
          novelId: paramStr(req.params.id),
          taskId: paramStr(req.params.taskId),
          ...req.body,
        });
        res.json({ success: true, data });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/:id/v1/review-tasks/:taskId/candidate-preview",
    validate({ params: taskParamsSchema, body: candidatePreviewBodySchema }),
    async (req, res, next) => {
      try {
        const data = await generateReviewCandidatePreview({
          novelId: paramStr(req.params.id),
          taskId: paramStr(req.params.taskId),
          ...req.body,
        });
        res.json({ success: true, data });
      } catch (error) {
        next(error);
      }
    },
  );
}
