import { Router } from "express";
import { z } from "zod";
import {
  learningDecisionSchema,
  personalAuthorMemoryImportRequestSchema,
  personalAuthorMemoryOverviewUpdateSchema,
  personalAuthorPreferenceRuleCreateSchema,
  personalAuthorPreferenceRuleUpdateSchema,
} from "@ai-novel/shared/types/novel/authorPersonalization";
import { authMiddleware } from "../middleware/auth";
import { validate } from "../middleware/validate";
import {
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

const router = Router();
const ruleIdParamsSchema = z.object({
  ruleId: z.string().trim().min(1).max(120),
});

router.use(authMiddleware);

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
