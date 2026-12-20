import { Router } from "express";
import type { ApiResponse } from "@ai-novel/shared/types/api";
import { z } from "zod";
import { authMiddleware } from "../middleware/auth";
import { validate } from "../middleware/validate";
import {
  getAutoDirectorChannelSettings,
  saveAutoDirectorChannelSettings,
} from "../services/settings/AutoDirectorChannelSettingsService";
import {
  DIRECTOR_AUTO_APPROVAL_POINTS,
} from "@ai-novel/shared/types/autoDirectorApproval";
import {
  getAutoDirectorApprovalPreferenceSettings,
  saveAutoDirectorApprovalPreferenceSettings,
} from "../services/settings/AutoDirectorApprovalPreferenceService";
import { qualityDebtSettingsService } from "../services/settings/QualityDebtSettingsService";
import { directorIssuePolicySchema } from "@ai-novel/shared/types/directorIssue";
import { directorIssuePolicyService } from "../services/novel/director/issues";

const router = Router();

const autoDirectorChannelSchema = z.object({
  secret: z.string().trim().optional(),
  webhookUrl: z.string().trim().optional(),
  callbackToken: z.string().trim().optional(),
  operatorMapJson: z.string().trim().optional(),
  eventTypes: z.array(z.string().trim().min(1)).optional(),
});

const autoDirectorChannelSettingsSchema = z.object({
  baseUrl: z.union([z.string().trim().url("Base URL is invalid."), z.literal("")]).optional(),
  dingtalk: autoDirectorChannelSchema.optional(),
  wecom: autoDirectorChannelSchema.optional(),
  feishu: z.object({
    enabled: z.boolean().optional(),
    appId: z.string().trim().optional(),
    appSecret: z.string().trim().optional(),
    receiveId: z.string().trim().optional(),
    receiveIdType: z.enum(["chat_id", "open_id", "user_id"]).optional(),
    domain: z.enum(["feishu", "lark"]).optional(),
    operatorMapJson: z.string().trim().optional(),
    eventTypes: z.array(z.string().trim().min(1)).optional(),
  }).optional(),
});

const autoApprovalPointValues = DIRECTOR_AUTO_APPROVAL_POINTS.map((item) => item.code) as [string, ...string[]];

const autoDirectorApprovalPreferenceSchema = z.object({
  approvalPointCodes: z.array(z.enum(autoApprovalPointValues)),
});

const pendingReviewAutoPromotionSchema = z.object({
  enabled: z.boolean(),
  acknowledgedRisks: z.boolean().optional(),
  confirmationText: z.string().trim().optional(),
});

router.use(authMiddleware);

router.get("/issue-policy", async (_req, res, next) => {
  try {
    const data = await directorIssuePolicyService.getGlobalPolicy();
    res.status(200).json({
      success: true,
      data,
      message: "自动导演问题处理规则已加载。",
    } satisfies ApiResponse<typeof data>);
  } catch (error) {
    next(error);
  }
});

router.put(
  "/issue-policy",
  validate({ body: directorIssuePolicySchema }),
  async (req, res, next) => {
    try {
      const data = await directorIssuePolicyService.saveGlobalPolicy(req.body);
      res.status(200).json({
        success: true,
        data,
        message: "自动导演问题处理规则已保存。",
        uiMessage: { key: "settingsPages:issueHandlingRulesSaved" },
      } satisfies ApiResponse<typeof data>);
    } catch (error) {
      next(error);
    }
  },
);

router.get("/channels", async (_req, res, next) => {
  try {
    const data = await getAutoDirectorChannelSettings();
    res.status(200).json({
      success: true,
      data,
      message: "Loaded auto director channel settings.",
    } satisfies ApiResponse<typeof data>);
  } catch (error) {
    next(error);
  }
});

router.put(
  "/channels",
  validate({ body: autoDirectorChannelSettingsSchema }),
  async (req, res, next) => {
    try {
      const body = req.body as z.infer<typeof autoDirectorChannelSettingsSchema>;
      const data = await saveAutoDirectorChannelSettings(body);
      res.status(200).json({
        success: true,
        data,
        message: "Auto director channel settings saved.",
        uiMessage: { key: "settingsPages:directorNotificationChannelsSaved" },
      } satisfies ApiResponse<typeof data>);
    } catch (error) {
      next(error);
    }
  },
);

router.get("/approval-preferences", async (_req, res, next) => {
  try {
    const data = await getAutoDirectorApprovalPreferenceSettings();
    res.status(200).json({
      success: true,
      data,
      message: "Loaded auto director approval preferences.",
    } satisfies ApiResponse<typeof data>);
  } catch (error) {
    next(error);
  }
});

router.put(
  "/approval-preferences",
  validate({ body: autoDirectorApprovalPreferenceSchema }),
  async (req, res, next) => {
    try {
      const body = req.body as z.infer<typeof autoDirectorApprovalPreferenceSchema>;
      const data = await saveAutoDirectorApprovalPreferenceSettings(body);
      res.status(200).json({
        success: true,
        data,
        message: "Auto director approval preferences saved.",
        uiMessage: { key: "settingsPages:approvalPreferencesSaved" },
      } satisfies ApiResponse<typeof data>);
    } catch (error) {
      next(error);
    }
  },
);

router.get("/pending-review-auto-promotion", async (_req, res, next) => {
  try {
    const data = await qualityDebtSettingsService.getAutoPromotionSettings();
    res.status(200).json({
      success: true,
      data,
      message: "待确认状态自动放行设置已加载。",
    } satisfies ApiResponse<typeof data>);
  } catch (error) {
    next(error);
  }
});

router.put(
  "/pending-review-auto-promotion",
  validate({ body: pendingReviewAutoPromotionSchema }),
  async (req, res, next) => {
    try {
      const body = req.body as z.infer<typeof pendingReviewAutoPromotionSchema>;
      const data = await qualityDebtSettingsService.saveAutoPromotionSettings(body);
      res.status(200).json({
        success: true,
        data,
        message: data.enabled ? "待确认状态自动放行已开启。" : "待确认状态自动放行已关闭。",
        uiMessage: {
          key: data.enabled
            ? "settingsPages:pendingReviewAutoPromotionEnabled"
            : "settingsPages:pendingReviewAutoPromotionDisabled",
        },
      } satisfies ApiResponse<typeof data>);
    } catch (error) {
      next(error);
    }
  },
);

export default router;
