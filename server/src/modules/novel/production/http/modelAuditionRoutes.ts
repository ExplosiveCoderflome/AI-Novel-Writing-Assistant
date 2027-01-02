import type { Router } from "express";
import { z } from "zod";
import { auditionCommandSchema, requestRecommendationSchema, type AuditionCommand, type RequestRecommendation } from "@ai-novel/shared/types/novel/modelAudition";
import { createResponseAbortController } from "../../../../llm/streaming";
import { validate } from "../../../../middleware/validate";
import { actOnTrial, getAuditionInsights, getPassage, getTrial, listTrials, recommendWritingModels } from "../../../../services/novel/audition";

const params = z.object({ id: z.string().trim().min(1) });

export function registerModelAuditionRoutes(router: Router) {
  const path = "/:id/v1/model-auditions";
  router.get(path, validate({ params }), async (req, res, next) => {
    try {
      const data = await listTrials(String(req.params.id));
      res.set("Cache-Control", "no-store").json({ success: true, data });
    } catch (error) { next(error); }
  });
  router.get(path + "/insights", validate({ params }), async (req, res, next) => {
    try {
      const data = await getAuditionInsights(String(req.params.id));
      res.set("Cache-Control", "no-store").json({ success: true, data });
    } catch (error) { next(error); }
  });
  router.post(path + "/recommendations", validate({ params, body: requestRecommendationSchema }), async (req, res, next) => {
    const connection = createResponseAbortController(res);
    try {
      const data = await recommendWritingModels(String(req.params.id), req.body as RequestRecommendation, connection.signal);
      if (!connection.isClosed()) res.set("Cache-Control", "no-store").json({ success: true, data });
    } catch (error) {
      next(error);
    } finally {
      connection.dispose();
    }
  });
  router.get(path + "/:trialId", validate({ params: params.extend({ trialId: z.string().uuid() }) }), async (req, res, next) => {
    try {
      const data = await getTrial(String(req.params.id), String(req.params.trialId));
      res.set("Cache-Control", "no-store").json({ success: true, data });
    } catch (error) { next(error); }
  });
  router.get(path + "/:trialId/passage", validate({ params: params.extend({ trialId: z.string().uuid() }) }), async (req, res, next) => {
    try {
      const data = await getPassage(String(req.params.id), String(req.params.trialId));
      res.set("Cache-Control", "no-store").json({ success: true, data });
    } catch (error) { next(error); }
  });
  router.post(path, validate({ params, body: auditionCommandSchema }), async (req, res, next) => {
    const connection = createResponseAbortController(res);
    try {
      const data = await actOnTrial(String(req.params.id), req.body as AuditionCommand, connection.signal);
      if (!connection.isClosed()) res.set("Cache-Control", "no-store").json({ success: true, data });
    } catch (error) {
      next(error);
    } finally {
      connection.dispose();
    }
  });
}
