// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 ExplosiveCoderflome and contributors
// Additional terms under AGPL-3.0 section 7 apply. See NOTICE.
import "./platform/deployment/demo/environment";
import {isDemoReadOnly, isDemoSandbox, runtimeCapabilities, validateDemoEnvironment} from "./platform/deployment/demo/config";
import {demoRequestPolicy} from "./platform/deployment/demo/http";
import {startManuscriptWorker} from "./modules/novel/manuscript/application/ManuscriptTasks";
import { feishuChannel } from "./services/task/autoDirectorFollowUps/channels/feishu";
import { startInvocationPayloadRetention } from "./platform/llm/usage";
import { prisma } from "./db/prisma";
import {configureDirectorAgentEntry} from "./app/director/entry/agentTools";
import type { Server } from "node:http";
import os from "node:os";
import cors from "cors";
import { writingModelScope } from "./platform/llm/execution/WritingModelScope";
import express from "express";
import helmet from "helmet";
import morgan from "morgan";
import type { ApiResponse } from "@ai-novel/shared/types/api";
import { ASSISTANT_ATTACHMENT_LIMITS } from "@ai-novel/shared/types/assistantEnhancements";
import { DIAGNOSTICS_FEEDBACK_LIMITS } from "@ai-novel/shared/diagnostics";
import { ensureRuntimeDatabaseReady } from "./db/runtimeMigrations";
import { AgentConversationStore } from "./modules/agentConversation";
import { TimelineFinalizationStore } from "./modules/timeline";
import { recoverInterruptedChapterArtifactSyncsOnStartup } from "./services/novel/chapterEditor/synchronization";
import { errorHandler } from "./middleware/errorHandler";
import { authMiddleware, establishAccessSession } from "./middleware/auth";
import { loadProviderApiKeys } from "./llm/factory";
import astrologyRouter from "./routes/astrology";
import authorMemoryRouter from "./routes/authorMemory";
import agentCatalogRouter from "./routes/agentCatalog";
import agentRunsRouter from "./routes/agentRuns";
import autoDirectorChannelCallbacksRouter from "./routes/autoDirectorChannelCallbacks";
import autoDirectorFollowUpsRouter from "./routes/autoDirectorFollowUps";
import bookAnalysisRouter from "./routes/bookAnalysis";
import characterRouter from "./routes/character";
import characterConversationRouter from "./modules/characterConversation/http/characterConversationRoutes";
import visualAssetRouter from "./modules/visualAssets/http/visualAssetRoutes";
import chatRouter from "./routes/chat";
import creativeHubRouter from "./routes/creativeHub";
import genreRouter from "./routes/genre";
import diagnosticsRouter from "./routes/diagnostics";
import healthRouter from "./routes/health";
import { serverDiagnosticsRuntime } from "./platform/diagnostics";
import imagesRouter from "./routes/images";
import knowledgeRouter from "./routes/knowledge";
import llmRouter from "./routes/llm";
import llmLiveRouter from "./platform/llm/live/http/llmLiveRoutes";
import novelRouter from "./modules/novel/http/novel";
import creationStudioRouter from "./modules/novel/creation-studio/http/creationStudioRoutes";
import { shortStoryProductionService } from "./modules/novel/short-story/application/ShortStoryProductionService";
import dramaRouter from "./modules/drama/http/dramaRoutes";
import comicRouter from "./modules/comic/http/comicRoutes";
import marketRadarRouter from "./modules/marketRadar/http/marketRadarRoutes";
import novelDirectorRouter from "./services/novel/director/http/novelDirector";
import creativeCarryoverContractsRouter from "./services/novel/director/http/creativeCarryoverContracts";
import novelExportRouter from "./modules/export/http/novelExport";
import novelWorkflowsRouter from "./services/novel/director/http/novelWorkflows";
import promptWorkbenchRouter from "./routes/promptWorkbench";
import ragRouter from "./routes/rag";
import settingsAutoDirectorRouter from "./routes/settingsAutoDirector";
import settingsRouter from "./routes/settings";
import styleEngineRouter from "./routes/styleEngine";
import styleEngineExtractionRouter from "./routes/styleEngineExtraction";
import storyModeRouter from "./routes/storyMode";
import tasksRouter, { createTasksRouter } from "./routes/tasks";
import titleLibraryRouter from "./routes/titleLibrary";
import worldRouter from "./modules/setup/world/http";
import writingFormulaRouter from "./routes/writingFormula";
import outlineRouter from "./modules/planning/outline/http";
import { assistantSessionsRouter, startAssistantSessionRetention } from "./modules/assistantSessions";
import { novelEventBus } from "./events/publisher";
import { registerNovelEventHandlers } from "./events/handlers/registerNovelEventHandlers";
import { bookAnalysisService } from "./services/bookAnalysis/BookAnalysisService";
import { ragServices } from "./services/rag";
import { getSharedNovelServices } from "./services/novel/application/sharedNovelServices";
import { novelSideEffectWorker } from "./events/sideEffects/NovelSideEffectWorker";
import { NovelPipelineRuntimeService } from "./services/novel/NovelPipelineRuntimeService";
import { recoveryTaskService } from "./services/task/RecoveryTaskService";
import {
  ensureSystemResourceStarterData,
  hasSystemResourceBootstrapChanges,
} from "./services/bootstrap/SystemResourceBootstrapService";
import { initializeRagSettingsCompatibility } from "./services/settings/RagCompatibilityBootstrapService";
import {
  reconcileLegacyAnthropicProviderProtocols,
  reconcileUnsupportedAnthropicProviderProtocols,
} from "./services/settings/ProviderProtocolSettingsService";
import { migrateLegacyCapabilityProtocolKeys } from "./llm/compatibility/probing";
import onboardingRoutes from "./modules/setup/onboarding/http/onboardingRoutes";
import { qualityDebtSettingsService } from "./services/settings/QualityDebtSettingsService";
import { marketRadarService } from "./modules/marketRadar/application/MarketRadarService";
import { DirectorWorker } from "./workers/directorWorker";
import { cleanupLogDirectory, resolveLogRetentionConfig } from "./platform/logging/logRetention";
import { resolveLogsRoot } from "./runtime/appPaths";
import { mountWebClient } from "./platform/deployment/webClient";

