import { Router } from "express";
import { z } from "zod";
import { saveVolumeTensionCurveInputSchema } from "@ai-novel/shared/types/director/volumeTensionCurve";
import { authMiddleware } from "../../../middleware/auth";
import { directorVolumeTensionCurveService } from "./service";

const novelIdSchema = z.string().trim().min(1).max(160);
const volumeIdSchema = z.string().trim().min(1).max(160);

export function volumeTensionCurveRouter() {
  const router = Router();
  router.use(authMiddleware);

  router.put("/novels/:novelId/volumes/:volumeId/tension-curve", async (req, res, next) => {
    try {
      const novelId = novelIdSchema.parse(req.params.novelId);
      const volumeId = volumeIdSchema.parse(req.params.volumeId);
      const body = saveVolumeTensionCurveInputSchema.parse(req.body ?? {});
      const data = await directorVolumeTensionCurveService.saveVolumeTensionCurve(novelId, volumeId, body);
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
