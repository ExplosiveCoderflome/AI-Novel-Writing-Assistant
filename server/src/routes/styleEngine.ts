import { Router } from "express";
import type { ApiResponse } from "@ai-novel/shared/types/api";
import { WRITING_LANGUAGES } from "@ai-novel/shared/types/novel";
import { z } from "zod";
import { llmProviderSchema } from "../llm/providerSchema";
import { authMiddleware } from "../middleware/auth";
import { validate } from "../middleware/validate";
import { AntiAiPolicyResolver } from "../services/styleEngine/AntiAiPolicyResolver";
import { AntiAiRuleService } from "../services/styleEngine/AntiAiRuleService";
import { StyleBindingService } from "../services/styleEngine/StyleBindingService";
import { StyleDetectionService } from "../services/styleEngine/StyleDetectionService";
import { StyleGenerationService } from "../services/styleEngine/StyleGenerationService";
import { StyleProfileService } from "../services/styleEngine/StyleProfileService";
import { styleRecommendationService } from "../services/styleEngine/StyleRecommendationService";
import { StyleRewriteService } from "../services/styleEngine/StyleRewriteService";

const router = Router();
const styleProfileService = new StyleProfileService();
const antiAiRuleService = new AntiAiRuleService();
const antiAiPolicyResolver = new AntiAiPolicyResolver();
const styleBindingService = new StyleBindingService();
const styleDetectionService = new StyleDetectionService();
const styleRewriteService = new StyleRewriteService();
const styleGenerationService = new StyleGenerationService();

const idSchema = z.object({ id: z.string().trim().min(1) });
const bindingIdSchema = z.object({ id: z.string().trim().min(1) });
const antiRuleIdSchema = z.object({ id: z.string().trim().min(1) });

const manualProfileSchema = z.object({
  name: z.string().trim().min(1),
  description: z.string().trim().optional(),
  category: z.string().trim().optional(),
  tags: z.array(z.string().trim()).optional(),
  applicableGenres: z.array(z.string().trim()).optional(),
  sourceType: z.enum(["manual", "from_text", "from_book_analysis", "from_knowledge_document", "from_current_work"]).optional(),
  sourceRefId: z.string().trim().optional(),
  sourceContent: z.string().optional(),
  extractedFeatures: z.array(z.object({
    id: z.string().trim().min(1),
    group: z.enum(["narrative", "language", "dialogue", "rhythm", "fingerprint"]),
    label: z.string().trim().min(1),
    description: z.string().trim().min(1),
    evidence: z.string().trim().min(1),
    importance: z.number().min(0).max(1),
    imitationValue: z.number().min(0).max(1),
    transferability: z.number().min(0).max(1),
    fingerprintRisk: z.number().min(0).max(1),
    enabled: z.boolean(),
    selectedDecision: z.enum(["keep", "weaken", "remove"]).optional(),
    keepRulePatch: z.record(z.string(), z.unknown()),
    weakenRulePatch: z.record(z.string(), z.unknown()).optional(),
  })).optional(),
  analysisMarkdown: z.string().optional(),
  narrativeRules: z.record(z.string(), z.unknown()).optional(),
  characterRules: z.record(z.string(), z.unknown()).optional(),
  languageRules: z.record(z.string(), z.unknown()).optional(),
  rhythmRules: z.record(z.string(), z.unknown()).optional(),
  antiAiRuleIds: z.array(z.string().trim()).optional(),
});

const fromBookAnalysisSchema = z.object({
  bookAnalysisId: z.string().trim().min(1),
  name: z.string().trim().min(1),
  provider: llmProviderSchema.optional(),
  model: z.string().trim().optional(),
  temperature: z.number().min(0).max(2).optional(),
});

const fromTemplateSchema = z.object({
  templateId: z.string().trim().min(1),
  name: z.string().trim().optional(),
});

