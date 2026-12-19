import { publicErrorMessage } from "../../../../middleware/errorHandler";
import { initSSE } from "../../../../llm/streaming";
import type { Router } from "express";
import type { ApiResponse } from "@ai-novel/shared/types/api";
import { z } from "zod";
import { llmProviderSchema } from "../../../../llm/providerSchema";
import { validate } from "../../../../middleware/validate";
import type { NovelApplicationServices } from "../../../../services/novel/application/NovelApplicationContracts";
import type { VolumePlanDocument } from "@ai-novel/shared/types/novel";
import { NovelVolumeService } from "../../../../services/novel/volume/NovelVolumeService";

const polishVolumeParamsSchema = z.object({
  id: z.string().trim().min(1),
  volumeId: z.string().trim().min(1),
});

export const polishChapterTitlesBodySchema = z.object({
  provider: llmProviderSchema.optional(),
  model: z.string().trim().min(1).optional(),
  temperature: z.number().min(0).max(2).optional(),
  guidance: z.string().trim().max(1000).optional(),
  chapterOrders: z.array(z.number().int().positive()).max(60).optional(),
});

interface RegisterNovelVolumeRoutesInput {
  router: Router;
  novelService: Pick<NovelApplicationServices,
    | "getVolumes"
    | "updateVolumes"
    | "generateVolumes"
    | "listVolumeVersions"
    | "getVolumeVersion"
    | "createVolumeDraft"
    | "activateVolumeVersion"
    | "freezeVolumeVersion"
    | "getVolumeDiff"
    | "analyzeVolumeImpact"
    | "syncVolumeChapters"
    | "migrateLegacyVolumes"
  >;
  idParamsSchema: z.ZodType<{ id: string }>;
  volumeVersionParamsSchema: z.ZodType<{ id: string; versionId: string }>;
  volumeDiffQuerySchema: z.ZodTypeAny;
  volumeDocumentSchema: z.ZodTypeAny;
  volumeDraftSchema: z.ZodTypeAny;
  volumeImpactSchema: z.ZodTypeAny;
  volumeGenerateSchema: z.ZodTypeAny;
  volumeSyncSchema: z.ZodTypeAny;
}

function isHighMemoryVolumeScope(scope: unknown): boolean {
  return scope === "beat_sheet"
    || scope === "chapter_list"
    || scope === "chapter_detail"
    || scope === "rebalance"
    || scope === "volume";
}

function buildSlimVolumeGenerationResponse(
  document: VolumePlanDocument,
): {
  novelId: string;
  workspaceVersion: "v2";
  volumes: VolumePlanDocument["volumes"];
  strategyPlan: VolumePlanDocument["strategyPlan"];
  critiqueReport: null;
  beatSheets: VolumePlanDocument["beatSheets"];
  rebalanceDecisions: VolumePlanDocument["rebalanceDecisions"];
  readiness: VolumePlanDocument["readiness"];
  derivedOutline: "";
  derivedStructuredOutline: "";
  source: VolumePlanDocument["source"];
  activeVersionId: VolumePlanDocument["activeVersionId"];
  warnings?: string[];
  writeGuardSummary?: VolumePlanDocument["writeGuardSummary"];
  slimmed: true;
} {
  return {
    novelId: document.novelId,
    workspaceVersion: document.workspaceVersion,
    volumes: [],
    strategyPlan: null,
    critiqueReport: null,
    beatSheets: [],
    rebalanceDecisions: [],
    readiness: document.readiness,
    derivedOutline: "",
    derivedStructuredOutline: "",
    source: document.source,
    activeVersionId: document.activeVersionId,
    ...(document.warnings?.length ? {warnings: document.warnings} : {}),
    ...(document.writeGuardSummary ? { writeGuardSummary: document.writeGuardSummary } : {}),
    slimmed: true,
  };
}

function shouldUseSlimVolumeGenerationResponse(body: unknown): boolean {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return false;
  }
  const input = body as { scope?: unknown; slimResponse?: unknown };
  return input.slimResponse === true && isHighMemoryVolumeScope(input.scope);
}

export function shouldPersistBeforeSlimVolumeResponse(body: unknown): boolean {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return false;
  }
  const scope = (body as { scope?: unknown }).scope;
  // chapter_list / volume 生成的结果体量大所以走 slim 响应，但客户端拿到 slim 后会
  // 重新读取已落盘的工作区；若此处不先落盘，客户端重读到的就是旧文档，
  // 生成的新标题会被随后的一次“保存旧文档”丢弃（issue #171）。
  return scope === "beat_sheet"
    || scope === "rebalance"
    || scope === "chapter_detail"
    || scope === "chapter_list"
    || scope === "volume";
}

