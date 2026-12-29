import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { publicErrorMessage } from "./errorPresentation";
import {batchProseReviewSchema, chapterPlanRevisionSchema, reviewAssetEditSchema} from "@ai-novel/shared/types/director/revision";
import {directorChapterBudgetGrantSchema, directorChapterTokenLimitSchema} from "@ai-novel/shared/types/director/chapterBudget";
import {directorUnknownClaimResolutionSchema} from "@ai-novel/shared/types/director/unknownClaims";
import {directorExperimentalOptionsSchema} from "@ai-novel/shared/types/director/experimentalOptions";
import { ActiveRunConflictError, DirectorRunNotFoundError, RecordProjection, readDirectorRuntimeStatus, type CommandService, type DirectorCommand, type EventLog, type ProjectionService, type RunRepository } from "../application";
import type {LegacyRunProjection} from "../legacy";
import type {ResolveDirectorCharacterCandidates} from "@ai-novel/shared/types/director/characterCandidates";
import {DirectorProjectionUnavailableError} from "../application/diagnostics";

export interface DirectorNextHttpDeps {
  commandService: Pick<CommandService, "execute">;
  projectionService: Pick<ProjectionService, "get">;
  runRepository: Pick<RunRepository, "findActiveRunIdByNovel" | "listRunIds" | "getContract" | "getControl">;
  eventLog: Pick<EventLog, "list">;
  legacyProjection?: Pick<LegacyRunProjection, "list">;
  readUsage?: (runId:string,query:{limit?:number;cursor?:string|null})=>Promise<unknown>;
  validateUsageCursor?: (runId: string, cursor: string) => void;
  readNovelInvocation?: (novelId: string, invocationId: string) => Promise<unknown>;
  readNovelUsage?: (novelId: string, query: {limit?: number; cursor?: string; chapterId?: string; stage?: string; provider?: string; model?: string; status?: "completed" | "partial" | "failed"}) => Promise<unknown>;
  readWorkspace?: (novelId: string, options?: { proseMode?: "full" | "summary"; includeChapterIds?: string[]; includeLatestWritten?: boolean }) => Promise<unknown>;
  readWorkspaceStatus?: (novelId: string) => Promise<unknown>;
  readWorkspaceDelta?: (novelId: string, options?: { knownRevision?: string | null; proseMode?: "full" | "summary"; includeChapterIds?: string[]; includeLatestWritten?: boolean }) => Promise<unknown>;
  readWorkspaceChapter?: (novelId: string, chapterId: string) => Promise<unknown>;
  readWorkspaceChaptersBatch?: (novelId: string, options: { ids?: string[]; from?: number; to?: number }) => Promise<unknown>;
  readProductionFlow?: (novelId: string, options?: { chapterId?: string; locale?: "zh-CN" | "en" }) => Promise<unknown>;
  readChapterContractPreview?: (novelId: string, chapterId: string) => Promise<unknown>;
  readChapterChangeReport?: (novelId: string, chapterId: string) => Promise<unknown>;
  retryChapterSync?: (
    novelId: string,
    chapterId: string,
    options?: { steps?: Array<"artifact_sync" | "timeline_sync" | "voice_reverification"> },
  ) => Promise<unknown>;
  annotateVolumeSummaries?: (novelId: string, ids: string[]) => Promise<unknown>;
  readLedgers?: (novelId: string) => Promise<unknown>;
  readBookHistory?: (novelId: string) => Promise<unknown>;
  readBatchStageSummary?: (novelId: string, options?: { from?: number; to?: number }) => Promise<unknown>;
  updateBatchStageSummarySettings?: (novelId: string, input: { autoRunOnBatchComplete: boolean }) => Promise<unknown>;
  generateBatchStageSummary?: (
    novelId: string,
    input: {
      from: number;
      to: number;
      runId?: string | null;
      provider?: string;
      model?: string;
      temperature?: number;
    },
  ) => Promise<unknown>;
  readCharacterAppearances?: (novelId: string, characterId: string) => Promise<unknown>;
  readNovelCharacterAppearances?: (novelId: string) => Promise<unknown>;
  fillInitialCharacterSchedule?: (novelId:string,input:{provider:string;model:string}) => Promise<unknown>;
  enrichWorldMapLayout?: (novelId:string,input:{provider:string;model:string}) => Promise<unknown>;
  readCurrentRunId?: (novelId: string) => Promise<string | null>;
  observeGeneration?: (novelId: string, listener: (snapshot: unknown) => void) => () => void;
  readCharacterCandidates?: (runId: string) => Promise<unknown>;
  resolveCharacterCandidates?: (runId: string, input: ResolveDirectorCharacterCandidates) => Promise<void>;
}