const fromBriefSchema = z.object({
  brief: z.string().trim().min(1),
  name: z.string().trim().min(1).optional(),
  category: z.string().trim().min(1).optional(),
  provider: llmProviderSchema.optional(),
  model: z.string().trim().optional(),
  temperature: z.number().min(0).max(2).optional(),
});

const antiAiRuleSchema = z.object({
  key: z.string().trim().min(1),
  name: z.string().trim().min(1),
  type: z.enum(["forbidden", "risk", "encourage"]),
  severity: z.enum(["low", "medium", "high"]),
  description: z.string().trim().min(1),
  detectPatterns: z.array(z.string().trim()).optional(),
  rewriteSuggestion: z.string().trim().nullable().optional(),
  promptInstruction: z.string().trim().nullable().optional(),
  autoRewrite: z.boolean().optional(),
  enabled: z.boolean().optional(),
  globalBaselineEnabled: z.boolean().optional(),
});

const antiAiRuleUpdateSchema = antiAiRuleSchema.omit({ key: true }).partial().refine(
  (value) => Object.keys(value).length > 0,
  { message: "至少提供一个更新字段。" },
);

const antiAiRuleDraftFieldsSchema = z.object({
  key: z.string().trim(),
  name: z.string().trim(),
  type: z.enum(["forbidden", "risk", "encourage"]),
  severity: z.enum(["low", "medium", "high"]),
  description: z.string().trim(),
  detectPatterns: z.array(z.string().trim()).default([]),
  rewriteSuggestion: z.string().trim().nullable().optional(),
  promptInstruction: z.string().trim().nullable().optional(),
  autoRewrite: z.boolean(),
  enabled: z.boolean(),
  globalBaselineEnabled: z.boolean(),
});

const antiAiRuleFromFeedbackSchema = z.object({
  aiPattern: z.string().trim().min(2).max(260),
  preferred: z.string().trim().max(300).optional(),
  note: z.string().trim().max(240).optional(),
  globalBaselineEnabled: z.boolean().optional(),
});

const antiAiRuleAiDraftSchema = z.object({
  mode: z.enum(["create", "improve"]),
  instruction: z.string().trim().min(1),
  currentRule: antiAiRuleDraftFieldsSchema.optional(),
  provider: llmProviderSchema.optional(),
  model: z.string().trim().optional(),
  temperature: z.number().min(0).max(2).optional(),
});

const bindingSchema = z.object({
  styleProfileId: z.string().trim().min(1),
  targetType: z.enum(["novel", "chapter", "task"]),
  targetId: z.string().trim().min(1),
  priority: z.number().int().min(0).default(1),
  weight: z.number().min(0.3).max(1).default(1),
  enabled: z.boolean().default(true),
});

const bindingQuerySchema = z.object({
  targetType: z.enum(["novel", "chapter", "task"]).optional(),
  targetId: z.string().trim().optional(),
  styleProfileId: z.string().trim().optional(),
});

const effectiveAntiAiRulesQuerySchema = z.object({
  novelId: z.string().trim().optional(),
  chapterId: z.string().trim().optional(),
  styleProfileId: z.string().trim().optional(),
  taskStyleProfileId: z.string().trim().optional(),
  writingLanguage: z.enum(WRITING_LANGUAGES).optional(),
});

const testWriteSchema = z.object({
  writingLanguage: z.enum(WRITING_LANGUAGES).optional(),
  mode: z.enum(["generate", "rewrite"]),
  topic: z.string().trim().optional(),
  sourceText: z.string().optional(),
  targetLength: z.number().int().min(100).max(8000).optional(),
  provider: llmProviderSchema.optional(),
  model: z.string().trim().optional(),
  temperature: z.number().min(0).max(2).optional(),
});

const detectionSchema = z.object({
  writingLanguage: z.enum(WRITING_LANGUAGES).optional(),
  content: z.string().min(1).refine(value => Boolean(value.trim()), "正文不能为空。"),
  styleProfileId: z.string().trim().optional(),
  novelId: z.string().trim().optional(),
  chapterId: z.string().trim().optional(),
  taskStyleProfileId: z.string().trim().optional(),
  previewAntiAiRuleIds: z.array(z.string().trim().min(1)).optional(),
  provider: llmProviderSchema.optional(),
  model: z.string().trim().optional(),
  temperature: z.number().min(0).max(2).optional(),
});