function shouldSyncSlimVolumeResponseToChapterExecution(body: unknown): boolean {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return false;
  }
  const scope = (body as { scope?: unknown }).scope;
  // 客户端随后会重读工作区；先同步执行章节，避免读取时由旧章节标题覆盖生成结果。
  return scope === "chapter_detail" || scope === "chapter_list" || scope === "volume";
}

export function registerNovelVolumeRoutes(input: RegisterNovelVolumeRoutesInput): void {
  const {
    router,
    novelService,
    idParamsSchema,
    volumeVersionParamsSchema,
    volumeDiffQuerySchema,
    volumeDocumentSchema,
    volumeDraftSchema,
    volumeImpactSchema,
    volumeGenerateSchema,
    volumeSyncSchema,
  } = input;

  router.get(
    "/:id/volumes",
    validate({ params: idParamsSchema }),
    async (req, res, next) => {
      try {
        const { id } = req.params as z.infer<typeof idParamsSchema>;
        const data = await novelService.getVolumes(id);
        res.status(200).json({
          success: true,
          data,
          message: "Volume workspace loaded.",
        } satisfies ApiResponse<typeof data>);
      } catch (error) {
        next(error);
      }
    },
  );

  router.put(
    "/:id/volumes",
    validate({ params: idParamsSchema, body: volumeDocumentSchema }),
    async (req, res, next) => {
      try {
        const { id } = req.params as z.infer<typeof idParamsSchema>;
        const data = await novelService.updateVolumes(id, req.body as any);
        res.status(200).json({
          success: true,
          data,
          message: "Volume workspace updated.",
        } satisfies ApiResponse<typeof data>);
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/:id/volumes/generate",
    validate({ params: idParamsSchema, body: volumeGenerateSchema }),
    async (req, res, next) => {
      const streaming = req.get("accept") === "text/event-stream";
      const disposeHeartbeat = streaming ? initSSE(res) : undefined;
      try {
        const { id } = req.params as z.infer<typeof idParamsSchema>;
        const useSlim = shouldUseSlimVolumeGenerationResponse(req.body);
        const persistForSlim = useSlim && shouldPersistBeforeSlimVolumeResponse(req.body);
        const syncForSlim = persistForSlim && shouldSyncSlimVolumeResponseToChapterExecution(req.body);
        const data = await novelService.generateVolumes(id, {
          ...req.body,
          ...((req.body.scope === "chapter_list" || req.body.scope === "volume")
            && (req.body.generationMode ?? "full_volume") === "full_volume"
            ? { persistIntermediateDocuments: true } : {}),
          ...(persistForSlim ? { persistBeforeReturn: true } : {}),
          ...(syncForSlim ? { syncToChapterExecution: true } : {}),
          ...(streaming ? { onPhaseStart: (event: unknown) => {
            res.write(`data: ${JSON.stringify({ type: "progress", event })}\n\n`);
          } } : {}),
        });
        const alreadyPersisted = Boolean(
          data && (data as unknown as Record<symbol, unknown>)[Symbol.for("ai-novel.volumeGenerateAlreadyPersisted")],
        );
        const persistedData = persistForSlim && !alreadyPersisted
          ? await novelService.updateVolumes(id, {
            ...data,
            syncToChapterExecution: syncForSlim,
          })
          : data;
        const responseData = useSlim
          ? buildSlimVolumeGenerationResponse(persistedData)
          : persistedData;
        const response = {
          success: true,
          data: responseData,
          message: "Volume workspace generated.",
        } satisfies ApiResponse<typeof responseData>;
        if (streaming) {
          res.end(`data: ${JSON.stringify({ type: "done", response })}\n\n`);
        } else {
          res.status(200).json(response);
        }
      } catch (error) {
        if (streaming) {
          res.end(`data: ${JSON.stringify({ type: "error", ...publicErrorMessage(error, "章节列表生成失败。", "serviceErrors:chapterList") })}\n\n`);
        } else {
          next(error);
        }
      } finally {
        disposeHeartbeat?.();
      }
    },
  );

  router.post(
    "/:id/volumes/:volumeId/polish-chapter-titles",
    validate({ params: polishVolumeParamsSchema, body: polishChapterTitlesBodySchema }),
    async (req, res, next) => {
      try {
        const { id, volumeId } = req.params as z.infer<typeof polishVolumeParamsSchema>;
        const body = req.body as z.infer<typeof polishChapterTitlesBodySchema>;
        const volumeService = new NovelVolumeService();
        const data = await volumeService.polishChapterTitles(id, volumeId, {
          provider: body.provider,
          model: body.model,
          temperature: body.temperature,
          guidance: body.guidance,
          chapterOrders: body.chapterOrders,
        });
        res.status(200).json({
          success: true,
          data,
          message: data.polishedCount > 0
            ? (data.skippedOrders.length > 0
              ? `已润色 ${data.polishedCount} 个未写章节标题，另有 ${data.skippedOrders.length} 章因期间变动已自动跳过。`
              : `已润色 ${data.polishedCount} 个未写章节标题。`)
            : (data.skippedOrders.some((item) => item.reason === "version_switched")
              ? "润色期间分卷版本已切换，已自动放弃旧版本润色结果。"
              : (data.skippedOrders.length > 0
                ? "润色期间目标章节已有新修改、摘要变动或已写正文，已自动保留最新内容。"
                : "当前未写章节标题已较清晰，无需改动。")),
        } satisfies ApiResponse<typeof data>);
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/:id/volumes/versions/draft",
    validate({ params: idParamsSchema, body: volumeDraftSchema }),
    async (req, res, next) => {
      try {
        const { id } = req.params as z.infer<typeof idParamsSchema>;
        const data = await novelService.createVolumeDraft(id, req.body as any);
        res.status(201).json({
          success: true,
          data,
          message: "Volume draft version created.",
        } satisfies ApiResponse<typeof data>);
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/:id/volumes/versions/:versionId/activate",
    validate({ params: volumeVersionParamsSchema }),
    async (req, res, next) => {
      try {
        const { id, versionId } = req.params as z.infer<typeof volumeVersionParamsSchema>;
        const data = await novelService.activateVolumeVersion(id, versionId);
        res.status(200).json({
          success: true,
          data,
          message: "Volume version activated.",
        } satisfies ApiResponse<typeof data>);
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/:id/volumes/versions/:versionId/freeze",
    validate({ params: volumeVersionParamsSchema }),
    async (req, res, next) => {
      try {
        const { id, versionId } = req.params as z.infer<typeof volumeVersionParamsSchema>;
        const data = await novelService.freezeVolumeVersion(id, versionId);
        res.status(200).json({
          success: true,
          data,
          message: "Volume version frozen.",
        } satisfies ApiResponse<typeof data>);
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/:id/volumes/versions",
    validate({ params: idParamsSchema }),
    async (req, res, next) => {
      try {
        const { id } = req.params as z.infer<typeof idParamsSchema>;
        const data = await novelService.listVolumeVersions(id);
        res.status(200).json({
          success: true,
          data,
          message: "Volume versions loaded.",
        } satisfies ApiResponse<typeof data>);
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/:id/volumes/versions/:versionId",
    validate({ params: volumeVersionParamsSchema }),
    async (req, res, next) => {
      try {
        const { id, versionId } = req.params as z.infer<typeof volumeVersionParamsSchema>;
        const data = await novelService.getVolumeVersion(id, versionId);
        res.status(200).json({
          success: true,
          data,
          message: "Volume version loaded.",
        } satisfies ApiResponse<typeof data>);
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/:id/volumes/versions/:versionId/diff",
    validate({ params: volumeVersionParamsSchema, query: volumeDiffQuerySchema }),
    async (req, res, next) => {
      try {
        const { id, versionId } = req.params as z.infer<typeof volumeVersionParamsSchema>;
        const query = volumeDiffQuerySchema.parse(req.query) as { compareVersion?: number };
        const data = await novelService.getVolumeDiff(id, versionId, query.compareVersion);
        res.status(200).json({
          success: true,
          data,
          message: "Volume diff loaded.",
        } satisfies ApiResponse<typeof data>);
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/:id/volumes/impact-analysis",
    validate({ params: idParamsSchema, body: volumeImpactSchema }),
    async (req, res, next) => {
      try {
        const { id } = req.params as z.infer<typeof idParamsSchema>;
        const data = await novelService.analyzeVolumeImpact(id, req.body as any);
        res.status(200).json({
          success: true,
          data,
          message: "Volume impact analysis completed.",
        } satisfies ApiResponse<typeof data>);
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/:id/volumes/sync-chapters",
    validate({ params: idParamsSchema, body: volumeSyncSchema }),
    async (req, res, next) => {
      try {
        const { id } = req.params as z.infer<typeof idParamsSchema>;
        const data = await novelService.syncVolumeChapters(id, req.body as any);
        res.status(200).json({
          success: true,
          data,
          message: "Volume chapters synchronized.",
        } satisfies ApiResponse<typeof data>);
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/:id/volumes/migrate-legacy",
    validate({ params: idParamsSchema }),
    async (req, res, next) => {
      try {
        const { id } = req.params as z.infer<typeof idParamsSchema>;
        const data = await novelService.migrateLegacyVolumes(id);
        res.status(200).json({
          success: true,
          data,
          message: "Legacy outline migrated to volume workspace.",
        } satisfies ApiResponse<typeof data>);
      } catch (error) {
        next(error);
      }
    },
  );
}
