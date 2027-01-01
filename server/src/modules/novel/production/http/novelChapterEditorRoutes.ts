import type { Router } from "express";
import type { ApiResponse } from "@ai-novel/shared/types/api";
import { z } from "zod";
import { AppError } from "../../../../middleware/errorHandler";
import { validate } from "../../../../middleware/validate";
import type { NovelApplicationServices } from "../../../../services/novel/application/NovelApplicationContracts";

interface RegisterNovelChapterEditorRoutesInput {
  router: Router;
  novelService: Pick<NovelApplicationServices,
    | "getChapterEditorWorkspace"
    | "previewChapterAiRevision"
    | "previewChapterCursorContinuation"
    | "previewChapterRewrite"
    | "getNovelHumanStyleFeedback"
    | "recordNovelHumanStyleFeedback"
    | "removeNovelHumanStyleFeedback"
  >;
  idParamsSchema: z.ZodType<{ id: string }>;
  chapterParamsSchema: z.ZodType<{ id: string; chapterId: string }>;
  rewritePreviewSchema: z.ZodTypeAny;
  aiRevisionPreviewSchema: z.ZodTypeAny;
  cursorContinuationPreviewSchema: z.ZodTypeAny;
  humanStyleFeedbackSchema: z.ZodTypeAny;
  removeHumanStyleFeedbackSchema: z.ZodTypeAny;
  forwardBusinessError: (error: unknown, next: (err?: unknown) => void) => boolean;
}