const nonEmpty = z.string().trim().min(1);
const expectedVersion = z.number().int().nonnegative();

const commandBodySchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("open_run"),
    novelId: nonEmpty,
    driver: z.enum(["auto", "assisted"]),
    stepIdsInScope: z.array(nonEmpty).nullable(),
    launchInput: z.object({
      outlineBinding: z.object({bindingId: nonEmpty, revisionId: nonEmpty, sourceDocumentHash: nonEmpty, policyVersion: z.number().int().positive()}).optional(),
      storyInput: nonEmpty,
      estimatedChapterCount: z.number().int().positive(),
      defaultChapterLength: z.number().int().min(500).max(10000).optional(),
      userPreferredVolumeCount: z.number().int().min(1).max(24).optional(),
      polishChapterTitles: z.boolean().optional(),
      chapterTokenLimit: directorChapterTokenLimitSchema.optional(),
      temperature: z.number().min(0).max(2).optional(),
      worldMode: z.enum(["generate", "reuse", "skip"]),
      targetVolumeId: nonEmpty.nullable().optional(),
      targetMode: z.enum(["opening", "selected_volume"]).optional(),
      provider: nonEmpty.optional(),
      model: nonEmpty.optional(),
      executionRange: z.object({from: z.number().int().positive(), to: z.number().int().positive()})
        .refine(range => range.to >= range.from).optional(),
      issuePolicyMode: z.enum(["completion_first", "quality_first"]).optional(),
      experimental: directorExperimentalOptionsSchema.optional(),
    }).optional(),
    idempotencyKey: nonEmpty,
  }),
  z.object({
    type: z.literal("resolve_gate"),
    runId: nonEmpty,
    decision: z.enum(["confirm", "confirm_after_edit", "regenerate"]),
    guidance: z.string().trim().max(6000).optional(),
    chapterPlanEdit: chapterPlanRevisionSchema.optional(),
    proseReview: batchProseReviewSchema.optional(),
    assetEdit: reviewAssetEditSchema.optional(),
    expectedVolumePlanVersionId: nonEmpty.max(160).optional(),
    expectedVersion,
    idempotencyKey: nonEmpty,
  }),
  z.object({ type: z.literal("resume"), runId: nonEmpty, expectedVersion, idempotencyKey: nonEmpty, chapterBudget: directorChapterBudgetGrantSchema.optional(), resolveUnknownClaims: directorUnknownClaimResolutionSchema.optional() }),
  z.object({type: z.literal("retry_start"), runId: nonEmpty, expectedVersion, idempotencyKey: nonEmpty}),
  z.object({type: z.literal("pause"), runId: nonEmpty, expectedVersion, idempotencyKey: nonEmpty}),
  z.object({
    type: z.literal("handoff"),
    runId: nonEmpty,
    toDriver: z.enum(["auto", "assisted"]),
    expectedVersion,
    idempotencyKey: nonEmpty,
  }),
  z.object({ type: z.literal("cancel"), runId: nonEmpty, expectedVersion, idempotencyKey: nonEmpty }),
]);

