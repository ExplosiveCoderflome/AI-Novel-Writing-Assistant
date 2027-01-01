import type { Router } from "express";
import { z } from "zod";
import {
  personalAuthorMemoryImportRequestSchema,
  personalAuthorMemoryOverviewUpdateSchema,
  personalAuthorPreferenceRuleCreateSchema,
  personalAuthorPreferenceRuleUpdateSchema,
} from "@ai-novel/shared/types/novel/authorPersonalization";
import { validate } from "../../middleware/validate";
import {
  createPersonalAuthorPreferenceRule,
  deletePersonalAuthorPreferenceRule,
  exportPersonalAuthorMemory,
  getPersonalAuthorMemoryProfile,
  importPersonalAuthorMemory,
  updatePersonalAuthorMemoryOverview,
  updatePersonalAuthorPreferenceRule,
} from "../../services/novel/personalization";

const ruleIdParamsSchema = z.object({
  ruleId: z.string().trim().min(1).max(120),
});

export function registerAuthorMemoryRoutes(router: Router): void {
  router.get("/author-memory", async (_req, res, next) => {
    try {
      const data = await getPersonalAuthorMemoryProfile();
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  });

  router.put(
    "/author-memory/profile",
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
    "/author-memory/rules",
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
    "/author-memory/rules/:ruleId",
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
    "/author-memory/rules/:ruleId",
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

  router.get("/author-memory/export", async (_req, res, next) => {
    try {
      const data = await exportPersonalAuthorMemory();
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  });

  router.post(
    "/author-memory/import",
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
            },
          },
        });
      } catch (error) {
        next(error);
      }
    },
  );
}
