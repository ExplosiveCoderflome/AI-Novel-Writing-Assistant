import { Router } from "express";
import type { ApiResponse } from "@ai-novel/shared/types/api";
import type { TaskKind, TaskStatus, RecoverableTaskListResponse } from "@ai-novel/shared/types/task";
import { z } from "zod";
import { llmProviderSchema } from "../llm/providerSchema";
import { authMiddleware } from "../middleware/auth";
import { validate } from "../middleware/validate";
import { recoveryTaskService } from "../services/task/RecoveryTaskService";
import { AutoDirectorFollowUpActionExecutor } from "../services/task/autoDirectorFollowUps/AutoDirectorFollowUpActionExecutor";
import { AutoDirectorFollowUpService } from "../services/task/autoDirectorFollowUps/AutoDirectorFollowUpService";
import { taskCenterService } from "../services/task/TaskCenterService";

const autoDirectorFollowUpService = new AutoDirectorFollowUpService();
const autoDirectorFollowUpActionExecutor = new AutoDirectorFollowUpActionExecutor();

const kindSchema = z.enum(["book_analysis", "novel_pipeline", "knowledge_document", "image_generation", "agent_run", "novel_workflow", "style_extraction"]);
const statusSchema = z.enum(["queued", "running", "waiting_approval", "succeeded", "failed", "cancelled"]);

const listQuerySchema = z.object({
  kind: kindSchema.optional(),
  status: statusSchema.optional(),
  keyword: z.string().trim().optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  cursor: z.string().trim().optional(),
});

const taskParamsSchema = z.object({
  kind: kindSchema,
  id: z.string().trim().min(1),
});

const retryBodySchema = z.object({
  llmOverride: z.object({
    provider: llmProviderSchema.optional(),
    model: z.string().trim().min(1).optional(),
    temperature: z.number().finite().min(0).max(2).optional(),
  }).optional(),
  resume: z.boolean().optional(),
  batchAlreadyStartedCount: z.number().int().min(0).optional(),
});

const recoveryTaskKindSchema = z.enum(["book_analysis", "novel_pipeline", "image_generation", "novel_workflow", "style_extraction"]);

const recoveryTaskParamsSchema = z.object({
  kind: recoveryTaskKindSchema,
  id: z.string().trim().min(1),
});

const autoDirectorFollowUpParamsSchema = z.object({
  taskId: z.string().trim().min(1),
});

const autoDirectorFollowUpActionBodySchema = z.object({
  actionCode: z.enum([
    "continue_auto_execution",
    "continue_generic",
    "retry_with_task_model",
    "retry_with_route_model",
  ]),
  idempotencyKey: z.string().trim().min(1),
});