getSharedNovelServices();
registerNovelEventHandlers(novelEventBus);
const novelPipelineRuntimeService = new NovelPipelineRuntimeService();

morgan.token("error-message", (_req, res) => {
  const response = res as typeof res & {
    locals?: {
      requestErrorMessage?: unknown;
    };
  };
  const errorMessage = response.locals?.requestErrorMessage;
  return typeof errorMessage === "string" ? errorMessage.trim() : "";
});

function parseEnvFlag(value: string | undefined, defaultValue: boolean): boolean {
  if (value === undefined) return defaultValue;
  return value === "true" || value === "1";
}

export function resolveTrustProxySetting(
  raw: string | undefined = process.env.TRUST_PROXY,
  demoSandbox = isDemoSandbox(),
): boolean | number | string {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) {
    return demoSandbox ? false : "loopback";
  }
  const lower = trimmed.toLowerCase();
  if (lower === "false" || lower === "0" || lower === "off" || lower === "none") {
    return false;
  }
  if (lower === "true") {
    return true;
  }
  if (/^\d+$/.test(trimmed)) {
    return Number(trimmed);
  }
  return trimmed;
}

export function createApp() {
  getSharedNovelServices();
  const app = express();
  app.set("trust proxy", resolveTrustProxySetting(process.env.TRUST_PROXY, isDemoSandbox()));
  let taskRouterForApp = tasksRouter;
  const jsonBodyLimit = process.env.API_JSON_LIMIT ?? "20mb";
  const corsOriginEnv = process.env.CORS_ORIGIN;
  const corsAllowList = corsOriginEnv
    ? corsOriginEnv
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean)
    : [];

  const allowLan = parseEnvFlag(process.env.ALLOW_LAN, process.env.NODE_ENV !== "production");
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) {
          callback(null, true);
          return;
        }
        const isListedOrigin = corsAllowList.includes(origin);
        const isLocalhostDevOrigin = /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin);
        const isLanOrigin = allowLan && /^https?:\/\/(?:\d{1,3}\.){3}\d{1,3}:\d+$/.test(origin);
        const isDesktopOrigin = process.env.AI_NOVEL_RUNTIME === "desktop" && origin === "null";
        callback(null, isListedOrigin || isLocalhostDevOrigin || isLanOrigin || isDesktopOrigin);
      },
      credentials: true,
    }),
  );
  app.use(helmet());
  app.use(morgan((tokens, req, res) => {
    const method = tokens.method(req, res) ?? "-";
    const url = tokens.url(req, res) ?? "-";
    const status = tokens.status(req, res) ?? "-";
    const responseTime = tokens["response-time"](req, res) ?? "0";
    const contentLength = tokens.res(req, res, "content-length") ?? "0";
    const errorMessage = tokens["error-message"](req, res);
    const errorSuffix = errorMessage ? ` | error: ${errorMessage}` : "";
    return `${method} ${url} ${status} ${responseTime} ms - ${contentLength}${errorSuffix}`;
  }));
  // Raw TXT bytes use base64 JSON; scope the transport allowance, decoded limit remains 20 MiB.
  app.use("/api/manuscripts/imports",express.json({limit:"30mb"}));
  // Assistant turn routes allow up to 4 base64 images (6 MiB data URL each) plus thumbnails and documents.
  const assistantTurnJsonParser = express.json({ limit: ASSISTANT_ATTACHMENT_LIMITS.maxTurnJsonBodyBytes });
  app.post("/api/director-next/book-opening-agent/sessions/:sessionId/messages", assistantTurnJsonParser);
  app.post("/api/director-next/novels/:novelId/book-edit-agent/messages", assistantTurnJsonParser);
  app.post("/api/outlines/:id/conversation/turns", assistantTurnJsonParser);
  app.post("/api/outlines/:id/volumes/:nodeId/conversation/turns", assistantTurnJsonParser);
  app.post("/api/outlines/:id/chapters/:nodeId/conversation/turns", assistantTurnJsonParser);
  const diagnosticsFeedbackJsonParser = express.json({ limit: DIAGNOSTICS_FEEDBACK_LIMITS.maxRequestBodyBytes });
  app.post("/api/diagnostics/send-once", diagnosticsFeedbackJsonParser);
  app.post("/api/diagnostics/feedback", diagnosticsFeedbackJsonParser);
  app.use(express.json({ limit: jsonBodyLimit }));

  app.use("/api", authMiddleware);
  if (isDemoSandbox()) app.use("/api", demoRequestPolicy);
  else app.use("/api", writingModelScope);
  app.get("/api/runtime/capabilities", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json({success: true, data: runtimeCapabilities()});
  });
  app.get("/api/access/session", (_req, res) => { res.setHeader("Cache-Control", "no-store"); res.json({ success: true }); });
  app.post("/api/access/session", establishAccessSession);

  app.use("/api/health", healthRouter);
  app.use("/api/diagnostics", diagnosticsRouter);
  app.use("/api/manuscripts", require("./modules/novel/manuscript/http/manuscriptRoutes").manuscriptRouter);
  app.use("/api/outlines", outlineRouter);
  app.use("/api/agent-catalog", agentCatalogRouter);
  app.use("/api/agent-runs", agentRunsRouter);
  app.use("/api/book-analysis", bookAnalysisRouter);
  app.use("/api/author-memory", authorMemoryRouter);
  app.use("/api/genres", genreRouter);
  app.use("/api/story-modes", storyModeRouter);
  app.use("/api/knowledge", knowledgeRouter);
  app.use("/api/llm", llmRouter);
  app.use("/api/llm-live", llmLiveRouter);
  app.use("/api/title-library", titleLibraryRouter);
  app.use("/api", styleEngineRouter);
  app.use("/api", styleEngineExtractionRouter);
  const directorNextEnabled = parseEnvFlag(process.env.DIRECTOR_NEXT_ENABLED, true);
  const {createDirectorVersionRouter} = require("./modules/novel/director-routing") as typeof import("./modules/novel/director-routing");
  app.use("/api/novels", createDirectorVersionRouter());
  if (directorNextEnabled) {
    const {createManualChapterEntry, createManualChapterRouter} = require("./app/director/productionKernel") as typeof import("./app/director/productionKernel");
    const {getDirectorProductionServices} = require("./app/director/services") as typeof import("./app/director/services");
    app.use("/api/novels", createManualChapterRouter(createManualChapterEntry({db: prisma,
      commands: () => getDirectorProductionServices().http.commandService, wake: () => getDirectorProductionServices().worker.wake()})));
  }
  app.use("/api/novels", (_req, res, next) => {
    res.locals.directorNextEnabled = directorNextEnabled;
    next();
  }, novelRouter);
  configureDirectorAgentEntry(parseEnvFlag(process.env.DIRECTOR_NEXT_ENABLED, true));
  if (directorNextEnabled) {
    const {creationStudioService} = require("./modules/novel/creation-studio/application/CreationStudioService") as typeof import("./modules/novel/creation-studio/application/CreationStudioService");
    const {launchNewDirectorBook} = require("./app/director/newBook") as typeof import("./app/director/newBook");
    creationStudioService.configureLongNovelLauncher(launchNewDirectorBook);
  } else {
    const {creationStudioService} = require("./modules/novel/creation-studio/application/CreationStudioService") as typeof import("./modules/novel/creation-studio/application/CreationStudioService");
    creationStudioService.configureLongNovelLauncher();
  }
  app.use("/api/creation-studio", creationStudioRouter);
  {
    const {createFrozenDirectorEntry} = require("./app/director/entrySwitch") as typeof import("./app/director/entrySwitch");
    const {createOriginalOpeningEntry} = require("./app/director/opening") as typeof import("./app/director/opening");
    app.use("/api/novels/director", createOriginalOpeningEntry());
    app.use("/api/novels/director", createFrozenDirectorEntry({findTaskNovelId: async taskId => (await prisma.novelWorkflowTask.findUnique({where: {id: taskId}, select: {novelId: true}}))?.novelId ?? null}));
  }
  app.use("/api/novels/director", novelDirectorRouter);
  app.use("/api/novels/director/creative-carryover-contracts", creativeCarryoverContractsRouter);
  {
    const {createFrozenWorkflowEntry,createFrozenTaskEntry,createFrozenFollowUpEntry} = require("./app/director/entrySwitch") as typeof import("./app/director/entrySwitch");
    const lookup={findTask: (taskId: string) => prisma.novelWorkflowTask.findUnique({where:{id:taskId},select:{lane:true,novelId:true,directorVersion:true}})};
    app.use("/api/novel-workflows",createFrozenWorkflowEntry(lookup));
    const {parsePipelinePayload} = require("./services/novel/pipelineJobState") as typeof import("./services/novel/pipelineJobState");
    const findPipelineOwner = async (jobId: string) => {
      const job=await prisma.generationJob.findUnique({where:{id:jobId},select:{novelId:true,payload:true}});
      if(!job) return null;
      const payload=parsePipelinePayload(job.payload);
      if(payload.directorNext) return job.novelId;
      return payload.workflowTaskId && (await lookup.findTask(payload.workflowTaskId))?.lane === "auto_director" ? job.novelId : null;
    };
    app.use("/api/tasks",createFrozenTaskEntry({...lookup,findPipelineOwner}));
    const {projectDirectorRecoveryCandidates} = require("./app/director/projections/recoveryCandidates") as typeof import("./app/director/projections/recoveryCandidates");
    taskRouterForApp = createTasksRouter({
      projectRecoveryCandidates: data => projectDirectorRecoveryCandidates(data, {...lookup,findPipelineOwner}),
    });
    app.use("/api/auto-director/follow-ups",createFrozenFollowUpEntry());
    app.use("/api/auto-director/channel-callbacks",createFrozenFollowUpEntry());
  }
  app.use("/api/novel-workflows", novelWorkflowsRouter);
  app.use("/api/novels", novelExportRouter);
  app.use("/api/drama", dramaRouter);
  app.use("/api/comic", comicRouter);
  app.use("/api/market-radar", marketRadarRouter);
  app.use("/api/worlds", worldRouter);
  app.use("/api/rag", ragRouter);
  app.use("/api/base-characters", characterRouter);
  app.use("/api/character-conversations", characterConversationRouter);
  app.use("/api/writing-formula", writingFormulaRouter);
  app.use("/api/chat", chatRouter);
  app.use("/api/creative-hub", creativeHubRouter);
  app.use("/api/prompt-workbench", promptWorkbenchRouter);
  app.use("/api/images", imagesRouter);
  app.use("/api/visual-assets", visualAssetRouter);
  app.use("/api/tasks", taskRouterForApp);
  app.use("/api/auto-director/follow-ups", autoDirectorFollowUpsRouter);
  app.use("/api/settings/auto-director", settingsAutoDirectorRouter);
  app.use("/api/auto-director/channel-callbacks", autoDirectorChannelCallbacksRouter);
  app.use("/api/settings", settingsRouter);
  app.use("/api", onboardingRoutes);
  app.use("/api/astrology", astrologyRouter);
  if (parseEnvFlag(process.env.DIRECTOR_NEXT_ENABLED, true)) {
    const { getDirectorProductionServices } = require("./app/director/services") as typeof import("./app/director/services");
    const { mountDirectorNext } = require("./modules/director/http") as typeof import("./modules/director/http");
    mountDirectorNext(app, getDirectorProductionServices().http);
    const { castConversationRouter } = require("./app/director/revisions/castDiscussion") as typeof import("./app/director/revisions/castDiscussion");
    app.use("/api/director-next", castConversationRouter());
    const { directorCharacterProfileRouter } = require("./app/director/revisions/characterProfile") as typeof import("./app/director/revisions/characterProfile");
    app.use("/api/director-next", directorCharacterProfileRouter());
    const { characterRenameRouter } = require("./modules/novel/characters/renaming") as typeof import("./modules/novel/characters/renaming");
    app.use("/api/director-next", characterRenameRouter());
    const { volumeConversationRouter } = require("./app/director/revisions/volumeDiscussion") as typeof import("./app/director/revisions/volumeDiscussion");
    app.use("/api/director-next", volumeConversationRouter());
    const { chapterConversationRouter } = require("./app/director/revisions/chapterReview") as typeof import("./app/director/revisions/chapterReview");
    app.use("/api/director-next", chapterConversationRouter());
    const { proseConversationRouter } = require("./app/director/revisions/proseReview") as typeof import("./app/director/revisions/proseReview");
    app.use("/api/director-next", proseConversationRouter());
    const {finalReviewRouter} = require("./app/director/finalReview") as typeof import("./app/director/finalReview");
    app.use("/api/director-next",finalReviewRouter());
    const { bookEditAgentRouter } = require("./app/director/bookEditAgent") as typeof import("./app/director/bookEditAgent");
    app.use("/api/director-next", bookEditAgentRouter());
    const { bookOpeningAgentRouter } = require("./app/director/bookOpeningAgent") as typeof import("./app/director/bookOpeningAgent");
    app.use("/api/director-next", bookOpeningAgentRouter());
    const { bookGoalRouter } = require("./app/director/bookGoal") as typeof import("./app/director/bookGoal");
    app.use("/api/director-next", bookGoalRouter());
    const { volumeTensionCurveRouter } = require("./app/director/volumeTensionCurve") as typeof import("./app/director/volumeTensionCurve");
    app.use("/api/director-next", volumeTensionCurveRouter());
  }
  app.use("/api/assistant-sessions", assistantSessionsRouter());

  mountWebClient(app);

  app.use((_req, res) => {
    const response: ApiResponse<null> = {
      success: false,
      error: "接口不存在。", uiMessage: { key: "serviceErrors:routeEndpointMissing" },
    };
    res.status(404).json(response);
  });

  app.use(errorHandler);

  return app;
}

