import type { Router } from "express";
import { z } from "zod";
import { clueScopeSchema, scanClueSchema, type ScanClue } from "@ai-novel/shared/types/novel/laterClues";
import { auditionCommandSchema, requestRecommendationSchema, type AuditionCommand, type RequestRecommendation } from "@ai-novel/shared/types/novel/modelAudition";
import { rechallengeSchema, type RechallengeRequest } from "@ai-novel/shared/types/novel/modelRechallenge";
import { createResponseAbortController } from "../../../../llm/streaming";
import { validate } from "../../../../middleware/validate";
import { actOnTrial, getAuditionInsights, getPassage, getRechallengeBoard, getTrial, latestRechallenge, listTrials, previewClues, recommendWritingModels, scanClues, startRechallenge } from "../../../../services/novel/audition";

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
  router.get(path + "/rechallenge", validate({ params }), async (req, res, next) => {
    try {
      const data = await getRechallengeBoard(String(req.params.id));
      res.set("Cache-Control", "no-store").json({ success: true, data });
    } catch (error) { next(error); }
  });
  router.get(path + "/rechallenge/latest", validate({ params }), async (req, res, next) => {
    try {
      const data = await latestRechallenge(String(req.params.id));
      res.set("Cache-Control", "no-store").json({ success: true, data });
    } catch (error) { next(error); }
  });
  router.post(path + "/rechallenge", validate({ params, body: rechallengeSchema }), async (req, res, next) => {
    const connection = createResponseAbortController(res);
    try {
      const data = await startRechallenge(String(req.params.id), req.body as RechallengeRequest, connection.signal);
      if (!connection.isClosed()) res.set("Cache-Control", "no-store").json({ success: true, data });
    } catch (error) {
      next(error);
    } finally {
      connection.dispose();
    }
  });
  const cluePath = path + "/:trialId/clues";
  const trialParams = params.extend({ trialId: z.string().uuid() });
  const clueQuery = clueScopeSchema.extend({ part: z.string().regex(/^\d{1,6}$/).transform(Number).pipe(clueScopeSchema.shape.part) });
  router.get(cluePath, validate({ params: trialParams, query: clueQuery }), async (req, res, next) => {
    try {
      const data = await previewClues(String(req.params.id), String(req.params.trialId), clueQuery.parse(req.query));
      res.set("Cache-Control", "no-store").json({ success: true, data });
    } catch (error) { next(error); }
  });
  router.post(cluePath, validate({ params: trialParams, body: scanClueSchema }), async (req, res, next) => {
    const connection = createResponseAbortController(res);
    try {
      const data = await scanClues(String(req.params.id), String(req.params.trialId), req.body as ScanClue, connection.signal);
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
