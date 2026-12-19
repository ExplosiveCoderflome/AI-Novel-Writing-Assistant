import { Router } from "express";
import { z } from "zod";
import {
  checkBookPlanningConsistencyInputSchema,
  organizeBookGoalInputSchema,
  saveBookGoalInputSchema,
  suggestBookEndingOptionsInputSchema,
} from "@ai-novel/shared/types/director/bookGoal";
import { saveBookPeakMapInputSchema } from "@ai-novel/shared/types/director/bookPeakMap";
import { authMiddleware } from "../../../middleware/auth";
import { directorBookGoalService } from "./service";

const novelIdSchema = z.string().trim().min(1).max(160);

export function bookGoalRouter() {
  const router = Router();
  router.use(authMiddleware);

  router.get("/novels/:novelId/book-goal", async (req, res, next) => {
    try {
      const novelId = novelIdSchema.parse(req.params.novelId);
      const bookGoal = await directorBookGoalService.getBookGoal(novelId);
      res.json({ success: true, data: { bookGoal } });
    } catch (error) {
      next(error);
    }
  });

  router.put("/novels/:novelId/book-goal", async (req, res, next) => {
    try {
      const novelId = novelIdSchema.parse(req.params.novelId);
      const body = saveBookGoalInputSchema.parse(req.body ?? {});
      const bookGoal = await directorBookGoalService.saveBookGoal(novelId, body.bookGoal);
      res.json({ success: true, data: { bookGoal } });
    } catch (error) {
      next(error);
    }
  });

  router.post("/novels/:novelId/book-goal/organize", async (req, res, next) => {
    try {
      const novelId = novelIdSchema.parse(req.params.novelId);
      const body = organizeBookGoalInputSchema.parse(req.body ?? {});
      const bookGoal = await directorBookGoalService.organizeBookGoal(novelId, body);
      res.json({ success: true, data: { bookGoal } });
    } catch (error) {
      next(error);
    }
  });

  router.post("/novels/:novelId/book-goal/ending-options", async (req, res, next) => {
    try {
      const novelId = novelIdSchema.parse(req.params.novelId);
      const body = suggestBookEndingOptionsInputSchema.parse(req.body ?? {});
      const data = await directorBookGoalService.suggestEndingOptions(novelId, body);
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  });

  router.post("/novels/:novelId/book-goal/check-planning", async (req, res, next) => {
    try {
      const novelId = novelIdSchema.parse(req.params.novelId);
      const body = checkBookPlanningConsistencyInputSchema.parse(req.body ?? {});
      const data = await directorBookGoalService.checkPlanningConsistency(novelId, body);
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  });

  router.put("/novels/:novelId/book-goal/peak-map", async (req, res, next) => {
    try {
      const novelId = novelIdSchema.parse(req.params.novelId);
      const body = saveBookPeakMapInputSchema.parse(req.body ?? {});
      const data = await directorBookGoalService.saveBookPeakMap(novelId, body);
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