export function registerNovelChapterEditorRoutes(input: RegisterNovelChapterEditorRoutesInput): void {
  const {
    router,
    novelService,
    idParamsSchema,
    chapterParamsSchema,
    rewritePreviewSchema,
    aiRevisionPreviewSchema,
    cursorContinuationPreviewSchema,
    humanStyleFeedbackSchema,
    removeHumanStyleFeedbackSchema,
    forwardBusinessError,
  } = input;

  router.get(
    "/:id/chapters/:chapterId/editor/workspace",
    validate({ params: chapterParamsSchema }),
    async (req, res, next) => {
      try {
        const { id, chapterId } = req.params as z.infer<typeof chapterParamsSchema>;
        const forceRefresh = req.query.forceRefresh === "1" || req.query.forceRefresh === "true";
        const data = await novelService.getChapterEditorWorkspace(id, chapterId, forceRefresh ? { forceRefresh: true } : undefined);
        res.status(200).json({
          success: true,
          data,
          message: "Chapter editor workspace loaded.",
        } satisfies ApiResponse<typeof data>);
      } catch (error) {
        if (error instanceof AppError) {
          next(error);
          return;
        }
        if (forwardBusinessError(error, next)) {
          return;
        }
        if (error instanceof Error && ["小说不存在。", "章节不存在。"].includes(error.message)) {
          next(new AppError(error.message, 404, {
            uiMessage: { key: error.message === "小说不存在。" ? "serviceErrors:bookNotFound" : "serviceErrors:chapterNotFound" },
          }));
          return;
        }
        next(error);
      }
    },
  );

  router.post(
    "/:id/chapters/:chapterId/editor/continue-preview",
    validate({ params: chapterParamsSchema, body: cursorContinuationPreviewSchema }),
    async (req, res, next) => {
      try {
        const { id, chapterId } = req.params as z.infer<typeof chapterParamsSchema>;
        const data = await novelService.previewChapterCursorContinuation(id, chapterId, req.body as any);
        res.status(200).json({
          success: true,
          data,
          message: "Chapter editor cursor continuation preview generated.",
        } satisfies ApiResponse<typeof data>);
      } catch (error) {
        if (error instanceof AppError) {
          next(error);
          return;
        }
        if (forwardBusinessError(error, next)) {
          return;
        }
        if (error instanceof Error && ["小说不存在。", "章节不存在。"].includes(error.message)) {
          next(new AppError(error.message, 404, {
            uiMessage: { key: error.message === "小说不存在。" ? "serviceErrors:bookNotFound" : "serviceErrors:chapterNotFound" },
          }));
          return;
        }
        if (
          error instanceof Error
          && [
            "当前章节正文为空，无法发起 AI 续写。请先写下至少一段正文。",
            "正文光标位置已变化，请重新定位光标后再试。",
            "AI 未返回足够的续写候选版本，请重试。",
          ].includes(error.message)
        ) {
          next(new AppError(error.message, 400));
          return;
        }
        next(error);
      }
    },
  );

  router.post(
    "/:id/chapters/:chapterId/editor/ai-revision-preview",
    validate({ params: chapterParamsSchema, body: aiRevisionPreviewSchema }),
    async (req, res, next) => {
      try {
        const { id, chapterId } = req.params as z.infer<typeof chapterParamsSchema>;
        const data = await novelService.previewChapterAiRevision(id, chapterId, req.body as any);
        res.status(200).json({
          success: true,
          data,
          message: "Chapter editor AI revision preview generated.",
        } satisfies ApiResponse<typeof data>);
      } catch (error) {
        if (error instanceof AppError) {
          next(error);
          return;
        }
        if (forwardBusinessError(error, next)) {
          return;
        }
        if (error instanceof Error && ["小说不存在。", "章节不存在。"].includes(error.message)) {
          next(new AppError(error.message, 404, {
            uiMessage: { key: error.message === "小说不存在。" ? "serviceErrors:bookNotFound" : "serviceErrors:chapterNotFound" },
          }));
          return;
        }
        if (
          error instanceof Error
          && [
            "当前章节正文为空，无法发起 AI 修正。",
            "片段修正需要先选中正文内容。",
            "选区范围无效，请重新选择后再试。",
            "选中文本不能为空。",
            "选中文本已发生变化，请重新选择后再试。",
            "请先写下你希望 AI 如何修改。",
            "AI 未返回足够的候选版本，请重试。",
          ].includes(error.message)
            || (error instanceof Error && error.message.includes("整章修正当前限制为"))
        ) {
          next(new AppError(error.message, 400));
          return;
        }
        next(error);
      }
    },
  );

  router.post(
    "/:id/chapters/:chapterId/editor/rewrite-preview",
    validate({ params: chapterParamsSchema, body: rewritePreviewSchema }),
    async (req, res, next) => {
      try {
        const { id, chapterId } = req.params as z.infer<typeof chapterParamsSchema>;
        const data = await novelService.previewChapterRewrite(id, chapterId, req.body as any);
        res.status(200).json({
          success: true,
          data,
          message: "Chapter editor rewrite preview generated.",
        } satisfies ApiResponse<typeof data>);
      } catch (error) {
        if (error instanceof AppError) {
          next(error);
          return;
        }
        if (forwardBusinessError(error, next)) {
          return;
        }
        if (error instanceof Error && ["小说不存在。", "章节不存在。"].includes(error.message)) {
          next(new AppError(error.message, 404, {
            uiMessage: { key: error.message === "小说不存在。" ? "serviceErrors:bookNotFound" : "serviceErrors:chapterNotFound" },
          }));
          return;
        }
        if (
          error instanceof Error
          && [
            "当前章节正文为空，无法发起局部改写。",
            "当前章节正文为空，无法发起 AI 修正。",
            "片段修正需要先选中正文内容。",
            "选区范围无效，请重新选择后再试。",
            "选中文本不能为空。",
            "选中文本已发生变化，请重新选择后再试。",
            "AI 未返回足够的候选版本，请重试。",
          ].includes(error.message)
        ) {
          next(new AppError(error.message, 400));
          return;
        }
        next(error);
      }
    },
  );

  router.get(
    "/:id/human-style-feedback",
    validate({ params: idParamsSchema }),
    async (req, res, next) => {
      try {
        const { id } = req.params as z.infer<typeof idParamsSchema>;
        const data = await novelService.getNovelHumanStyleFeedback(id);
        res.status(200).json({
          success: true,
          data,
          message: "Book human style feedback loaded.",
        } satisfies ApiResponse<typeof data>);
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/:id/chapters/:chapterId/human-style-feedback",
    validate({ params: chapterParamsSchema, body: humanStyleFeedbackSchema }),
    async (req, res, next) => {
      try {
        const { id, chapterId } = req.params as z.infer<typeof chapterParamsSchema>;
        const data = await novelService.recordNovelHumanStyleFeedback(id, chapterId, req.body as any);
        res.status(200).json({
          success: true,
          data,
          message: "Human style feedback saved to book profile.",
        } satisfies ApiResponse<typeof data>);
      } catch (error) {
        next(error);
      }
    },
  );

  router.delete(
    "/:id/human-style-feedback",
    validate({ params: idParamsSchema, body: removeHumanStyleFeedbackSchema }),
    async (req, res, next) => {
      try {
        const { id } = req.params as z.infer<typeof idParamsSchema>;
        const { aiPattern } = req.body as { aiPattern: string };
        const data = await novelService.removeNovelHumanStyleFeedback(id, aiPattern);
        res.status(200).json({
          success: true,
          data,
          message: "Human style feedback removed.",
        } satisfies ApiResponse<typeof data>);
      } catch (error) {
        next(error);
      }
    },
  );
}
