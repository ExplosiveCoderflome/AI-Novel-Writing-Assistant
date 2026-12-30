import { Router } from "express";
import type { ApiResponse } from "@ai-novel/shared/types/api";
import { MAX_MODEL_TOKEN_LIMIT } from "@ai-novel/shared/types/llm";
import {
  BOOK_ANALYSIS_MAX_BUDGET_TOKENS,
  BOOK_ANALYSIS_MIN_BUDGET_TOKENS,
} from "@ai-novel/shared/types/bookAnalysis";
import { z } from "zod";
import { llmProviderSchema } from "../llm/providerSchema";
import { authMiddleware } from "../middleware/auth";
import { validate } from "../middleware/validate";
import { bookAnalysisCharacterRouter } from "../modules/bookAnalysis/http/bookAnalysisCharacterRoutes";
import { forwardBookAnalysisRouteError, runWithHttpRequestAbort } from "../modules/bookAnalysis/http/requestAbort";
import { bookAnalysisService } from "../services/bookAnalysis/BookAnalysisService";

const router = Router();

const providerSchema = llmProviderSchema;
const bookAnalysisStatusSchema = z.enum(["draft", "queued", "running", "succeeded", "failed", "cancelled", "archived"]);
const sectionKeySchema = z.enum([
  "overview",
  "plot_structure",
  "timeline",
  "character_system",
  "worldbuilding",
  "themes",
  "style_technique",
  "market_highlights",
]);

const analysisParamsSchema = z.object({
  id: z.string().trim().min(1),
});

const analysisSectionParamsSchema = z.object({
  id: z.string().trim().min(1),
  sectionKey: sectionKeySchema,
});

const listQuerySchema = z.object({
  keyword: z.string().trim().optional(),
  status: bookAnalysisStatusSchema.optional(),
  documentId: z.string().trim().optional(),
});


const sourceRangeSchema = z.object({
  startChapterIndex: z.number().int().min(0),
  endChapterIndex: z.number().int().min(0),
}).refine((value) => value.endChapterIndex >= value.startChapterIndex, {
  message: "End chapter must be greater than or equal to start chapter.",
});
const budgetTokensFieldSchema = z.number().int().min(BOOK_ANALYSIS_MIN_BUDGET_TOKENS).max(BOOK_ANALYSIS_MAX_BUDGET_TOKENS);

const createSchema = z.object({
  documentId: z.string().trim().min(1),
  versionId: z.string().trim().optional(),
  provider: providerSchema.optional(),
  model: z.string().trim().optional(),
  temperature: z.number().min(0).max(2).optional(),
  maxTokens: z.number().int().min(256).max(MAX_MODEL_TOKEN_LIMIT).optional(),
  budgetTokens: budgetTokensFieldSchema.nullable().optional(),
  userFocusInstruction: z.string().trim().optional(),
  sourceRange: sourceRangeSchema.nullable().optional(),
  includeTimeline: z.boolean().optional().default(false),
  enabledSectionKeys: z.array(sectionKeySchema).min(1).optional(),
});

const publishSchema = z.object({
  novelId: z.string().trim().min(1),
});

const budgetUpdateSchema = z.object({
  budgetTokens: budgetTokensFieldSchema.nullable(),
});

const budgetResumeSchema = z.object({
  budgetTokens: budgetTokensFieldSchema,
});

const rebuildSchema = z.object({ regenerateCompleted: z.boolean().optional() }).optional();

const sectionUpdateSchema = z.object({
  editedContent: z.string().nullable().optional(),
  notes: z.string().nullable().optional(),
  focusInstruction: z.string().nullable().optional(),
  frozen: z.boolean().optional(),
}).refine(
  (value) =>
    value.editedContent !== undefined ||
    value.notes !== undefined ||
    value.focusInstruction !== undefined ||
    value.frozen !== undefined,
  {
    message: "At least one field must be provided.",
  },
);

const sectionRegenerateSchema = z.object({
  focusInstruction: z.string().nullable().optional(),
});

const sectionSupplementSchema = z.object({
  sectionKeys: z.array(sectionKeySchema).min(1),
});

const chapterMicroCreateSchema = z.object({
  chapterIndices: z.array(z.number().int().min(0)).min(1).max(3),
  regenerate: z.boolean().optional().default(false),
  provider: providerSchema.optional(),
  model: z.string().trim().optional(),
});

const sectionOptimizePreviewSchema = z.object({
  currentDraft: z.string(),
  instruction: z.string().trim().min(1),
});

const statusUpdateSchema = z.object({
  status: z.enum(["archived"]),
});

const exportQuerySchema = z.object({
  format: z.enum(["markdown", "json"]).default("markdown"),
});

router.use(authMiddleware);
router.use("/:id/characters", bookAnalysisCharacterRouter);