function getLanIp(): string | null {
  const ifaces = os.networkInterfaces();
  for (const list of Object.values(ifaces)) {
    if (!list) continue;
    for (const info of list) {
      if (info.family === "IPv4" && !info.internal) {
        return info.address;
      }
    }
  }
  return null;
}

function createServerUrl(host: string, port: number): string {
  if (host === "0.0.0.0" || host === "::") {
    return `http://localhost:${port}`;
  }
  return host.includes(":") ? `http://[${host}]:${port}` : `http://${host}:${port}`;
}

export interface ServerStartOptions {
  host?: string;
  port?: number;
  allowLan?: boolean;
}

export interface StartedServer {
  app: express.Express;
  server: Server;
  host: string;
  port: number;
  allowLan: boolean;
  url: string;
  close: () => Promise<void>;
}

interface BackgroundServicesHandle {
  stop: () => Promise<void>;
}

function resolveServerStartOptions(options?: ServerStartOptions): {
  host: string;
  port: number;
  allowLan: boolean;
} {
  const allowLan = options?.allowLan ?? parseEnvFlag(process.env.ALLOW_LAN, process.env.NODE_ENV !== "production");
  return {
    allowLan,
    port: options?.port ?? Number(process.env.PORT ?? 3000),
    host: options?.host ?? process.env.HOST ?? (allowLan ? "0.0.0.0" : "localhost"),
  };
}

