import { Router } from "express";
import { z } from "zod";
import {
  historyReviewRequest,
  learningDecisionSchema,
  personalAuthorMemoryImportRequestSchema,
  personalAuthorMemoryOverviewUpdateSchema,
  personalAuthorPreferenceRuleCreateSchema,
  personalAuthorPreferenceRuleUpdateSchema,
} from "@ai-novel/shared/types/novel/authorPersonalization";
import { authMiddleware } from "../middleware/auth";
import { validate } from "../middleware/validate";
import {
  learnHistory,
  previewHistory,
  decideObservation,
  listObservations,
  createPersonalAuthorPreferenceRule,
  deletePersonalAuthorPreferenceRule,
  exportPersonalAuthorMemory,
  getPersonalAuthorMemoryProfile,
  importPersonalAuthorMemory,
  updatePersonalAuthorMemoryOverview,
  updatePersonalAuthorPreferenceRule,
} from "../services/novel/personalization";

import { trialBooks } from "../services/novel/audition";
import { createResponseAbortController } from "../llm/streaming";

const router = Router();
const ruleIdParamsSchema = z.object({
  ruleId: z.string().trim().min(1).max(120),
});

router.use(authMiddleware);

const historyParams = z.object({ novelId: z.string().trim().min(1).max(180) });
router.get("/history", async (_req, res, next) => {
  try {
    res.set("Cache-Control", "no-store").json({ success: true, data: await trialBooks() });
  } catch (error) { next(error); }
});
router.get("/history/:novelId", validate({ params: historyParams }), async (req, res, next) => {
  try {
    res.set("Cache-Control", "no-store").json({ success: true, data: await previewHistory(String(req.params.novelId)) });
  } catch (error) { next(error); }
});
router.post("/history/:novelId", validate({ params: historyParams, body: historyReviewRequest }), async (req, res, next) => {
  const connection = createResponseAbortController(res);
  try {
    const data = await learnHistory(String(req.params.novelId), req.body, connection.signal);
    if (!connection.isClosed()) res.set("Cache-Control", "no-store").json({ success: true, data });
  } catch (error) { next(error); }
  finally { connection.dispose(); }
});

router.get("/observations", async (_req, res, next) => {
  try {
    res.json({ success: true, data: await listObservations() });
  } catch (error) {
    next(error);
  }
});

router.post("/observations", validate({ body: learningDecisionSchema }), async (req, res, next) => {
  try {
    res.json({ success: true, data: await decideObservation(req.body) });
  } catch (error) {
    next(error);
  }
});

router.get("/", async (_req, res, next) => {
  try {
    const data = await getPersonalAuthorMemoryProfile();
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

router.put(
  "/profile",
  validate({ body: personalAuthorMemoryOverviewUpdateSchema }),
  async (req, res, next) => {
    try {
      const data = await updatePersonalAuthorMemoryOverview(req.body);
      res.json({
        success: true,
        data,
        message: "个人创作记忆设置已保存。",
        uiMessage: { key: "settingsPages:authorMemory.profileSaved" },
      });
    } catch (error) {
      next(error);
    }
  },
);

router.post(
  "/rules",
  validate({ body: personalAuthorPreferenceRuleCreateSchema }),
  async (req, res, next) => {
    try {
      const data = await createPersonalAuthorPreferenceRule(req.body);
      res.status(201).json({
        success: true,
        data,
        message: data.created ? "已保存到我的长期偏好记忆。" : "已合并更新相同的长期偏好记忆。",
        uiMessage: {
          key: data.created
            ? "settingsPages:authorMemory.ruleAdded"
            : "settingsPages:authorMemory.ruleMerged",
        },
      });
    } catch (error) {
      next(error);
    }
  },
);

router.patch(
  "/rules/:ruleId",
  validate({ params: ruleIdParamsSchema, body: personalAuthorPreferenceRuleUpdateSchema }),
  async (req, res, next) => {
    try {
      const data = await updatePersonalAuthorPreferenceRule(String(req.params.ruleId), req.body);
      res.json({
        success: true,
        data,
        message: "个人长期偏好已更新。",
        uiMessage: { key: "settingsPages:authorMemory.ruleUpdated" },
      });
    } catch (error) {
      next(error);
    }
  },
);

router.delete(
  "/rules/:ruleId",
  validate({ params: ruleIdParamsSchema }),
  async (req, res, next) => {
    try {
      const data = await deletePersonalAuthorPreferenceRule(String(req.params.ruleId));
      res.json({
        success: true,
        data,
        message: "个人长期偏好已删除。",
        uiMessage: { key: "settingsPages:authorMemory.ruleDeleted" },
      });
    } catch (error) {
      next(error);
    }
  },
);

router.get("/export", async (_req, res, next) => {
  try {
    const data = await exportPersonalAuthorMemory();
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

router.post(
  "/import",
  validate({ body: personalAuthorMemoryImportRequestSchema }),
  async (req, res, next) => {
    try {
      const data = await importPersonalAuthorMemory(req.body);
      res.json({
        success: true,
        data,
        message: `已导入 ${data.importedCount} 条个人偏好记忆。`,
        uiMessage: {
          key: "settingsPages:authorMemory.imported",
          params: {
            count: data.importedCount,
            skipped: data.skippedDuplicateCount,
            limit: data.skippedLimitCount,
            redLines: data.importedRedLineCount,
            redLineDuplicates: data.skippedDuplicateRedLineCount,
            redLineLimit: data.skippedRedLineLimitCount,
          },
        },
      });
    } catch (error) {
      next(error);
    }
  },
);

export default router;