router.get("/", validate({ query: listQuerySchema }), async (req, res, next) => {
  try {
    const query = listQuerySchema.parse(req.query);
    const data = await bookAnalysisService.listAnalyses(query);
    res.status(200).json({
      success: true,
      data,
      message: "Book analyses loaded.",
    } satisfies ApiResponse<typeof data>);
  } catch (error) {
    next(error);
  }
});

router.post("/", validate({ body: createSchema }), async (req, res, next) => {
  try {
    const body = req.body as z.infer<typeof createSchema>;
    const data = await bookAnalysisService.createAnalysis(body);
    res.status(201).json({
      success: true,
      data,
      message: "Book analysis created.",
    } satisfies ApiResponse<typeof data>);
  } catch (error) {
    next(error);
  }
});

router.get("/:id", validate({ params: analysisParamsSchema }), async (req, res, next) => {
  try {
    const { id } = req.params as z.infer<typeof analysisParamsSchema>;
    const data = await bookAnalysisService.getAnalysisById(id);
    if (!data) {
      res.status(404).json({
        success: false,
        error: "Book analysis not found.", uiMessage: { key: "serviceErrors:bookAnalysisNotFound2" },
      } satisfies ApiResponse<null>);
      return;
    }
    res.status(200).json({
      success: true,
      data,
      message: "Book analysis loaded.",
    } satisfies ApiResponse<typeof data>);
  } catch (error) {
    next(error);
  }
});

router.post("/:id/rebuild", validate({ params: analysisParamsSchema, body: rebuildSchema }), async (req, res, next) => {
  try {
    const { id } = req.params as z.infer<typeof analysisParamsSchema>;
    const body = req.body as z.infer<typeof rebuildSchema>;
    const data = await bookAnalysisService.rebuildAnalysis(id, body?.regenerateCompleted);
    res.status(202).json({
      success: true,
      data,
      message: "Book analysis rebuild queued.",
    } satisfies ApiResponse<typeof data>);
  } catch (error) {
    next(error);
  }
});

router.post("/:id/resume", validate({ params: analysisParamsSchema }), async (req, res, next) => {
  try {
    const { id } = req.params as z.infer<typeof analysisParamsSchema>;
    const data = await bookAnalysisService.resumePendingAnalysis(id);
    res.status(202).json({
      success: true,
      data,
      message: "Book analysis resume queued.",
    } satisfies ApiResponse<typeof data>);
  } catch (error) {
    next(error);
  }
});

router.patch("/:id/budget", validate({ params: analysisParamsSchema, body: budgetUpdateSchema }), async (req, res, next) => {
  try {
    const { id } = req.params as z.infer<typeof analysisParamsSchema>;
    const body = req.body as z.infer<typeof budgetUpdateSchema>;
    const data = await bookAnalysisService.updateBudget(id, body.budgetTokens);
    res.status(200).json({
      success: true,
      data,
      message: "Book analysis budget updated.",
    } satisfies ApiResponse<typeof data>);
  } catch (error) {
    next(error);
  }
});

router.post(
  "/:id/resume-with-budget",
  validate({ params: analysisParamsSchema, body: budgetResumeSchema }),
  async (req, res, next) => {
    try {
      const { id } = req.params as z.infer<typeof analysisParamsSchema>;
      const body = req.body as z.infer<typeof budgetResumeSchema>;
      const data = await bookAnalysisService.resumeWithBudget(id, body.budgetTokens);
      res.status(202).json({
        success: true,
        data,
        message: "Book analysis budget resume queued.",
      } satisfies ApiResponse<typeof data>);
    } catch (error) {
      next(error);
    }
  },
);

router.post("/:id/copy", validate({ params: analysisParamsSchema }), async (req, res, next) => {
  try {
    const { id } = req.params as z.infer<typeof analysisParamsSchema>;
    const data = await bookAnalysisService.copyAnalysis(id);
    res.status(201).json({
      success: true,
      data,
      message: "Book analysis copied.",
    } satisfies ApiResponse<typeof data>);
  } catch (error) {
    next(error);
  }
});

router.post(
  "/:id/publish",
  validate({ params: analysisParamsSchema, body: publishSchema }),
  async (req, res, next) => {
    try {
      const { id } = req.params as z.infer<typeof analysisParamsSchema>;
      const body = req.body as z.infer<typeof publishSchema>;
      const data = await bookAnalysisService.publishToNovelKnowledge(id, body.novelId);
      res.status(200).json({
        success: true,
        data,
        message: "Book analysis published to novel knowledge.",
      } satisfies ApiResponse<typeof data>);
    } catch (error) {
      next(error);
    }
  },
);

router.get(
  "/:id/chapter-micro",
  validate({ params: analysisParamsSchema }),
  async (req, res, next) => {
    try {
      const { id } = req.params as z.infer<typeof analysisParamsSchema>;
      const data = await bookAnalysisService.listChapterMicroAnalyses(id);
      res.status(200).json({
        success: true,
        data,
        message: "Book analysis chapter micro analyses loaded.",
      } satisfies ApiResponse<typeof data>);
    } catch (error) {
      next(error);
    }
  },
);

