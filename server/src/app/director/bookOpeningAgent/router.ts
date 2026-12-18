import { Router } from "express";
import { z } from "zod";
import {
  createBookOpeningTrialSceneSchema,
  launchBookOpeningSchema,
  sendBookOpeningMessageSchema,
} from "@ai-novel/shared/types/director/bookOpeningAgent";
import { suggestBookEndingOptionsInputSchema } from "@ai-novel/shared/types/director/bookGoal";
import { authMiddleware } from "../../../middleware/auth";
import { streamAgentReply } from "../../../modules/agentConversation";
import { bookOpeningAgentService } from "./service";

const sessionIdSchema = z.string().trim().min(1).max(120).regex(/^[a-zA-Z0-9_-]+$/);
const turnIdSchema = z.string().trim().min(1).max(160);

export function bookOpeningAgentRouter() {
  const router = Router();
  router.use(authMiddleware);

  router.get("/book-opening-agent/sessions", async (_req, res, next) => {
    try {
      const data = await bookOpeningAgentService.listSessions();
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  });

  router.get("/book-opening-agent/sessions/:sessionId", async (req, res, next) => {
    try {
      const sessionId = sessionIdSchema.parse(req.params.sessionId);
      const data = await bookOpeningAgentService.getSession(sessionId);
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  });

  router.post("/book-opening-agent/sessions/:sessionId/messages", async (req, res, next) => {
    try {
      const sessionId = sessionIdSchema.parse(req.params.sessionId);
      const body = sendBookOpeningMessageSchema.parse(req.body);
      const data = await bookOpeningAgentService.sendMessage(sessionId, body);
      res.status(202).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  });

  router.get("/book-opening-agent/sessions/:sessionId/turns/:turnId/stream", async (req, res, next) => {
    try {
      const sessionId = sessionIdSchema.parse(req.params.sessionId);
      const turnId = turnIdSchema.parse(req.params.turnId);
      const status = await bookOpeningAgentService.turnStatus(sessionId, turnId);
      streamAgentReply(res, turnId, status);
    } catch (error) {
      next(error);
    }
  });

  router.post("/book-opening-agent/sessions/:sessionId/turns/:turnId/interrupt", async (req, res, next) => {
    try {
      const sessionId = sessionIdSchema.parse(req.params.sessionId);
      const turnId = turnIdSchema.parse(req.params.turnId);
      await bookOpeningAgentService.interruptTurn(sessionId, turnId);
      res.json({ success: true });
    } catch (error) {
      next(error);
    }
  });

  router.post("/book-opening-agent/sessions/:sessionId/launch", async (req, res, next) => {
    try {
      const sessionId = sessionIdSchema.parse(req.params.sessionId);
      const body = launchBookOpeningSchema.parse(req.body ?? {});
      const data = await bookOpeningAgentService.launch(sessionId, body);
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  });

  router.post("/book-opening-agent/sessions/:sessionId/ending-options", async (req, res, next) => {
    try {
      const sessionId = sessionIdSchema.parse(req.params.sessionId);
      const body = suggestBookEndingOptionsInputSchema.parse(req.body ?? {});
      const data = await bookOpeningAgentService.suggestEndingOptions(sessionId, body);
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  });

  router.post("/book-opening-agent/sessions/:sessionId/trials", async (req, res, next) => {
    try {
      const sessionId = sessionIdSchema.parse(req.params.sessionId);
      const body = createBookOpeningTrialSceneSchema.parse(req.body ?? {});
      const data = await bookOpeningAgentService.createTrialScene(sessionId, body);
      res.status(202).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  });

  router.get("/book-opening-agent/sessions/:sessionId/trials/:trialId/stream", async (req, res, next) => {
    try {
      const sessionId = sessionIdSchema.parse(req.params.sessionId);
      const trialId = turnIdSchema.parse(req.params.trialId);
      const status = await bookOpeningAgentService.trialTurnStatus(sessionId, trialId);
      streamAgentReply(res, trialId, status);
    } catch (error) {
      next(error);
    }
  });

  router.post("/book-opening-agent/sessions/:sessionId/trials/:trialId/interrupt", async (req, res, next) => {
    try {
      const sessionId = sessionIdSchema.parse(req.params.sessionId);
      const trialId = turnIdSchema.parse(req.params.trialId);
      await bookOpeningAgentService.interruptTrialScene(sessionId, trialId);
      res.json({ success: true });
    } catch (error) {
      next(error);
    }
  });

  router.post("/book-opening-agent/sessions/:sessionId/trials/:trialId/adopt", async (req, res, next) => {
    try {
      const sessionId = sessionIdSchema.parse(req.params.sessionId);
      const trialId = turnIdSchema.parse(req.params.trialId);
      const data = await bookOpeningAgentService.adoptTrialScene(sessionId, trialId);
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  });

  router.delete("/book-opening-agent/sessions/:sessionId/trials/adoption", async (req, res, next) => {
    try {
      const sessionId = sessionIdSchema.parse(req.params.sessionId);
      await bookOpeningAgentService.clearAdoptedTrialScene(sessionId);
      res.json({ success: true });
    } catch (error) {
      next(error);
    }
  });

  router.delete("/book-opening-agent/sessions/:sessionId/trials/:trialId", async (req, res, next) => {
    try {
      const sessionId = sessionIdSchema.parse(req.params.sessionId);
      const trialId = turnIdSchema.parse(req.params.trialId);
      await bookOpeningAgentService.deleteTrialScene(sessionId, trialId);
      res.json({ success: true });
    } catch (error) {
      next(error);
    }
  });

  router.delete("/book-opening-agent/sessions/:sessionId/trials", async (req, res, next) => {
    try {
      const sessionId = sessionIdSchema.parse(req.params.sessionId);
      await bookOpeningAgentService.discardAllTrialScenes(sessionId);
      res.json({ success: true });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