export function createTasksRouter(options: {
  projectRecoveryCandidates?: (data: RecoverableTaskListResponse) => Promise<RecoverableTaskListResponse>;
} = {}) {
  const router = Router();
  router.use(authMiddleware);

  router.get("/overview", async (_req, res, next) => {
    try {
      const data = await taskCenterService.getOverview();
      res.status(200).json({
        success: true,
        data,
        message: "Task overview loaded.",
      } satisfies ApiResponse<typeof data>);
    } catch (error) {
      next(error);
    }
  });

  router.get("/recovery-candidates", async (_req, res, next) => {
    try {
      const saved = await recoveryTaskService.listRecoveryCandidates();
      const data = options.projectRecoveryCandidates ? await options.projectRecoveryCandidates(saved) : saved;
      res.status(200).json({
        success: true,
        data,
        message: "Recovery candidates loaded.",
      } satisfies ApiResponse<typeof data>);
    } catch (error) {
      next(error);
    }
  });

  router.post("/recovery-candidates/resume-all", async (_req, res, next) => {
    try {
      const resumed = await recoveryTaskService.startResumeAllRecoveryCandidates();
      res.status(202).json({
        success: true,
        data: { resumed },
        message: "Recovery candidates resume accepted.",
      } satisfies ApiResponse<{ resumed: typeof resumed }>);
    } catch (error) {
      next(error);
    }
  });

  router.post("/recovery-candidates/:kind/:id/resume", validate({ params: recoveryTaskParamsSchema }), async (req, res, next) => {
    try {
      const { kind, id } = req.params as z.infer<typeof recoveryTaskParamsSchema>;
      const command = await recoveryTaskService.startResumeRecoveryCandidate(kind, id);
      const data = { kind, id, command };
      res.status(202).json({
        success: true,
        data,
        message: "Recovery candidate resume accepted.",
      } satisfies ApiResponse<typeof data>);
    } catch (error) {
      next(error);
    }
  });

  router.get("/auto-director-follow-ups/:taskId", validate({ params: autoDirectorFollowUpParamsSchema }), async (req, res, next) => {
    try {
      const { taskId } = req.params as z.infer<typeof autoDirectorFollowUpParamsSchema>;
      const readonly = req.query.revalidate === "true";
      void readonly;
      // Running records and follow-up GET endpoints are strictly read-only.
      const data = await autoDirectorFollowUpService.getDetail(taskId, {
        heal: false,
      });
      if (!data) {
        res.status(404).json({
          success: false,
          error: "Auto director follow-up not found.", uiMessage: { key: "serviceErrors:routeDirectorFollowUpMissing" },
        } satisfies ApiResponse<null>);
        return;
      }
      res.status(200).json({
        success: true,
        data,
        message: "Auto director follow-up loaded.",
      } satisfies ApiResponse<typeof data>);
    } catch (error) {
      next(error);
    }
  });

  router.post("/auto-director-follow-ups/:taskId/actions", validate({
    params: autoDirectorFollowUpParamsSchema,
    body: autoDirectorFollowUpActionBodySchema,
  }), async (req, res, next) => {
    try {
      const { taskId } = req.params as z.infer<typeof autoDirectorFollowUpParamsSchema>;
      const body = req.body as z.infer<typeof autoDirectorFollowUpActionBodySchema>;
      const data = await autoDirectorFollowUpActionExecutor.execute({
        directorTaskId: taskId,
        taskId,
        actionCode: body.actionCode,
        source: "web",
        operatorId: "anonymous",
        idempotencyKey: body.idempotencyKey,
      });
      res.status(200).json({
        success: true,
        data,
        message: data.message,
      } satisfies ApiResponse<typeof data>);
    } catch (error) {
      next(error);
    }
  });

  router.get("/", validate({ query: listQuerySchema }), async (req, res, next) => {
    try {
      const query = listQuerySchema.parse(req.query);
      const data = await taskCenterService.listTasks({
        kind: query.kind as TaskKind | undefined,
        status: query.status as TaskStatus | undefined,
        keyword: query.keyword,
        limit: query.limit,
        cursor: query.cursor,
      });
      res.status(200).json({
        success: true,
        data,
        message: "Tasks loaded.",
      } satisfies ApiResponse<typeof data>);
    } catch (error) {
      next(error);
    }
  });

  router.get("/:kind/:id", validate({ params: taskParamsSchema }), async (req, res, next) => {
    try {
      const { kind, id } = req.params as z.infer<typeof taskParamsSchema>;
      const data = await taskCenterService.getTaskDetail(kind, id);
      if (!data) {
        res.status(404).json({
          success: false,
          error: "Task not found.", uiMessage: { key: "serviceErrors:routeTaskMissing" },
        } satisfies ApiResponse<null>);
        return;
      }
      res.status(200).json({
        success: true,
        data,
        message: "Task loaded.",
      } satisfies ApiResponse<typeof data>);
    } catch (error) {
      next(error);
    }
  });

  router.post("/:kind/:id/retry", validate({ params: taskParamsSchema, body: retryBodySchema }), async (req, res, next) => {
    try {
      const { kind, id } = req.params as z.infer<typeof taskParamsSchema>;
      const body = req.body as z.infer<typeof retryBodySchema>;
      const data = await taskCenterService.retryTask(kind, id, {
        llmOverride: body.llmOverride,
        resume: body.resume,
        batchAlreadyStartedCount: body.batchAlreadyStartedCount,
      });
      res.status(200).json({
        success: true,
        data,
        message: "Task retried.",
      } satisfies ApiResponse<typeof data>);
    } catch (error) {
      next(error);
    }
  });

  router.post("/:kind/:id/cancel", validate({ params: taskParamsSchema }), async (req, res, next) => {
    try {
      const { kind, id } = req.params as z.infer<typeof taskParamsSchema>;
      const data = await taskCenterService.cancelTask(kind, id);
      res.status(200).json({
        success: true,
        data,
        message: "Task cancelled.",
      } satisfies ApiResponse<typeof data>);
    } catch (error) {
      next(error);
    }
  });

  router.delete("/:kind/:id", validate({ params: taskParamsSchema }), async (req, res, next) => {
    try {
      const { kind, id } = req.params as z.infer<typeof taskParamsSchema>;
      await taskCenterService.deleteRecord(kind, id);
      res.status(200).json({ success: true, data: null, message: "记录已删除，已保存的创作成果会保留。" } satisfies ApiResponse<null>);
    } catch (error) {
      next(error);
    }
  });

  router.post("/:kind/:id/archive", validate({ params: taskParamsSchema }), async (req, res, next) => {
    try {
      const { kind, id } = req.params as z.infer<typeof taskParamsSchema>;
      const data = await taskCenterService.archiveTask(kind, id);
      res.status(200).json({
        success: true,
        data,
        message: "Task archived.",
      } satisfies ApiResponse<typeof data>);
    } catch (error) {
      next(error);
    }
  });

  return router;
}

export default createTasksRouter();