router.post(
  "/:id/chapter-micro",
  validate({ params: analysisParamsSchema, body: chapterMicroCreateSchema }),
  async (req, res, next) => {
    try {
      const { id } = req.params as z.infer<typeof analysisParamsSchema>;
      const body = req.body as z.infer<typeof chapterMicroCreateSchema>;
      const data = await runWithHttpRequestAbort(
        req,
        res,
        (signal) => bookAnalysisService.analyzeChapterMicro(id, { ...body, signal }),
      );
      if (res.writableEnded || res.destroyed) {
        return;
      }
      res.status(200).json({
        success: true,
        data,
        message: "Book analysis chapter micro analyses generated.",
      } satisfies ApiResponse<typeof data>);
    } catch (error) {
      forwardBookAnalysisRouteError(res, error, next);
    }
  },
);

router.post(
  "/:id/sections/supplement",
  validate({ params: analysisParamsSchema, body: sectionSupplementSchema }),
  async (req, res, next) => {
    try {
      const { id } = req.params as z.infer<typeof analysisParamsSchema>;
      const body = req.body as z.infer<typeof sectionSupplementSchema>;
      const data = await bookAnalysisService.supplementSections(id, body.sectionKeys);
      res.status(202).json({
        success: true,
        data,
        message: "Book analysis section supplement queued.",
      } satisfies ApiResponse<typeof data>);
    } catch (error) {
      next(error);
    }
  },
);

router.post(
  "/:id/sections/:sectionKey/optimize-preview",
  validate({ params: analysisSectionParamsSchema, body: sectionOptimizePreviewSchema }),
  async (req, res, next) => {
    try {
      const { id, sectionKey } = req.params as z.infer<typeof analysisSectionParamsSchema>;
      const body = req.body as z.infer<typeof sectionOptimizePreviewSchema>;
      const data = await runWithHttpRequestAbort(
        req,
        res,
        (signal) => bookAnalysisService.optimizeSectionPreview(id, sectionKey, { ...body, signal }),
      );
      if (res.writableEnded || res.destroyed) {
        return;
      }
      res.status(200).json({
        success: true,
        data,
        message: "Book analysis section optimize preview generated.",
      } satisfies ApiResponse<typeof data>);
    } catch (error) {
      forwardBookAnalysisRouteError(res, error, next);
    }
  },
);

router.post(
  "/:id/sections/:sectionKey/regenerate",
  validate({ params: analysisSectionParamsSchema, body: sectionRegenerateSchema }),
  async (req, res, next) => {
    try {
      const { id, sectionKey } = req.params as z.infer<typeof analysisSectionParamsSchema>;
      const body = req.body as z.infer<typeof sectionRegenerateSchema>;
      const data = await bookAnalysisService.regenerateSection(id, sectionKey, body);
      res.status(202).json({
        success: true,
        data,
        message: "Book analysis section regeneration queued.",
      } satisfies ApiResponse<typeof data>);
    } catch (error) {
      next(error);
    }
  },
);

router.patch(
  "/:id/sections/:sectionKey",
  validate({ params: analysisSectionParamsSchema, body: sectionUpdateSchema }),
  async (req, res, next) => {
    try {
      const { id, sectionKey } = req.params as z.infer<typeof analysisSectionParamsSchema>;
      const body = req.body as z.infer<typeof sectionUpdateSchema>;
      const data = await bookAnalysisService.updateSection(id, sectionKey, body);
      res.status(200).json({
        success: true,
        data,
        message: "Book analysis section updated.",
      } satisfies ApiResponse<typeof data>);
    } catch (error) {
      next(error);
    }
  },
);

router.patch(
  "/:id",
  validate({ params: analysisParamsSchema, body: statusUpdateSchema }),
  async (req, res, next) => {
    try {
      const { id } = req.params as z.infer<typeof analysisParamsSchema>;
      const body = req.body as z.infer<typeof statusUpdateSchema>;
      const data = await bookAnalysisService.updateAnalysisStatus(id, body.status);
      res.status(200).json({
        success: true,
        data,
        message: "Book analysis updated.",
      } satisfies ApiResponse<typeof data>);
    } catch (error) {
      next(error);
    }
  },
);

router.get("/:id/export", validate({ params: analysisParamsSchema, query: exportQuerySchema }), async (req, res, next) => {
  try {
    const { id } = req.params as z.infer<typeof analysisParamsSchema>;
    const query = exportQuerySchema.parse(req.query);
    const data = await bookAnalysisService.buildExportContent(id, query.format);
    res.setHeader("Content-Type", data.contentType);
    res.setHeader("Content-Disposition", `attachment; filename="${encodeURIComponent(data.fileName)}"`);
    res.status(200).send(data.content);
  } catch (error) {
    next(error);
  }
});

export default router;