const querySchema = z.object({
  needsAttention: z.preprocess(
    (value) => (value === "true" ? true : value === "false" ? false : value),
    z.boolean().optional(),
  ),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

function sendValidationError(res: Response, error: z.ZodError): void {
  void error;
  res.status(400).json({ success: false, error: "请求参数校验失败。", message: "请检查请求参数后重试。", uiMessage: { key: "errors:validationFailed" }, uiDetails: [{ key: "serviceErrors:checkParameters" }] });
}

function sendKnownError(res: Response, error: unknown): boolean {
  if (error instanceof DirectorProjectionUnavailableError) {
    res.status(503).json({success: false, error: error.message, code: error.code, uiMessage: {key: "serviceErrors:projectionUnavailable"}});
    return true;
  }
  if (error instanceof DirectorRunNotFoundError) {
    res.status(404).json({ success: false, error: "找不到对应的创作记录。", uiMessage: { key: "serviceErrors:noRun" } });
    return true;
  }
  if (error instanceof ActiveRunConflictError) {
    res.status(409).json({
      success: false,
      error: error.message,
      code: "ACTIVE_RUN_CONFLICT",
      uiMessage: { key: "serviceErrors:activeRunConflict" },
      activeRunId: error.activeRunId,
    });
    return true;
  }
  if (error && typeof error === "object" && "statusCode" in error) {
    const statusCode = (error as { statusCode?: unknown }).statusCode;
    if (typeof statusCode === "number" && Number.isInteger(statusCode) && statusCode >= 400 && statusCode < 500) {
      res.status(statusCode).json({ success: false, ...publicErrorMessage(error, "请求无法处理。", "serviceErrors:request") });
      return true;
    }
  }
  return false;
}

function asyncRoute(
  handler: (req: Request, res: Response, next: NextFunction) => Promise<void>,
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    void handler(req, res, next).catch(next);
  };
}

export function createDirectorNextRouter(deps: DirectorNextHttpDeps): Router {
  const router = Router();
  router.post("/novels/:novelId/character-appearances/initial-schedule", asyncRoute(async (req,res)=>{
    const id=nonEmpty.safeParse(req.params.novelId);
    const body=z.object({provider:nonEmpty,model:nonEmpty}).strict().safeParse(req.body);
    if(!id.success) {sendValidationError(res,id.error);return;}
    if(!body.success) {sendValidationError(res,body.error);return;}
    if(!deps.fillInitialCharacterSchedule) {res.status(404).json({success:false});return;}
    res.json({success:true,data:await deps.fillInitialCharacterSchedule(id.data,body.data)});
  }));
  router.post("/novels/:novelId/world-map/enrich-layout", asyncRoute(async (req,res)=>{
    const id=nonEmpty.safeParse(req.params.novelId);
    const body=z.object({provider:nonEmpty,model:nonEmpty}).strict().safeParse(req.body);
    if(!id.success) {sendValidationError(res,id.error);return;}
    if(!body.success) {sendValidationError(res,body.error);return;}
    if(!deps.enrichWorldMapLayout) {res.status(404).json({success:false});return;}
    res.json({success:true,data:await deps.enrichWorldMapLayout(id.data,body.data)});
  }));
  router.get("/novels/:novelId/character-appearances", asyncRoute(async (req, res) => {
    const id = nonEmpty.safeParse(req.params.novelId);
    if (!id.success) {sendValidationError(res, id.error); return;}
    if (!deps.readNovelCharacterAppearances) {res.status(404).json({success: false}); return;}
    res.json({success: true, data: await deps.readNovelCharacterAppearances(id.data)});
  }));
  router.get("/novels/:novelId/characters/:characterId/appearances", asyncRoute(async (req, res) => {
    const params = z.object({novelId: nonEmpty, characterId: nonEmpty}).safeParse(req.params);
    if (!params.success) {sendValidationError(res, params.error); return;}
    if (!deps.readCharacterAppearances) {res.status(404).json({success: false}); return;}
    res.json({success: true, data: await deps.readCharacterAppearances(params.data.novelId, params.data.characterId)});
  }));
  const records = new RecordProjection({projectionService: deps.projectionService, runRepository: deps.runRepository});
  router.get("/runs/:runId/character-candidates", asyncRoute(async (req, res) => {
    const id = nonEmpty.safeParse(req.params.runId);
    if (!id.success) {sendValidationError(res, id.error); return;}
    if (!deps.readCharacterCandidates) {res.status(404).json({success: false}); return;}
    res.json({success: true, data: await deps.readCharacterCandidates(id.data)});
  }));
  router.post("/runs/:runId/character-candidates", asyncRoute(async (req, res) => {
    const id = nonEmpty.safeParse(req.params.runId);
    const body = z.object({reviewId: nonEmpty, revision: expectedVersion, contentHash: nonEmpty,
      decisions: z.array(z.object({candidateId: nonEmpty, action: z.enum(["create", "merge", "ignore"]), targetId: nonEmpty.optional()})).min(1).max(100),
    }).safeParse(req.body);
    if (!id.success) {sendValidationError(res, id.error); return;}
    if (!body.success) {sendValidationError(res, body.error); return;}
    if (!deps.resolveCharacterCandidates) {res.status(404).json({success: false}); return;}
    await deps.resolveCharacterCandidates(id.data, body.data);
    res.json({success: true});
  }));
  router.get("/novels/:novelId/generation-stream", (req, res) => {
    const id = nonEmpty.safeParse(req.params.novelId);
    if (!id.success) { sendValidationError(res, id.error); return; }
    if (!deps.observeGeneration) { res.status(404).json({success:false,error:"正文预览入口未配置。", uiMessage: { key: "serviceErrors:routePreviewUnavailable" }}); return; }
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders();
    let latest: unknown = null;
    let pending = false;
    const send = () => {
      pending = false;
      if (!res.destroyed && !res.writableEnded && !res.write(`data: ${JSON.stringify(latest)}\n\n`)) res.end();
    };
    const unsubscribe = deps.observeGeneration(id.data, snapshot => { latest = snapshot; pending = true; });
    send(); // Full snapshot on reconnect; subsequent frames are coalesced.
    const flush = setInterval(() => { if (pending) send(); }, 80);
    const heartbeat = setInterval(() => {
      if (!res.destroyed && !res.writableEnded && !res.write(": keep-alive\n\n")) res.end();
    }, 15_000);
    res.on("close", () => { clearInterval(flush); clearInterval(heartbeat); unsubscribe(); });
  });
  const parseCommaIds = (raw: unknown): string[] | undefined => {
    if (typeof raw !== "string") return undefined;
    const ids = raw.split(",").map((part) => part.trim()).filter(Boolean);
    return ids.length ? ids : undefined;
  };
  const optionalBoolFlag = z.preprocess(
    (value) => (value === "1" || value === "true" ? true : value === "0" || value === "false" ? false : value),
    z.boolean().optional(),
  );
  const workspaceProseQuerySchema = z.object({
    proseMode: z.enum(["full", "summary"]).optional(),
    includeChapterIds: z.string().max(4000).optional(),
    includeLatestWritten: optionalBoolFlag,
  });

  router.get("/novels/:novelId/workspace",asyncRoute(async(req,res)=>{
    const id=nonEmpty.safeParse(req.params.novelId);
    const query=workspaceProseQuerySchema.safeParse(req.query);
    if (!id.success) {sendValidationError(res,id.error);return;}
    if (!query.success) {sendValidationError(res,query.error);return;}
    if (!deps.readWorkspace) {res.status(404).json({success:false,error:"小说内容入口未配置。", uiMessage: { key: "serviceErrors:routeBookUnavailable" }});return;}
    const includeChapterIds = parseCommaIds(query.data.includeChapterIds);
    if (includeChapterIds && includeChapterIds.length > 20) {
      res.status(400).json({success:false,error:"单次内联读取章节数超过上限。", uiMessage: { key: "serviceErrors:routeInlineLimit" }});
      return;
    }
    try {
      res.json({success:true,data:await deps.readWorkspace(id.data,{
        proseMode: query.data.proseMode,
        includeChapterIds,
        includeLatestWritten: query.data.includeLatestWritten,
      })});
    } catch (error) { if (!sendKnownError(res,error)) throw error; }
  }));
  router.get("/novels/:novelId/workspace/status",asyncRoute(async(req,res)=>{
    const id=nonEmpty.safeParse(req.params.novelId);
    if (!id.success) {sendValidationError(res,id.error);return;}
    if (!deps.readWorkspaceStatus) {res.status(404).json({success:false,error:"工作台状态入口未配置。", uiMessage: { key: "serviceErrors:routeWorkspaceStatus" }});return;}
    try {
      res.json({success:true,data:await deps.readWorkspaceStatus(id.data)});
    } catch (error) { if (!sendKnownError(res,error)) throw error; }
  }));
  router.get("/novels/:novelId/workspace/delta",asyncRoute(async(req,res)=>{
    const id=nonEmpty.safeParse(req.params.novelId);
    const query=workspaceProseQuerySchema.extend({
      knownRevision: z.string().trim().min(1).max(128).optional(),
    }).safeParse(req.query);
    if (!id.success) {sendValidationError(res,id.error);return;}
    if (!query.success) {sendValidationError(res,query.error);return;}
    if (!deps.readWorkspaceDelta) {res.status(404).json({success:false,error:"工作台增量刷新入口未配置。", uiMessage: { key: "serviceErrors:routeWorkspaceDelta" }});return;}
    const includeChapterIds = parseCommaIds(query.data.includeChapterIds);
    if (includeChapterIds && includeChapterIds.length > 20) {
      res.status(400).json({success:false,error:"单次内联读取章节数超过上限。", uiMessage: { key: "serviceErrors:routeInlineLimit" }});
      return;
    }
    try {
      res.json({success:true,data:await deps.readWorkspaceDelta(id.data,{
        knownRevision: query.data.knownRevision ?? null,
        proseMode: query.data.proseMode,
        includeChapterIds,
        includeLatestWritten: query.data.includeLatestWritten,
      })});
    } catch (error) { if (!sendKnownError(res,error)) throw error; }
  }));
  router.get("/novels/:novelId/workspace/chapters",asyncRoute(async(req,res)=>{
    const id=nonEmpty.safeParse(req.params.novelId);
    const query=z.object({
      ids: z.string().max(8000).optional(),
      from: z.coerce.number().int().positive().optional(),
      to: z.coerce.number().int().positive().optional(),
    }).safeParse(req.query);
    if (!id.success) {sendValidationError(res,id.error);return;}
    if (!query.success) {sendValidationError(res,query.error);return;}
    if (!deps.readWorkspaceChaptersBatch) {res.status(404).json({success:false,error:"批量章节正文读取入口未配置。", uiMessage: { key: "serviceErrors:routeBatchRead" }});return;}
    const ids = parseCommaIds(query.data.ids);
    const hasRange = typeof query.data.from === "number" && typeof query.data.to === "number";
    if (!ids?.length && !hasRange) {
      res.status(400).json({success:false,error:"请提供章节 ID 或章节范围。", uiMessage: { key: "serviceErrors:routeSpecifyChapters" }});
      return;
    }
    if ((typeof query.data.from === "number") !== (typeof query.data.to === "number")) {
      res.status(400).json({success:false,error:"章节范围参数不完整。", uiMessage: { key: "serviceErrors:routeIncompleteRange" }});
      return;
    }
    if (ids && ids.length > 50) {
      res.status(400).json({success:false,error:"单次最多读取 50 章正文。", uiMessage: { key: "serviceErrors:routeReadLimit" }});
      return;
    }
    if (hasRange && (query.data.to! < query.data.from! || query.data.to! - query.data.from! + 1 > 50)) {
      res.status(400).json({success:false,error:"单次最多读取 50 章正文。", uiMessage: { key: "serviceErrors:routeReadLimit" }});
      return;
    }
    try {
      res.json({success:true,data:await deps.readWorkspaceChaptersBatch(id.data,{ids,from:query.data.from,to:query.data.to})});
    } catch (error) { if (!sendKnownError(res,error)) throw error; }
  }));
  router.get("/novels/:novelId/workspace/chapters/:chapterId",asyncRoute(async(req,res)=>{
    const params=z.object({novelId:nonEmpty,chapterId:nonEmpty}).safeParse(req.params);
    if (!params.success) {sendValidationError(res,params.error);return;}
    if (!deps.readWorkspaceChapter) {res.status(404).json({success:false,error:"单章正文读取入口未配置。", uiMessage: { key: "serviceErrors:routeChapterRead" }});return;}
    try {
      res.json({success:true,data:await deps.readWorkspaceChapter(params.data.novelId,params.data.chapterId)});
    } catch (error) { if (!sendKnownError(res,error)) throw error; }
  }));
  router.get("/novels/:novelId/production-flow",asyncRoute(async(req,res)=>{
    const id=nonEmpty.safeParse(req.params.novelId);
    const query=z.object({
      chapterId:nonEmpty.max(160).optional(),
      lang:z.enum(["zh-CN","en"]).optional(),
    }).safeParse(req.query);
    if (!id.success) {sendValidationError(res,id.error);return;}
    if (!query.success) {sendValidationError(res,query.error);return;}
    if (!deps.readProductionFlow) {res.status(404).json({success:false,error:"创作流程图入口未配置。", uiMessage: { key: "serviceErrors:routeFlowUnavailable" }});return;}
    const acceptLang = typeof req.headers["accept-language"] === "string" ? req.headers["accept-language"].toLowerCase() : "";
    const locale: "zh-CN" | "en" = query.data.lang ?? (acceptLang.startsWith("en") ? "en" : "zh-CN");
    try {
      res.json({success:true,data:await deps.readProductionFlow(id.data,{chapterId:query.data.chapterId,locale})});
    } catch (error) { if (!sendKnownError(res,error)) throw error; }
  }));
  router.get("/novels/:novelId/chapters/:chapterId/contract-preview",asyncRoute(async(req,res)=>{
    const ids = z.object({novelId:nonEmpty,chapterId:nonEmpty}).safeParse(req.params);
    if (!ids.success) {sendValidationError(res,ids.error);return;}
    if (!deps.readChapterContractPreview) {res.status(404).json({success:false,error:"写作合同预览不可用。", uiMessage: { key: "serviceErrors:routeContractPreview" }});return;}
    res.json({success:true,data:await deps.readChapterContractPreview(ids.data.novelId,ids.data.chapterId)});
  }));
  router.get("/novels/:novelId/chapters/:chapterId/change-report",asyncRoute(async(req,res)=>{
    const ids = z.object({novelId:nonEmpty,chapterId:nonEmpty}).safeParse(req.params);
    if (!ids.success) {sendValidationError(res,ids.error);return;}
    if (!deps.readChapterChangeReport) {res.status(404).json({success:false,error:"章节变化报告暂不可用。", uiMessage: { key: "serviceErrors:routeChangeReport" }});return;}
    try {
      res.json({success:true,data:await deps.readChapterChangeReport(ids.data.novelId,ids.data.chapterId)});
    } catch (error) { if (!sendKnownError(res,error)) throw error; }
  }));
  router.post("/novels/:novelId/chapters/:chapterId/retry-sync",asyncRoute(async(req,res)=>{
    const ids = z.object({novelId:nonEmpty,chapterId:nonEmpty}).safeParse(req.params);
    const body = z.object({
      steps: z.array(z.enum(["artifact_sync", "timeline_sync", "voice_reverification"])).max(3).optional(),
    }).safeParse(req.body ?? {});
    if (!ids.success) {sendValidationError(res,ids.error);return;}
    if (!body.success) {sendValidationError(res,body.error);return;}
    if (!deps.retryChapterSync) {res.status(404).json({success:false,error:"章节资料补做入口暂不可用。", uiMessage: { key: "serviceErrors:routeResyncUnavailable" }});return;}
    try {
      res.json({success:true,data:await deps.retryChapterSync(ids.data.novelId,ids.data.chapterId,body.data)});
    } catch (error) { if (!sendKnownError(res,error)) throw error; }
  }));
  router.post("/novels/:novelId/volume-summary-emphasis",asyncRoute(async(req,res)=>{
    const id = nonEmpty.safeParse(req.params.novelId);
    if (!id.success) {sendValidationError(res,id.error);return;}
    const input = z.object({volumeIds:z.array(nonEmpty).min(1).max(8)}).safeParse(req.body);
    if (!input.success) {sendValidationError(res,input.error);return;}
    if (!deps.annotateVolumeSummaries) {res.status(404).json({success:false,error:"卷纲重点标注不可用。", uiMessage: { key: "serviceErrors:routeHighlightsUnavailable" }});return;}
    res.json({success:true,data:await deps.annotateVolumeSummaries(id.data, input.data.volumeIds)});
  }));
  router.get("/novels/:novelId/ledgers",asyncRoute(async(req,res)=>{
    const id=nonEmpty.safeParse(req.params.novelId);
    if (!id.success) {sendValidationError(res,id.error);return;}
    if (!deps.readLedgers) {res.status(404).json({success:false,error:"本书伏笔与资源读取入口不可用。", uiMessage: { key: "serviceErrors:routeAssetsUnavailable" }});return;}
    res.json({success:true,data:await deps.readLedgers(id.data)});
  }));
  router.get("/novels/:novelId/history",asyncRoute(async(req,res)=>{
    const id=nonEmpty.safeParse(req.params.novelId);
    if (!id.success) {sendValidationError(res,id.error);return;}
    if (!deps.readBookHistory) {res.status(404).json({success:false,error:"作品创作历史暂不可读取。", uiMessage: { key: "serviceErrors:routeHistoryUnavailable" }});return;}
    try {
      res.json({success:true,data:await deps.readBookHistory(id.data)});
    } catch (error) { if (!sendKnownError(res,error)) throw error; }
  }));
  router.get("/novels/:novelId/batch-stage-summary",asyncRoute(async(req,res)=>{
    const id=nonEmpty.safeParse(req.params.novelId);
    const query=z.object({
      from: z.coerce.number().int().positive().optional(),
      to: z.coerce.number().int().positive().optional(),
    }).safeParse(req.query);
    if (!id.success) {sendValidationError(res,id.error);return;}
    if (!query.success) {sendValidationError(res,query.error);return;}
    if ((typeof query.data.from === "number") !== (typeof query.data.to === "number")) {
      res.status(400).json({success:false,error:"章节范围参数不完整。", uiMessage: { key: "serviceErrors:routeIncompleteRange" }});
      return;
    }
    if (typeof query.data.from === "number" && typeof query.data.to === "number" && query.data.to < query.data.from) {
      res.status(400).json({success:false,error:"结束章节不能早于起始章节。", uiMessage: { key: "serviceErrors:theLastChapterMustBeAtOrAfterTheFirst" }});
      return;
    }
    if (!deps.readBatchStageSummary) {res.status(404).json({success:false,error:"阶段复盘读取入口暂不可用。", uiMessage: { key: "serviceErrors:routeRecapRead" }});return;}
    try {
      res.json({success:true,data:await deps.readBatchStageSummary(id.data,{from:query.data.from,to:query.data.to})});
    } catch (error) { if (!sendKnownError(res,error)) throw error; }
  }));
  router.put("/novels/:novelId/batch-stage-summary/settings",asyncRoute(async(req,res)=>{
    const id=nonEmpty.safeParse(req.params.novelId);
    const body=z.object({
      autoRunOnBatchComplete: z.boolean(),
    }).safeParse(req.body);
    if (!id.success) {sendValidationError(res,id.error);return;}
    if (!body.success) {sendValidationError(res,body.error);return;}
    if (!deps.updateBatchStageSummarySettings) {res.status(404).json({success:false,error:"阶段复盘设置入口暂不可用。", uiMessage: { key: "serviceErrors:routeRecapSettings" }});return;}
    try {
      res.json({success:true,data:await deps.updateBatchStageSummarySettings(id.data,body.data)});
    } catch (error) { if (!sendKnownError(res,error)) throw error; }
  }));
  router.post("/novels/:novelId/batch-stage-summary/generate",asyncRoute(async(req,res)=>{
    const id=nonEmpty.safeParse(req.params.novelId);
    const body=z.object({
      from: z.number().int().positive(),
      to: z.number().int().positive(),
      runId: nonEmpty.max(160).nullable().optional(),
      provider: nonEmpty.max(80).optional(),
      model: nonEmpty.max(160).optional(),
      temperature: z.number().min(0).max(2).optional(),
    }).refine((value) => value.to >= value.from, {
      message: "结束章节不能早于起始章节。",
    }).safeParse(req.body);
    if (!id.success) {sendValidationError(res,id.error);return;}
    if (!body.success) {sendValidationError(res,body.error);return;}
    if (!deps.generateBatchStageSummary) {res.status(404).json({success:false,error:"阶段复盘生成入口暂不可用。", uiMessage: { key: "serviceErrors:routeRecapGenerate" }});return;}
    try {
      res.json({success:true,data:await deps.generateBatchStageSummary(id.data,body.data)});
    } catch (error) { if (!sendKnownError(res,error)) throw error; }
  }));
  router.get("/legacy-records", asyncRoute(async (req, res) => {
    const query = querySchema.safeParse(req.query);
    if (!query.success) {sendValidationError(res, query.error); return;}
    const novelId = typeof req.query.novelId === "string" ? req.query.novelId : undefined;
    res.json({success: true, data: await deps.legacyProjection?.list({novelId, limit: query.data.limit}) ?? []});
  }));

  router.post("/commands", asyncRoute(async (req, res) => {
    const parsed = commandBodySchema.safeParse(req.body);
    if (!parsed.success) {
      sendValidationError(res, parsed.error);
      return;
    }
    try {
      const result = await deps.commandService.execute(parsed.data as DirectorCommand);
      res.status(202).json({
        success: true,
        data: { runId: result.runId, controlVersion: result.controlVersion },
        message: "创作命令已接收。",
      });
    } catch (error) {
      if (!sendKnownError(res, error)) throw error;
    }
  }));

  router.get("/novels/:novelId/current", asyncRoute(async (req, res) => {
    const novelId = nonEmpty.safeParse(req.params.novelId);
    if (!novelId.success) {
      sendValidationError(res, novelId.error);
      return;
    }
    const optional = z.enum(["1", "true"]).safeParse(req.query.optional).success;
    const activeRunId = deps.readCurrentRunId ? await deps.readCurrentRunId(novelId.data) : await deps.runRepository.findActiveRunIdByNovel(novelId.data);
    const runId = deps.readCurrentRunId ? activeRunId : activeRunId ?? (await deps.runRepository.listRunIds({ novelId: novelId.data, limit: 1 }))[0];
    if (!runId) {
      if (optional) {
        res.json({ success: true, data: null, message: "当前没有进行中的创作。" });
        return;
      }
      res.status(404).json({ success: false, error: "这本小说没有创作记录。", uiMessage: { key: "serviceErrors:routeNoBookHistory" } });
      return;
    }
    try {
      const data = await deps.projectionService.get(runId);
      res.json({ success: true, data, message: "当前创作已加载。" });
    } catch (error) {
      if (!sendKnownError(res, error)) throw error;
    }
  }));

  router.get("/novels/:novelId/runtime-status", asyncRoute(async (req, res) => {
    const novelId = nonEmpty.safeParse(req.params.novelId);
    if (!novelId.success) {sendValidationError(res, novelId.error); return;}
    const current = deps.readCurrentRunId ? await deps.readCurrentRunId(novelId.data)
      : await deps.runRepository.findActiveRunIdByNovel(novelId.data);
    const runId = deps.readCurrentRunId ? current
      : current ?? (await deps.runRepository.listRunIds({novelId: novelId.data, limit: 1}))[0];
    if (!runId) {res.status(404).json({success: false, error: "这本小说没有创作记录。", uiMessage: { key: "serviceErrors:routeNoBookHistory" }}); return;}
    try {res.json({success: true, data: await readDirectorRuntimeStatus(deps, runId, novelId.data)});}
    catch (error) {if (!sendKnownError(res, error)) throw error;}
  }));

  router.get("/novels/:novelId/usage", asyncRoute(async (req, res) => {
    const id = nonEmpty.safeParse(req.params.novelId);
    const filter = z.string().trim().min(1).max(250).optional();
    const query = z.object({
      limit: z.coerce.number().int().min(1).max(100).default(30),
      cursor: z.string().min(1).max(2048).optional(),
      chapterId: filter, stage: filter, provider: filter, model: filter,
      status: z.enum(["completed", "partial", "failed"]).optional(),
    }).safeParse(req.query);
    if (!id.success) { sendValidationError(res, id.error); return; }
    if (!query.success) { sendValidationError(res, query.error); return; }
    if (!deps.readNovelUsage) { res.status(503).json({success: false, error: "本书 AI 用量暂不可读取。", uiMessage: { key: "serviceErrors:routeUsageUnavailable" }}); return; }
    try {
      res.json({success: true, data: await deps.readNovelUsage(id.data, query.data)});
    } catch (error) { if (!sendKnownError(res, error)) throw error; }
  }));

  router.get("/novels/:novelId/usage/:invocationId", asyncRoute(async (req, res) => {
    const params = z.object({ novelId: nonEmpty, invocationId: nonEmpty }).safeParse(req.params);
    if (!params.success) { sendValidationError(res, params.error); return; }
    if (!deps.readNovelInvocation) { res.status(503).json({ success: false, error: "调用详情暂不可读取。", uiMessage: { key: "serviceErrors:routeCallUnavailable" } }); return; }
    try { res.json({ success: true, data: await deps.readNovelInvocation(params.data.novelId, params.data.invocationId) }); }
    catch (error) { if (!sendKnownError(res, error)) throw error; }
  }));

  router.get("/runs/:runId/usage",asyncRoute(async(req,res)=>{
    const runId=nonEmpty.parse(req.params.runId);
    const query=z.object({limit:z.coerce.number().int().min(1).max(100).default(30),cursor:z.string().min(1).optional()}).safeParse(req.query);
    if(!query.success){sendValidationError(res,query.error);return;}
    try{
      if(query.data.cursor) {
        if (!deps.validateUsageCursor) {res.status(503).json({success:false,error:"调用用量分页暂不可读取。", uiMessage: { key: "serviceErrors:routeUsagePages" }}); return;}
        deps.validateUsageCursor(runId, query.data.cursor);
      }
      if(!await deps.runRepository.getContract(runId)){res.status(404).json({success:false,error:"找不到对应的创作记录。", uiMessage: { key: "serviceErrors:noRun" }});return;}
      if(!deps.readUsage){res.status(503).json({success:false,error:"调用用量暂不可读取。", uiMessage: { key: "serviceErrors:routeCallUsage" }});return;}
      res.json({success:true,data:await deps.readUsage(runId,query.data)});
    }catch(error){if(!sendKnownError(res,error))throw error;}
  }));

  router.get("/runs/:runId", asyncRoute(async (req, res) => {
    const runId = nonEmpty.safeParse(req.params.runId);
    if (!runId.success) {
      sendValidationError(res, runId.error);
      return;
    }
    try {
      const [data, timeline] = await Promise.all([
        deps.projectionService.get(runId.data),
        deps.eventLog.list(runId.data),
      ]);
      res.json({ success: true, data: { ...data, timeline }, message: "创作记录已加载。" });
    } catch (error) {
      if (!sendKnownError(res, error)) throw error;
    }
  }));

  router.get("/runs", asyncRoute(async (req, res) => {
    const parsed = querySchema.safeParse(req.query);
    if (!parsed.success) {
      sendValidationError(res, parsed.error);
      return;
    }
    const runIds = await deps.runRepository.listRunIds(parsed.data);
    const data = await Promise.all(runIds.map((runId) => deps.projectionService.get(runId)));
    res.json({ success: true, data, message: "创作记录已加载。" });
  }));

  router.get("/records", asyncRoute(async (req, res) => {
    const parsed = querySchema.safeParse(req.query);
    if (!parsed.success) { sendValidationError(res, parsed.error); return; }
    const runIds = await deps.runRepository.listRunIds(parsed.data);
    const results = await Promise.allSettled(runIds.map(runId => records.get(runId)));
    const data = results.flatMap(result => result.status === "fulfilled" ? [result.value] : []);
    const warnings = results.flatMap((result, index) => result.status === "rejected" ? [{
      runId: runIds[index], code: "director_projection_unavailable", message: "此条创作记录暂时无法读取。",
    }] : []);
    res.status(runIds.length > 0 && data.length === 0 ? 503 : 200).json({success: data.length > 0 || runIds.length === 0,
      data, warnings, ...(runIds.length > 0 && data.length === 0 ? {code: "director_projection_unavailable", error: "创作记录暂时无法读取。"} : {})});
  }));

  return router;
}