function logServerReady(host: string, port: number): void {
  console.log(`[server] listening on http://localhost:${port}`);
  if (host === "0.0.0.0" || host === "::") {
    const lanIp = getLanIp();
    if (lanIp) {
      console.log(`[server] LAN: http://${lanIp}:${port}`);
    }
  }
}

function scheduleLogRetentionCleanup(): void {
  setImmediate(() => {
    try {
      const summary = cleanupLogDirectory(resolveLogsRoot(), resolveLogRetentionConfig());
      if (summary.deletedFiles > 0 || summary.failedFiles > 0) {
        console.info("[server.logs] cleanup completed.", {
          deletedFiles: summary.deletedFiles,
          deletedBytes: summary.deletedBytes,
          failedFiles: summary.failedFiles,
        });
      }
      for (const failure of summary.failures.slice(0, 5)) {
        console.warn("[server.logs] cleanup failed for file.", failure);
      }
    } catch (error) {
      console.warn("[server.logs] cleanup skipped.", error);
    }
  });
}

function initializeBackgroundServices(): BackgroundServicesHandle {
  const demo = isDemoSandbox();
  if (!demo) void feishuChannel.start().catch(() => console.warn("[feishu] channel settings could not be loaded."));
  const stopPayloadRetention = startInvocationPayloadRetention();
  const stopAssistantRetention = demo ? undefined : startAssistantSessionRetention();
  const stopManuscriptWorker = demo ? undefined : startManuscriptWorker();
  if (!demo) void marketRadarService.recoverInterruptedRuns().catch((error) => {
    console.warn("[market-radar] failed to mark interrupted scans.", error);
  });
  const stopTurnRecovery = demo ? undefined : AgentConversationStore.startRecoveryTimer(prisma);
  if (!demo) {
    ragServices.ragWorker.start();
    ragServices.ragRetrievalTraceRetention.start();
  }
  novelSideEffectWorker.start();
  const recoveryInitialization = recoveryTaskService.initializePendingRecoveries();
  const directorWorker = new DirectorWorker();
  const directorNextWorker = parseEnvFlag(process.env.DIRECTOR_NEXT_ENABLED, true)
    ? (require("./app/director/services") as typeof import("./app/director/services")).getDirectorProductionServices().worker
    : null;
  void recoveryInitialization.then(() => {
    void directorWorker.start().catch((error) => {
      console.error("[director.worker] unexpected stop", error);
    });
  }).catch((error) => {
    console.error("[director.worker] recovery initialization failed; worker was not started", error);
  });
  if (directorNextWorker) {
    void directorNextWorker.start().catch((error) => {
      console.error("[director-next.worker] unexpected stop", error);
    });
  }
  void shortStoryProductionService.recoverPending().catch((error) => {
    console.warn("[short-story] failed to resume pending production.", error);
  });

  if (!demo) void loadProviderApiKeys().catch((error) => {
    console.warn("数据库中的模型密钥加载失败，已回退到环境变量。", error);
  });

  void ensureSystemResourceStarterData()
    .then((systemResourceReport) => {
      if (hasSystemResourceBootstrapChanges(systemResourceReport)) {
        console.log("[server] built-in creative resources bootstrapped.", systemResourceReport);
      }
    })
    .catch((error) => {
      console.warn("Failed to bootstrap built-in creative resources.", error);
    });

  void recoveryInitialization
    .then(() => {
      if (!demo) bookAnalysisService.startWatchdog();
      novelPipelineRuntimeService.startWatchdog();
    })
    .catch((error) => {
      console.warn("Failed to prepare pending recovery candidates.", error);
      if (!demo) bookAnalysisService.startWatchdog();
      novelPipelineRuntimeService.startWatchdog();
    });

  return {
    stop: async () => {
      feishuChannel.stop();
      stopPayloadRetention();
      stopAssistantRetention?.();
      stopManuscriptWorker?.();
      await stopTurnRecovery?.();
      directorWorker.stop();
      directorNextWorker?.stop();
      novelSideEffectWorker.stop();
      ragServices.ragWorker.stop();
      ragServices.ragRetrievalTraceRetention.stop();
      bookAnalysisService.stopWatchdog();
      novelPipelineRuntimeService.stopWatchdog();
    },
  };
}