const rewriteSchema = z.object({
  writingLanguage: z.enum(WRITING_LANGUAGES).optional(),
  content: z.string().min(1).refine(value => Boolean(value.trim()), "正文不能为空。"),
  styleProfileId: z.string().trim().optional(),
  novelId: z.string().trim().optional(),
  chapterId: z.string().trim().optional(),
  taskStyleProfileId: z.string().trim().optional(),
  previewAntiAiRuleIds: z.array(z.string().trim().min(1)).optional(),
  issues: z.array(z.object({
    ruleName: z.string().trim().min(1),
    excerpt: z.string().trim().min(1),
    suggestion: z.string().trim().min(1),
  })).max(8).default([]),
  provider: llmProviderSchema.optional(),
  model: z.string().trim().optional(),
  temperature: z.number().min(0).max(2).optional(),
});

const novelRecommendationParamsSchema = z.object({
  id: z.string().trim().min(1),
});

const recommendationRequestSchema = z.object({
  provider: llmProviderSchema.optional(),
  model: z.string().trim().optional(),
  temperature: z.number().min(0).max(2).optional(),
});

router.use(authMiddleware);

router.get("/style-profiles", async (_req, res, next) => {
  try {
    const data = await styleProfileService.listProfiles();
    res.status(200).json({
      success: true,
      data,
      message: "获取写法资产列表成功。",
    } satisfies ApiResponse<typeof data>);
  } catch (error) {
    next(error);
  }
});

router.post("/style-profiles", validate({ body: manualProfileSchema }), async (req, res, next) => {
  try {
    const data = await styleProfileService.createManualProfile(req.body as z.infer<typeof manualProfileSchema>);
    res.status(201).json({
      success: true,
      data,
      message: "创建写法资产成功。",
    } satisfies ApiResponse<typeof data>);
  } catch (error) {
    next(error);
  }
});

router.post("/style-profiles/from-book-analysis", validate({ body: fromBookAnalysisSchema }), async (req, res, next) => {
  try {
    const data = await styleProfileService.createFromBookAnalysis(req.body as z.infer<typeof fromBookAnalysisSchema>);
    res.status(201).json({
      success: true,
      data,
      message: "从拆书生成写法成功。",
    } satisfies ApiResponse<typeof data>);
  } catch (error) {
    next(error);
  }
});

router.post("/style-profiles/from-template", validate({ body: fromTemplateSchema }), async (req, res, next) => {
  try {
    const data = await styleProfileService.createFromTemplate(req.body as z.infer<typeof fromTemplateSchema>);
    res.status(201).json({
      success: true,
      data,
      message: "从模板创建写法成功。",
    } satisfies ApiResponse<typeof data>);
  } catch (error) {
    next(error);
  }
});

router.post("/style-profiles/from-brief", validate({ body: fromBriefSchema }), async (req, res, next) => {
  try {
    const data = await styleProfileService.createFromBrief(req.body as z.infer<typeof fromBriefSchema>);
    res.status(201).json({
      success: true,
      data,
      message: "AI 生成写法成功。",
    } satisfies ApiResponse<typeof data>);
  } catch (error) {
    next(error);
  }
});

router.get("/style-profiles/:id", validate({ params: idSchema }), async (req, res, next) => {
  try {
    const { id } = req.params as z.infer<typeof idSchema>;
    const data = await styleProfileService.getProfileById(id);
    if (!data) {
      res.status(404).json({
        success: false,
        error: "写法资产不存在。", uiMessage: { key: "serviceErrors:routeStyleMissing" },
      } satisfies ApiResponse<null>);
      return;
    }
    res.status(200).json({
      success: true,
      data,
      message: "获取写法资产详情成功。",
    } satisfies ApiResponse<typeof data>);
  } catch (error) {
    next(error);
  }
});

