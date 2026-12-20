import {invocationPayloadStore, decodeUsageCursor, InvocationUsageQueryService, NovelInvocationUsageQueryService} from "../../platform/llm/usage";
import {formatModelError} from "@ai-novel/shared/errors";
import {prisma} from "../../db/prisma";
import {characterAppearanceService,initialCharacterScheduleService} from "../../services/novel/characters/appearances";
import {worldMapLayoutEnrichmentService} from "../../services/world/worldMapLayoutEnrichment";
import {createDirectorNextServices, type DirectorNextServices} from "../../modules/director";
import {LegacyRunProjection} from "../../modules/director/http";
import {createDirectorProductionOptions} from "./productionComposition";
import {
  readDirectorWorkspace,
  readDirectorWorkspaceChapter,
  readDirectorWorkspaceChaptersBatch,
  readDirectorWorkspaceDelta,
  readDirectorWorkspaceStatus,
  readDirectorLedgers,
} from "./workspace";
import {
  generateDirectorBatchStageSummary,
  readDirectorBatchStageSummary,
  updateDirectorBatchStageSummarySettings,
} from "./workspace/batchStageSummary";
import {readDirectorProductionFlow} from "./workspace/productionFlow";
import {readDirectorBookHistory} from "./workspace/bookHistory";
import {annotateVolumeSummaries} from "./workspace/volumeEmphasis";
import {readChapterContractPreview} from "./workspace/chapterContractPreview";
import {readChapterChangeReport} from "./workspace/chapterChangeReport";
import {retryChapterSyncSteps} from "./workspace/chapterSyncRetry";
import {chapterGenerationFeed} from "../../services/novel/production/observation";
import {assertNovelDirectorVersion, assertV2RunExecution, readRunExecutionEpoch} from "../../modules/novel/director-routing";
import type {DirectorCommand} from "../../modules/director/application";
import {directorCharacterCandidates} from "../../services/novel/characters/candidates";
import {manualChapterSyncService} from "../../services/novel/chapterEditor/synchronization";

let services: DirectorNextServices | null = null;
export function getDirectorProductionServices(): DirectorNextServices {
  if (!services) {
    services = createDirectorNextServices(createDirectorProductionOptions());
    const commandService = services.http.commandService;
    services.http.commandService = {execute: async input => {
      const command = input as DirectorCommand;
      if (command.type === "open_run") await assertNovelDirectorVersion(command.novelId, "v2");
      else await assertV2RunExecution(command.runId);
      return commandService.execute(command);
    }};
    services.http.readUsage = (runId,query) => new InvocationUsageQueryService(prisma.llmInvocationUsageRecord).getRunUsage(runId,query);
    services.http.validateUsageCursor = (runId, cursor) => {
      if (decodeUsageCursor(cursor).runId !== runId) throw Object.assign(new Error("分页位置不属于本次创作。"), {statusCode: 400});
    };
    const novelUsage = new NovelInvocationUsageQueryService(prisma.llmInvocationUsageRecord, async id => {
      const novel = await prisma.novel.findUnique({where: {id}, select: {id: true, title: true}});
      if (!novel) return null;
      const [chapters, workflows, jobs] = await Promise.all([
        prisma.chapter.findMany({where: {novelId: id}, orderBy: {order: "asc"}, select: {id: true, order: true, title: true}}),
        prisma.novelWorkflowTask.findMany({where: {novelId: id}, select: {id: true}}),
        prisma.generationJob.findMany({where: {novelId: id}, select: {id: true}}),
      ]);
      return {novel, chapters, workflowTaskIds: workflows.map(row => row.id), generationJobIds: jobs.map(row => row.id)};
    }, invocationPayloadStore);
    services.http.readNovelUsage = (novelId, query) => novelUsage.getNovelUsage(novelId, query);
    services.http.readNovelInvocation = (novelId, invocationId) => novelUsage.getInvocation(novelId, invocationId);
    services.http.readWorkspace = readDirectorWorkspace;
    services.http.readWorkspaceStatus = readDirectorWorkspaceStatus;
    services.http.readWorkspaceDelta = readDirectorWorkspaceDelta;
    services.http.readWorkspaceChapter = readDirectorWorkspaceChapter;
    services.http.readWorkspaceChaptersBatch = readDirectorWorkspaceChaptersBatch;
    services.http.readProductionFlow = readDirectorProductionFlow;
    services.http.readChapterContractPreview = readChapterContractPreview;
    services.http.readChapterChangeReport = readChapterChangeReport;
    services.http.retryChapterSync = retryChapterSyncSteps;
    services.http.annotateVolumeSummaries = annotateVolumeSummaries;
    services.http.readCharacterAppearances = (novelId, characterId) => characterAppearanceService.read(novelId, characterId);
    services.http.readNovelCharacterAppearances = novelId => characterAppearanceService.readNovel(novelId);
    services.http.fillInitialCharacterSchedule = (novelId,input) => initialCharacterScheduleService.fill(novelId,input);
    services.http.enrichWorldMapLayout = (novelId,input) => worldMapLayoutEnrichmentService.enrich(novelId,input as {provider:import("@ai-novel/shared/types/llm").LLMProvider;model:string});
    services.http.readCharacterCandidates = runId => directorCharacterCandidates.read(runId);
    services.http.resolveCharacterCandidates = async (runId, input) => {
      const resolved = await directorCharacterCandidates.resolve(runId, input);
      if (resolved.controlStatus === "waiting_gate" || resolved.controlStatus === "completed") {
        await manualChapterSyncService.resumeAfterCharacterReview(resolved).catch(error => {
          console.warn("[director] failed to resume manual chapter sync after character review:", error);
        });
      }
    };
    services.http.readLedgers = readDirectorLedgers;
    services.http.readBookHistory = readDirectorBookHistory;
    services.http.readBatchStageSummary = readDirectorBatchStageSummary;
    services.http.updateBatchStageSummarySettings = updateDirectorBatchStageSummarySettings;
    services.http.generateBatchStageSummary = (novelId, input) =>
      generateDirectorBatchStageSummary(novelId, { ...input, triggerMode: "manual" });
    services.http.readCurrentRunId = async novelId => {
      const identity = await assertNovelDirectorVersion(novelId, "v2");
      const runs = await prisma.directorNextRun.findMany({
        where: {novelId},
        orderBy: [{createdAt: "desc"}, {id: "desc"}],
        select: {id: true, contractJson: true, control: {select: {status: true}}},
      });
      const currentEpochRuns = runs.filter(run => readRunExecutionEpoch(run.contractJson) === identity.epoch);
      const activeRun = currentEpochRuns.find(run => run.control && ["queued", "running", "waiting_gate", "paused"].includes(run.control.status));
      return activeRun?.id ?? currentEpochRuns[0]?.id ?? null;
    };
    services.http.observeGeneration = (novelId, listener) => chapterGenerationFeed.subscribe(novelId, listener);
    services.http.legacyProjection = new LegacyRunProjection({list: input => prisma.novelWorkflowTask.findMany({
      where: {lane: "auto_director", ...(input.novelId ? {novelId: input.novelId} : {})},
      orderBy: {updatedAt: "desc"}, take: input.limit,
      select: {id: true, novelId: true, title: true, status: true, progress: true, lastError: true},
    })}, formatModelError);
  }
  return services;
}
