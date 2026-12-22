import type { Router } from "express";
import { z } from "zod";
import {
  createResponseAbortController,
  runWithRequestAbortSignal,
  streamToSSE,
} from "../../../../llm/streaming";
import { validate } from "../../../../middleware/validate";
import type { ChapterRuntimeCoordinator } from "../../../../services/novel/runtime/ChapterRuntimeCoordinator";
import { chapterRuntimeRequestSchema } from "../../../../services/novel/runtime/chapterRuntimeSchema";
import { stepModuleRunner } from "../../../../services/novel/director/workflowStepRuntime/StepModuleRunner";
import { DIRECTOR_EXECUTION_STEP_IDS } from "../../../../services/novel/director/workflowStepRuntime/directorWorkflowStepIds";

type ChapterStreamResult = Awaited<ReturnType<ChapterRuntimeCoordinator["createChapterStream"]>>;

interface RegisterNovelChapterGenerationRoutesInput {
  router: Router;
  chapterParamsSchema: z.ZodType<{
    id: string;
    chapterId: string;
  }>;
  forwardBusinessError: (error: unknown, next: (err?: unknown) => void) => boolean;
}

export function registerNovelChapterGenerationRoutes(input: RegisterNovelChapterGenerationRoutesInput): void {
  const {
    router,
    chapterParamsSchema,
    forwardBusinessError,
  } = input;

  router.post(
    "/:id/chapters/:chapterId/runtime/run",
    validate({ params: chapterParamsSchema, body: chapterRuntimeRequestSchema }),
    async (req, res, next) => {
      const requestAbort = createResponseAbortController(res);
      try {
        const { id, chapterId } = req.params as z.infer<typeof chapterParamsSchema>;
        const { stream, onDone } = await runWithRequestAbortSignal(requestAbort.signal, () => (
          stepModuleRunner.runStep<ChapterStreamResult>(
            DIRECTOR_EXECUTION_STEP_IDS.chapter_execution,
            {
              novelId: id,
              mode: "manual",
              targetType: "chapter",
              targetChapterId: chapterId,
              stepInput: {
                options: req.body as z.infer<typeof chapterRuntimeRequestSchema>,
                runtimeStream: true,
              },
            },
          )
        ));
        if (requestAbort.isClosed()) {
          await stream[Symbol.asyncIterator]().return?.().catch(() => undefined);
          return;
        }
        await streamToSSE(res, stream, onDone, requestAbort.signal);
      } catch (error) {
        if (requestAbort.isClosed()) {
          return;
        }
        if (forwardBusinessError(error, next)) {
          return;
        }
        next(error);
      } finally {
        requestAbort.dispose();
      }
    },
  );

  router.post(
    "/:id/chapters/:chapterId/generate",
    validate({ params: chapterParamsSchema, body: chapterRuntimeRequestSchema }),
    async (req, res, next) => {
      const requestAbort = createResponseAbortController(res);
      try {
        const { id, chapterId } = req.params as z.infer<typeof chapterParamsSchema>;
        const { stream, onDone } = await runWithRequestAbortSignal(requestAbort.signal, () => (
          stepModuleRunner.runStep<ChapterStreamResult>(
            DIRECTOR_EXECUTION_STEP_IDS.chapter_execution,
            {
              novelId: id,
              mode: "manual",
              targetType: "chapter",
              targetChapterId: chapterId,
              stepInput: req.body as z.infer<typeof chapterRuntimeRequestSchema>,
            },
          )
        ));
        if (requestAbort.isClosed()) {
          await stream[Symbol.asyncIterator]().return?.().catch(() => undefined);
          return;
        }
        await streamToSSE(res, stream, onDone, requestAbort.signal);
      } catch (error) {
        if (requestAbort.isClosed()) {
          return;
        }
        if (forwardBusinessError(error, next)) {
          return;
        }
        next(error);
      } finally {
        requestAbort.dispose();
      }
    },
  );
}