router.put("/style-profiles/:id", validate({ params: idSchema, body: manualProfileSchema.partial() }), async (req, res, next) => {
  try {
    const { id } = req.params as z.infer<typeof idSchema>;
    const data = await styleProfileService.updateProfile(id, req.body as any);
    res.status(200).json({
      success: true,
      data,
      message: "更新写法资产成功。",
    } satisfies ApiResponse<typeof data>);
  } catch (error) {
    next(error);
  }
});

router.delete("/style-profiles/:id", validate({ params: idSchema }), async (req, res, next) => {
  try {
    const { id } = req.params as z.infer<typeof idSchema>;
    await styleProfileService.deleteProfile(id);
    res.status(200).json({
      success: true,
      message: "删除写法资产成功。",
    } satisfies ApiResponse<null>);
  } catch (error) {
    next(error);
  }
});

router.post("/style-profiles/:id/test-write", validate({ params: idSchema, body: testWriteSchema }), async (req, res, next) => {
  try {
    const { id } = req.params as z.infer<typeof idSchema>;
    const data = await styleGenerationService.testWrite({
      styleProfileId: id,
      ...(req.body as z.infer<typeof testWriteSchema>),
    });
    res.status(200).json({
      success: true,
      data,
      message: "试写完成。",
    } satisfies ApiResponse<typeof data>);
  } catch (error) {
    next(error);
  }
});

router.get("/style-templates", async (_req, res, next) => {
  try {
    const data = await styleProfileService.listTemplates();
    res.status(200).json({
      success: true,
      data,
      message: "获取模板成功。",
    } satisfies ApiResponse<typeof data>);
  } catch (error) {
    next(error);
  }
});

router.get("/anti-ai-rules", async (_req, res, next) => {
  try {
    const data = await antiAiRuleService.listRules();
    res.status(200).json({
      success: true,
      data,
      message: "获取反AI规则成功。",
    } satisfies ApiResponse<typeof data>);
  } catch (error) {
    next(error);
  }
});

router.get("/anti-ai-rules/effective", validate({ query: effectiveAntiAiRulesQuerySchema }), async (req, res, next) => {
  try {
    const query = effectiveAntiAiRulesQuerySchema.parse(req.query);
    const data = await antiAiPolicyResolver.resolveEffectiveRules(query);
    res.status(200).json({
      success: true,
      data,
      message: "获取生效反 AI 规则成功。",
    } satisfies ApiResponse<typeof data>);
  } catch (error) {
    next(error);
  }
});

router.post("/anti-ai-rules/ai-draft", validate({ body: antiAiRuleAiDraftSchema }), async (req, res, next) => {
  try {
    const data = await antiAiRuleService.generateAiDraft(req.body as z.infer<typeof antiAiRuleAiDraftSchema>);
    res.status(200).json({
      success: true,
      data,
      message: "反 AI 规则草稿已生成。",
    } satisfies ApiResponse<typeof data>);
  } catch (error) {
    next(error);
  }
});

router.post("/anti-ai-rules/from-feedback", validate({ body: antiAiRuleFromFeedbackSchema }), async (req, res, next) => {
  try {
    const data = await antiAiRuleService.createRuleFromAuthorFeedback(req.body);
    res.status(data.created ? 201 : 200).json({
      success: true,
      data,
      message: data.created ? "已加入全局反 AI 规则。" : "已启用相同的全局反 AI 规则。",
      uiMessage: {
        key: data.created ? "directorNext:readerStudio.preferences.antiAiRuleAdded" : "directorNext:readerStudio.preferences.antiAiRuleUpdated",
      },
    } satisfies ApiResponse<typeof data>);
  } catch (error) {
    next(error);
  }
});

