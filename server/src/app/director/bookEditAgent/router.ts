import { Router } from "express";
import { z } from "zod";
import {
  applyBookEditPlanSchema,
  prepareBookEditProseReviewSchema,
  sendBookEditMessageSchema,
} from "@ai-novel/shared/types/director/bookEditAgent";
import { authMiddleware } from "../../../middleware/auth";
import { streamAgentReply } from "../../../modules/agentConversation";
import { bookEditAgentService } from "./service";

const nonEmpty = z.string().trim().min(1).max(160);
const toggleDirectiveSchema = z.object({ enabled: z.boolean() });

export function bookEditAgentRouter() {
  const router = Router();
  router.use(authMiddleware);

  router.get("/novels/:novelId/book-edit-agent", async (req, res, next) => {
    try {
      const novelId = nonEmpty.parse(req.params.novelId);
      const sessionId = typeof req.query.sessionId === "string" && req.query.sessionId.trim()
        ? req.query.sessionId.trim()
        : undefined;
      const data = await bookEditAgentService.getState(novelId, sessionId);
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  });

  router.post("/novels/:novelId/book-edit-agent/messages", async (req, res, next) => {
    try {
      const novelId = nonEmpty.parse(req.params.novelId);
      const body = sendBookEditMessageSchema.parse(req.body);
      const data = await bookEditAgentService.sendMessage(novelId, body);
      res.status(202).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  });

  router.get("/novels/:novelId/book-edit-agent/turns/:turnId/stream", async (req, res, next) => {
    try {
      const novelId = nonEmpty.parse(req.params.novelId);
      const turnId = nonEmpty.parse(req.params.turnId);
      const sessionId = typeof req.query.sessionId === "string" && req.query.sessionId.trim()
        ? req.query.sessionId.trim()
        : undefined;
      const status = await bookEditAgentService.turnStatus(novelId, turnId, sessionId);
      streamAgentReply(res, turnId, status);
    } catch (error) {
      next(error);
    }
  });

  router.post("/novels/:novelId/book-edit-agent/turns/:turnId/interrupt", async (req, res, next) => {
    try {
      const novelId = nonEmpty.parse(req.params.novelId);
      const turnId = nonEmpty.parse(req.params.turnId);
      const sessionId = typeof req.body?.sessionId === "string" && req.body.sessionId.trim()
        ? req.body.sessionId.trim()
        : typeof req.query.sessionId === "string" && req.query.sessionId.trim()
          ? req.query.sessionId.trim()
          : undefined;
      await bookEditAgentService.interruptTurn(novelId, turnId, sessionId);
      res.json({ success: true });
    } catch (error) {
      next(error);
    }
  });

  router.post("/novels/:novelId/book-edit-agent/apply", async (req, res, next) => {
    try {
      const novelId = nonEmpty.parse(req.params.novelId);
      const body = applyBookEditPlanSchema.parse(req.body);
      const data = await bookEditAgentService.applyPlan(novelId, body);
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  });

  router.patch("/novels/:novelId/book-edit-agent/directives/:directiveId", async (req, res, next) => {
    try {
      const novelId = nonEmpty.parse(req.params.novelId);
      const directiveId = nonEmpty.parse(req.params.directiveId);
      const { enabled } = toggleDirectiveSchema.parse(req.body);
      const directives = await bookEditAgentService.toggleDirective(novelId, directiveId, enabled);
      res.json({ success: true, data: { directives } });
    } catch (error) {
      next(error);
    }
  });

  router.delete("/novels/:novelId/book-edit-agent/directives/:directiveId", async (req, res, next) => {
    try {
      const novelId = nonEmpty.parse(req.params.novelId);
      const directiveId = nonEmpty.parse(req.params.directiveId);
      const directives = await bookEditAgentService.removeDirective(novelId, directiveId);
      res.json({ success: true, data: { directives } });
    } catch (error) {
      next(error);
    }
  });

  router.delete("/novels/:novelId/book-edit-agent/queue/:batchId", async (req, res, next) => {
    try {
      const novelId = nonEmpty.parse(req.params.novelId);
      const batchId = nonEmpty.parse(req.params.batchId);
      const queuedBatches = await bookEditAgentService.cancelQueuedBatch(novelId, batchId);
      res.json({ success: true, data: { queuedBatches } });
    } catch (error) {
      next(error);
    }
  });

  router.post("/novels/:novelId/book-edit-agent/prose-review", async (req, res, next) => {
    try {
      const novelId = nonEmpty.parse(req.params.novelId);
      const body = prepareBookEditProseReviewSchema.parse(req.body);
      const items = await bookEditAgentService.prepareProseReview(novelId, body);
      res.json({ success: true, data: { items } });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
