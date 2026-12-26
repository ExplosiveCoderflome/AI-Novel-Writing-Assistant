import { Router } from "express";
import { z } from "zod";
import {
  ASSISTANT_KINDS,
  assistantSessionCleanupInputSchema,
  assistantSessionIdParamSchema,
  assistantSessionRetentionPolicySchema,
  compressAssistantSessionInputSchema,
  createAssistantSessionInputSchema,
  prepareAssistantAttachmentInputSchema,
  updateAssistantSessionInputSchema,
} from "@ai-novel/shared/types/assistantEnhancements";
import { authMiddleware } from "../../middleware/auth";
import { prepareUploadedAttachment } from "./attachments";
import { assistantSessionService } from "./service";
import { resolveAssistantVisionCapability } from "./visionCapability";

const kindSchema = z.enum(ASSISTANT_KINDS);
const resourceIdSchema = z.string().trim().min(1).max(160);

export function assistantSessionsRouter() {
  const router = Router();
  router.use(authMiddleware);

  router.get("/retention-policy", async (_req, res, next) => {
    try {
      const data = await assistantSessionService.getRetentionPolicy();
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  });

  router.put("/retention-policy", async (req, res, next) => {
    try {
      const body = assistantSessionRetentionPolicySchema.parse(req.body);
      const data = await assistantSessionService.saveRetentionPolicy(body);
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  });

  router.post("/cleanup", async (req, res, next) => {
    try {
      const body = assistantSessionCleanupInputSchema.parse(req.body ?? {});
      const data = await assistantSessionService.cleanup(body);
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  });

  router.get("/vision-capability", async (req, res, next) => {
    try {
      const assistantKind = kindSchema.parse(req.query.assistantKind);
      const novelId = typeof req.query.novelId === "string" && req.query.novelId.trim()
        ? req.query.novelId.trim()
        : undefined;
      const provider = typeof req.query.provider === "string" && req.query.provider.trim()
        ? req.query.provider.trim()
        : undefined;
      const model = typeof req.query.model === "string" && req.query.model.trim()
        ? req.query.model.trim()
        : undefined;
      const data = await resolveAssistantVisionCapability({ assistantKind, novelId, provider, model });
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  });

  router.post("/attachments/prepare", async (req, res, next) => {
    try {
      const body = prepareAssistantAttachmentInputSchema.parse(req.body);
      const data = await prepareUploadedAttachment(body);
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  });

  router.get("/:assistantKind/:resourceId/sessions", async (req, res, next) => {
    try {
      const kind = kindSchema.parse(req.params.assistantKind);
      const resourceId = resourceIdSchema.parse(req.params.resourceId);
      const data = await assistantSessionService.listSessions(kind, resourceId);
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  });

  router.post("/:assistantKind/:resourceId/sessions", async (req, res, next) => {
    try {
      const kind = kindSchema.parse(req.params.assistantKind);
      const resourceId = resourceIdSchema.parse(req.params.resourceId);
      const body = createAssistantSessionInputSchema.parse(req.body ?? {});
      const data = await assistantSessionService.createSession(kind, resourceId, body);
      res.status(201).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  });

  router.patch("/:assistantKind/:resourceId/sessions/:sessionId", async (req, res, next) => {
    try {
      const kind = kindSchema.parse(req.params.assistantKind);
      const resourceId = resourceIdSchema.parse(req.params.resourceId);
      const sessionId = assistantSessionIdParamSchema.parse(req.params.sessionId);
      const body = updateAssistantSessionInputSchema.parse(req.body ?? {});
      const data = await assistantSessionService.updateSession(kind, resourceId, sessionId, body);
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  });

  router.delete("/:assistantKind/:resourceId/sessions/:sessionId", async (req, res, next) => {
    try {
      const kind = kindSchema.parse(req.params.assistantKind);
      const resourceId = resourceIdSchema.parse(req.params.resourceId);
      const sessionId = assistantSessionIdParamSchema.parse(req.params.sessionId);
      const force = req.query.force === "true";
      await assistantSessionService.deleteSession(kind, resourceId, sessionId, { force });
      res.json({ success: true });
    } catch (error) {
      next(error);
    }
  });

  router.post("/:assistantKind/:resourceId/sessions/:sessionId/compress", async (req, res, next) => {
    try {
      const kind = kindSchema.parse(req.params.assistantKind);
      const resourceId = resourceIdSchema.parse(req.params.resourceId);
      const sessionId = assistantSessionIdParamSchema.parse(req.params.sessionId);
      const body = compressAssistantSessionInputSchema.parse(req.body ?? {});
      const data = await assistantSessionService.compressSession(kind, resourceId, sessionId, body);
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  });

  router.delete("/:assistantKind/:resourceId/sessions/:sessionId/summary", async (req, res, next) => {
    try {
      const kind = kindSchema.parse(req.params.assistantKind);
      const resourceId = resourceIdSchema.parse(req.params.resourceId);
      const sessionId = assistantSessionIdParamSchema.parse(req.params.sessionId);
      await assistantSessionService.clearSessionSummary(kind, resourceId, sessionId);
      res.json({ success: true });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