router.post("/anti-ai-rules", validate({ body: antiAiRuleSchema }), async (req, res, next) => {
  try {
    const data = await antiAiRuleService.createRule(req.body as z.infer<typeof antiAiRuleSchema>);
    res.status(201).json({
      success: true,
      data,
      message: "创建反AI规则成功。",
    } satisfies ApiResponse<typeof data>);
  } catch (error) {
    next(error);
  }
});

router.put("/anti-ai-rules/:id", validate({ params: antiRuleIdSchema, body: antiAiRuleUpdateSchema }), async (req, res, next) => {
  try {
    const { id } = req.params as z.infer<typeof antiRuleIdSchema>;
    const data = await antiAiRuleService.updateRule(id, req.body as z.infer<typeof antiAiRuleUpdateSchema>);
    res.status(200).json({
      success: true,
      data,
      message: "更新反AI规则成功。",
    } satisfies ApiResponse<typeof data>);
  } catch (error) {
    next(error);
  }
});

router.get("/style-bindings", validate({ query: bindingQuerySchema }), async (req, res, next) => {
  try {
    const query = bindingQuerySchema.parse(req.query);
    const data = await styleBindingService.listBindings(query);
    res.status(200).json({
      success: true,
      data,
      message: "获取写法绑定成功。",
    } satisfies ApiResponse<typeof data>);
  } catch (error) {
    next(error);
  }
});

router.post("/style-bindings", validate({ body: bindingSchema }), async (req, res, next) => {
  try {
    const data = await styleBindingService.createBinding(req.body as z.infer<typeof bindingSchema>);
    res.status(201).json({
      success: true,
      data,
      message: "创建写法绑定成功。",
    } satisfies ApiResponse<typeof data>);
  } catch (error) {
    next(error);
  }
});

router.delete("/style-bindings/:id", validate({ params: bindingIdSchema }), async (req, res, next) => {
  try {
    const { id } = req.params as z.infer<typeof bindingIdSchema>;
    await styleBindingService.deleteBinding(id);
    res.status(200).json({
      success: true,
      message: "删除写法绑定成功。",
    } satisfies ApiResponse<null>);
  } catch (error) {
    next(error);
  }
});

/*
router.post("/style-profiles/from-extraction", validate({ body: fromExtractionSchema }), async (req, res, next) => {
  try {
    const data = await styleProfileService.createProfileFromExtraction(req.body as z.infer<typeof fromExtractionSchema>);
    res.status(201).json({
      success: true,
      data,
      message: "已按特征选择生成写法资产。",
    } satisfies ApiResponse<typeof data>);
  } catch (error) {
    next(error);
  }
});
*/

router.post("/style-recommendations/novels/:id", validate({
  params: novelRecommendationParamsSchema,
  body: recommendationRequestSchema,
}), async (req, res, next) => {
  try {
    const { id } = req.params as z.infer<typeof novelRecommendationParamsSchema>;
    const data = await styleRecommendationService.recommendForNovel({
      novelId: id,
      ...(req.body as z.infer<typeof recommendationRequestSchema>),
    });
    res.status(200).json({
      success: true,
      data,
      message: "写法推荐已生成。",
    } satisfies ApiResponse<typeof data>);
  } catch (error) {
    next(error);
  }
});

router.post("/style-detection/check", validate({ body: detectionSchema }), async (req, res, next) => {
  try {
    const data = await styleDetectionService.check(req.body as z.infer<typeof detectionSchema>);
    res.status(200).json({
      success: true,
      data,
      message: "写法检测完成。",
    } satisfies ApiResponse<typeof data>);
  } catch (error) {
    next(error);
  }
});

router.post("/style-detection/rewrite", validate({ body: rewriteSchema }), async (req, res, next) => {
  try {
    const data = await styleRewriteService.rewrite(req.body as z.infer<typeof rewriteSchema>);
    res.status(200).json({
      success: true,
      data,
      message: data.content === req.body.content ? "保留原稿，可查看写法建议。" : "局部修订预览已生成。",
    } satisfies ApiResponse<typeof data>);
  } catch (error) {
    next(error);
  }
});

export default router;