export async function startServer(options?: ServerStartOptions): Promise<StartedServer> {
  validateDemoEnvironment();
  serverDiagnosticsRuntime.initialize();
  if (isDemoSandbox()) options = {...options, host: "127.0.0.1", allowLan: false};
  const readOnly = isDemoReadOnly();
  if (!readOnly) scheduleLogRetentionCleanup();
  await ensureRuntimeDatabaseReady();
  if (!readOnly) {
    await new TimelineFinalizationStore().markPreexistingRunningAsStale();
    const syncRecovery = await recoverInterruptedChapterArtifactSyncsOnStartup();
    if (
      syncRecovery.jobsRecovered > 0
      || syncRecovery.leasesReleased > 0
      || syncRecovery.markersRequeued > 0
      || syncRecovery.markersSettled > 0
      || syncRecovery.markersFailed > 0
      || syncRecovery.markersSuperseded > 0
      || syncRecovery.subCheckpointsReset > 0
    ) {
      console.info("[server] recovered interrupted chapter artifact syncs on startup.", syncRecovery);
    }
    if (parseEnvFlag(process.env.DIRECTOR_NEXT_ENABLED, true)) {
      const {
        pauseInterruptedDirectorNextRunsOnStartup,
        reconcileOrphanDirectorNextGenerationJobs,
        reconcileStaleEpochDirectorNextRuns,
      } = require("./app/director/orphanJobs") as typeof import("./app/director/orphanJobs");
      const staleResult = await reconcileStaleEpochDirectorNextRuns();
      if (staleResult.retired > 0) {
        console.info("[director-next.worker] retired stale-epoch director runs on startup.", staleResult);
      }
      const pausedResult = await pauseInterruptedDirectorNextRunsOnStartup();
      if (pausedResult.paused > 0) {
        console.info("[director-next.worker] paused interrupted director runs on startup.", pausedResult);
      }
      const jobResult = await reconcileOrphanDirectorNextGenerationJobs({ isStartup: true });
      if (jobResult.cancelled > 0 || jobResult.failed > 0 || jobResult.leaseCleared > 0) {
        console.info("[director-next.worker] reconciled orphan generation jobs on startup.", jobResult);
      }
    }
    if (!isDemoSandbox()) {
      const { recoverInterruptedReviewTasksOnStartup } = require("./services/novel/manuscriptReview") as typeof import("./services/novel/manuscriptReview");
      const reviewRecovery = await recoverInterruptedReviewTasksOnStartup();
      if (reviewRecovery.pausedCount > 0) {
        console.info("[manuscript-review] paused interrupted review tasks on startup.", reviewRecovery);
      }
    }
    const { recoverInterruptedLearningSessionsOnStartup } = require("./services/novel/learning") as typeof import("./services/novel/learning");
    const learningRecovery = await recoverInterruptedLearningSessionsOnStartup();
    if (learningRecovery.failedCount > 0) {
      console.info("[book-learning] marked interrupted learning sessions as failed on startup.", learningRecovery);
    }
  }

  const ragCompatibilityReport = isDemoSandbox() ? null : await initializeRagSettingsCompatibility();
  if (
    ragCompatibilityReport && (ragCompatibilityReport.importedSettingKeys.length > 0
    || ragCompatibilityReport.importedProviderRecords.length > 0)
  ) {
    console.log("[server] imported legacy RAG env settings.", ragCompatibilityReport);
  }
  if (!isDemoSandbox() && !readOnly) {
    await AgentConversationStore.recoverOrphanedRunningTurns(prisma);
    const anthropicProtocolMigration = await reconcileLegacyAnthropicProviderProtocols();
    if (
      anthropicProtocolMigration.migratedProviders.length > 0
      || anthropicProtocolMigration.migratedRoutes.length > 0
    ) {
      console.info("[server] migrated legacy Anthropic-compatible provider protocols.", anthropicProtocolMigration);
    }
    const openAiOnlyProtocolMigration = await reconcileUnsupportedAnthropicProviderProtocols();
    if (
      openAiOnlyProtocolMigration.migratedProviders.length > 0
      || openAiOnlyProtocolMigration.migratedRoutes.length > 0
    ) {
      console.info("[server] corrected unsupported Anthropic protocol on OpenAI-only providers.", openAiOnlyProtocolMigration);
    }
    const capabilityKeyMigration = await migrateLegacyCapabilityProtocolKeys();
    if (capabilityKeyMigration.migratedKeys.length > 0) {
      console.info("[server] migrated legacy model capability protocol keys.", capabilityKeyMigration);
    }
  }
  await qualityDebtSettingsService.warnIfAutoPromotionEnabled().catch((error) => {
    console.warn("[server] failed to inspect pending review auto-promotion settings.", error);
  });

  const app = createApp();
  const { host, port, allowLan } = resolveServerStartOptions(options);

  const server = await new Promise<Server>((resolve, reject) => {
    const listeningServer = app.listen(port, host, () => resolve(listeningServer));
    listeningServer.once("error", reject);
  });
  // Demo showcase sandboxes never run AI background workers or side-effect queues.
  const backgroundServices = (readOnly || isDemoSandbox()) ? null : initializeBackgroundServices();

  const address = server.address();
  const listeningPort = typeof address === "object" && address ? address.port : port;
  logServerReady(host, listeningPort);

  return {
    app,
    server,
    host,
    port: listeningPort,
    allowLan,
    url: createServerUrl(host, listeningPort),
    close: async () => {
      await backgroundServices?.stop();
      await serverDiagnosticsRuntime.shutdown();
      await new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) {
            reject(error);
            return;
          }
          resolve();
        });
      });
    },
  };
}

async function bootstrap(): Promise<void> {
  await startServer();
}

// The desktop build starts this file inside an Electron utility process, where
// `require.main` is not set to the forked module. Without the parentPort check the
// bootstrap never runs, the event loop drains and the process exits with code 0.
const isUtilityProcessEntry = typeof (process as unknown as { parentPort?: unknown }).parentPort !== "undefined";

if (require.main === module || isUtilityProcessEntry) {
  void bootstrap().catch((error) => {
    console.error("[server] bootstrap failed.", error);
    process.exit(1);
  });
}
