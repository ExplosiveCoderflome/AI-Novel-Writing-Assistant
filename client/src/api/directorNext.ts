import { authorFeedback, createUiMessageError } from "../i18n/index.ts";
import type { ApiResponse, UiMessage } from "@ai-novel/shared/types/api";
import { apiClient, type ApiHttpError } from "./client";
import type {SimpleCreationShelfProjection,VolumePlanDocument} from "@ai-novel/shared/types/novel";
import {getSimpleCreationShelf,getNovelVolumeWorkspace} from "./novel";
import type {DirectorWorkspaceMaterials,DirectorWorkspaceLedgers,DirectorStartSetupSummary,DirectorStartStoryInputSource} from "@ai-novel/shared/types/director/workspace";
import type {
  DirectorWorkspaceChapterProse,
  DirectorWorkspaceChaptersBatchResponse,
  DirectorWorkspaceDeltaResponse,
  DirectorWorkspaceProseMode,
  DirectorWorkspaceRevisionSummary,
} from "@ai-novel/shared/types/director/workspaceStatus";
import type {DirectorRuntimeStatus, DirectorRecordWarning} from "@ai-novel/shared/types/director/runtimeStatus";
import type { CharacterForwardPlanNotice } from "@ai-novel/shared/types/characterForwardAdjustment";

export type DirectorMode = "queued" | "running" | "waiting_gate" | "paused" | "completed" | "failed" | "cancelled";
export type DirectorDriver = "auto" | "assisted";
export interface DirectorReviewContext {
  type:string;novelId:string;runId:string;controlVersion:number;
  from?:number;to?:number;chapterId?:string;volumeId?:string;
  chapterPlans?: {id:string;volumeId:string;chapterOrder:number}[];
}
export type DirectorWorkspace = Pick<SimpleCreationShelfProjection,"novel"|"chapters"|"bookCompletion"> & {
  proseMode?: DirectorWorkspaceProseMode;
  revision?: DirectorWorkspaceRevisionSummary;
  continuationStoryInput?:string|null;
  fallbackStoryInput?:string|null;
  storyInputSource?:DirectorStartStoryInputSource;
  setupSummary?:DirectorStartSetupSummary;
  outlineBinding?:import("@ai-novel/shared/types/outlineOpenBook").OutlineBookBindingView;
  outlinePreparation?:{storyMacro:import("@ai-novel/shared/types/storyMacro").StoryMacroPlan|null;hasBookContract:boolean;worldMode?:"generate"|"reuse"|"skip"};
  materials:DirectorWorkspaceMaterials;
  planning?:VolumePlanDocument;
  reviewContexts?:DirectorReviewContext[];
  reviewContextError?:string|null;
  chapterReviewFingerprint?:string;
  proseReviewHashes?:Record<string,string>;
  characterForwardPlanNotices?: CharacterForwardPlanNotice[];
  executionPlans?: {id:string;order:number;title:string;taskSheet:string|null;sceneCards:string|null;targetWordCount:number|null;mustAvoid:string|null}[];
};

export interface DirectorWorkspaceReadOptions {
  proseMode?: DirectorWorkspaceProseMode;
  includeChapterIds?: string[];
  includeLatestWritten?: boolean;
}

function buildWorkspaceReadParams(
  options?: DirectorWorkspaceReadOptions & { knownRevision?: string | null },
): Record<string, string> | undefined {
  const params: Record<string, string> = {};
  if (options?.knownRevision) {
    params.knownRevision = options.knownRevision;
  }
  if (options?.proseMode) {
    params.proseMode = options.proseMode;
  }
  if (options?.includeChapterIds?.length) {
    const ids = options.includeChapterIds.map((id) => id.trim()).filter(Boolean);
    if (ids.length) {
      params.includeChapterIds = ids.join(",");
    }
  }
  if (typeof options?.includeLatestWritten === "boolean") {
    params.includeLatestWritten = options.includeLatestWritten ? "1" : "0";
  }
  return Object.keys(params).length ? params : undefined;
}

export async function getDirectorWorkspace(
  novelId: string,
  options?: DirectorWorkspaceReadOptions,
): Promise<ApiResponse<DirectorWorkspace>> {
  try {
    return (await apiClient.get(`/director-next/novels/${encodeURIComponent(novelId)}/workspace`, {
      params: buildWorkspaceReadParams(options),
      silentErrorStatuses: [404],
      errorPresentation: "inline",
    })).data;
  } catch (error) {
    if ((error as ApiHttpError).status !== 404) throw error;
    const [shelf, planning] = await Promise.all([getSimpleCreationShelf(novelId), getNovelVolumeWorkspace(novelId)]);
    if (!shelf.data) return shelf;
    return { ...shelf, data: { ...shelf.data, planning: planning.data } };
  }
}

export async function getDirectorWorkspaceStatus(novelId: string): Promise<ApiResponse<DirectorWorkspaceRevisionSummary>> {
  return (await apiClient.get<ApiResponse<DirectorWorkspaceRevisionSummary>>(
    `/director-next/novels/${encodeURIComponent(novelId)}/workspace/status`,
    { errorPresentation: "inline" },
  )).data;
}

export async function getDirectorWorkspaceDelta(
  novelId: string,
  knownRevision?: string | null,
  options?: DirectorWorkspaceReadOptions,
): Promise<ApiResponse<DirectorWorkspaceDeltaResponse<DirectorWorkspace>>> {
  try {
    return (await apiClient.get<ApiResponse<DirectorWorkspaceDeltaResponse<DirectorWorkspace>>>(
      `/director-next/novels/${encodeURIComponent(novelId)}/workspace/delta`,
      {
        params: buildWorkspaceReadParams({ ...options, knownRevision }),
        silentErrorStatuses: [404],
        errorPresentation: "inline",
      },
    )).data;
  } catch (error) {
    if ((error as ApiHttpError).status !== 404) throw error;
    const fallback = await getDirectorWorkspace(novelId, options);
    if (!fallback.data) {
      return { success: false, error: fallback.error };
    }
    return {
      success: true,
      data: {
        changed: true,
        revision: fallback.data.revision ?? {
          novelId,
          directorVersion: fallback.data.novel.directorVersion ?? "v2",
          directorEpoch: fallback.data.novel.directorEpoch ?? 0,
          activeManuscriptProjectId: fallback.data.novel.activeManuscriptProjectId ?? null,
          worldId: fallback.data.novel.worldId ?? null,
          workspaceRevision: "",
          chaptersRevision: "",
          planningRevision: "",
          materialsRevision: "",
          reviewRevision: "",
          chapterCount: fallback.data.chapters.length,
          writtenChapterCount: fallback.data.chapters.filter(chapter => chapter.hasContent ?? Boolean(chapter.content?.trim())).length,
          totalWordCount: fallback.data.chapters.reduce((sum, chapter) => sum + chapter.wordCount, 0),
          directorStatus: null,
          activeRunId: null,
        },
        workspace: fallback.data,
      },
    };
  }
}

export async function getDirectorWorkspaceChapter(
  novelId: string,
  chapterId: string,
  signal?: AbortSignal,
): Promise<ApiResponse<DirectorWorkspaceChapterProse>> {
  return (await apiClient.get<ApiResponse<DirectorWorkspaceChapterProse>>(
    `/director-next/novels/${encodeURIComponent(novelId)}/workspace/chapters/${encodeURIComponent(chapterId)}`,
    { signal, errorPresentation: "inline" },
  )).data;
}

export async function getDirectorWorkspaceChapters(
  novelId: string,
  query: { ids?: string[]; from?: number; to?: number },
  signal?: AbortSignal,
): Promise<ApiResponse<DirectorWorkspaceChaptersBatchResponse>> {
  const params: Record<string, string | number> = {};
  if (query.ids?.length) {
    params.ids = query.ids.join(",");
  }
  if (typeof query.from === "number" && typeof query.to === "number") {
    params.from = query.from;
    params.to = query.to;
  }
  return (await apiClient.get<ApiResponse<DirectorWorkspaceChaptersBatchResponse>>(
    `/director-next/novels/${encodeURIComponent(novelId)}/workspace/chapters`,
    { params, signal, errorPresentation: "inline" },
  )).data;
}

export async function getChapterContractPreview(novelId:string,chapterId:string) {
  return (await apiClient.get<ApiResponse<import("@ai-novel/shared/types/director/chapterContract/preview").ChapterContractPreview>>(
    `/director-next/novels/${encodeURIComponent(novelId)}/chapters/${encodeURIComponent(chapterId)}/contract-preview`,
    {errorPresentation:"inline"})).data;
}

export async function getChapterChangeReport(novelId: string, chapterId: string) {
  return (await apiClient.get<ApiResponse<import("@ai-novel/shared/types/director/chapterChangeReport").ChapterChangeReport>>(
    `/director-next/novels/${encodeURIComponent(novelId)}/chapters/${encodeURIComponent(chapterId)}/change-report`,
    { errorPresentation: "inline" },
  )).data;
}

export async function retryChapterSync(
  novelId: string,
  chapterId: string,
  steps?: Array<import("@ai-novel/shared/types/director/chapterChangeReport").ChapterChangeSyncStepKey>,
) {
  return (await apiClient.post<ApiResponse<import("@ai-novel/shared/types/director/chapterChangeReport").ChapterSyncRetryResult>>(
    `/director-next/novels/${encodeURIComponent(novelId)}/chapters/${encodeURIComponent(chapterId)}/retry-sync`,
    steps && steps.length > 0 ? { steps } : {},
    { errorPresentation: "inline" },
  )).data;
}

export async function getDirectorLedgers(novelId:string):Promise<ApiResponse<DirectorWorkspaceLedgers>> {
  return (await apiClient.get<ApiResponse<DirectorWorkspaceLedgers>>(`/director-next/novels/${encodeURIComponent(novelId)}/ledgers`)).data;
}

export async function getDirectorBookHistory(novelId: string) {
  return (await apiClient.get<ApiResponse<import("@ai-novel/shared/types/director/bookHistory").DirectorBookHistoryProjection>>(
    `/director-next/novels/${encodeURIComponent(novelId)}/history`,
    { errorPresentation: "inline" },
  )).data;
}

export async function getDirectorProductionFlow(
  novelId: string,
  chapterId?: string,
  lang?: "zh-CN" | "en",
): Promise<ApiResponse<import("@ai-novel/shared/types/director/productionFlow").DirectorProductionFlowProjection>> {
  const params: Record<string, string> = {};
  if (chapterId) params.chapterId = chapterId;
  if (lang) params.lang = lang;
  return (await apiClient.get<ApiResponse<import("@ai-novel/shared/types/director/productionFlow").DirectorProductionFlowProjection>>(
    `/director-next/novels/${encodeURIComponent(novelId)}/production-flow`,
    { params: Object.keys(params).length ? params : undefined, errorPresentation: "inline" },
  )).data;
}

export async function annotateVolumeSummaries(novelId: string, volumeIds: string[]) {
  const { data } = await apiClient.post<ApiResponse<import("@ai-novel/shared/types/director/volumeEmphasis").AnchoredVolumeEmphasis[]>>(
    `/director-next/novels/${encodeURIComponent(novelId)}/volume-summary-emphasis`, {volumeIds}, {errorPresentation:"inline"},
  );
  if (!data.data) throw (data.error ? new Error(data.error) : createUiMessageError(authorFeedback("volumeHighlights")));
  return data.data;
}

export async function listLegacyDirectorRuns() {
  const {data} = await apiClient.get<ApiResponse<DirectorRunRecord[]>>("/director-next/legacy-records",{params:{limit:50}});
  return data;
}

export interface DirectorAction {
  id: string;
  label: string;
  kind: "command" | "navigate";
  primary: boolean;
  command?: "resume" | "cancel" | "open_run" | "handoff" | "retry_start";
  toDriver?: DirectorDriver;
  target?: string;
}

export interface DashboardView {
  chapterListProgress?: import("@ai-novel/shared/types/volumePlanning").VolumeChapterListProgress;
  workerStatus?: import("@ai-novel/shared/types/director/worker").DirectorWorkerStatus;
  runId: string;
  novelId: string;
  mode: DirectorMode;
  driver: DirectorDriver;
  headline: string;
  detail: string | null;
  nextActionGuidance: string;
  chapterProgress: {from:number;to:number;done:number;total:number;current:{order:number;title:string;phase:"generating_chapters"|"reviewing"|"repairing"|"finalizing"}|null}|null;
  nextLaunchRange: {from:number;to:number}|null;
  chapterBudget?: import("@ai-novel/shared/types/director/chapterBudget").DirectorChapterBudgetView;
  unknownClaims?: import("@ai-novel/shared/types/director/unknownClaims").DirectorUnknownClaimsView;
  replanTarget?: {chapterId: string; chapterOrder: number; planId: string | null; routeSaved: boolean};
  experimentalTelemetry?: import("@ai-novel/shared/types/director/experimentalOptions").DirectorExperimentalTelemetryView;
  activeModel?: {
    provider: string;
    model: string;
    source: "director_snapshot";
  };
  workspaceActivity?: import("@ai-novel/shared/types/director/generation").DirectorWorkspaceActivity;
  progress: { done: number; total: number; source: "artifact_ledger" };
  debts: {
    count: number;
    chapterOrders: number[];
    items?: Array<{ chapterOrder: number; code: string }>;
  };
  availableActions: DirectorAction[];
  sourceRoute: string;
  sourceTrace: {
    controlStatus: DirectorMode;
    controlVersion: number;
    pauseKind: "manual_recovery" | "replan" | "safety" | null;
    planVersion: string;
  };
}

export interface DirectorTimelineEvent {
  seq: number;
  type: string;
  payload: unknown;
  createdAt: string;
}

export interface DirectorRunDetail {
  view: DashboardView;
  timeline: DirectorTimelineEvent[];
}

export interface DirectorRunRecord {
  runId: string;
  novelId: string;
  mode?: DirectorMode;
  statusLabel: string;
  headline: string;
  detail: string | null;
  detailUiMessage?: import("@ai-novel/shared/types/api").UiMessage;
  progressLabel: string;
  recoveryLocation?: string | null;
  updatedAt?: string | null;
  sourceRoute: string;
  directorRoute: string;
}

export type DirectorCommand =
  | {type: "pause"; runId: string; expectedVersion: number; idempotencyKey: string}
  | {type: "retry_start"; runId: string; expectedVersion: number; idempotencyKey: string}
  | { type: "open_run"; novelId: string; driver: DirectorDriver; stepIdsInScope: string[] | null; idempotencyKey: string; launchInput?: {
    storyInput: string; estimatedChapterCount: number; defaultChapterLength?: number; userPreferredVolumeCount?: number; worldMode: "generate" | "reuse" | "skip"; targetMode: "opening" | "selected_volume";
    targetVolumeId?: string | null; provider: string; model: string; temperature?: number; chapterTokenLimit?: number;
    executionRange?: {from: number; to: number}; issuePolicyMode?: "completion_first" | "quality_first";
    polishChapterTitles?: boolean;
    experimental?: import("@ai-novel/shared/types/director/experimentalOptions").DirectorExperimentalOptions;
  } }
  | { type: "resolve_gate"; runId: string; decision: "confirm" | "confirm_after_edit" | "regenerate"; expectedVolumePlanVersionId?: string; guidance?: string; assetEdit?: import("@ai-novel/shared/types/director/revision").ReviewAssetEdit; proseReview?: import("@ai-novel/shared/types/director/proseReview/discussion").BatchProseReview; chapterPlanEdit?: import("@ai-novel/shared/types/director/revision").ChapterPlanRevision; expectedVersion: number; idempotencyKey: string }
  | { type: "resume"; runId: string; expectedVersion: number; idempotencyKey: string; chapterBudget?: import("@ai-novel/shared/types/director/chapterBudget").DirectorChapterBudgetGrant; resolveUnknownClaims?: import("@ai-novel/shared/types/director/unknownClaims").DirectorUnknownClaimResolution }
  | { type: "handoff"; runId: string; toDriver: DirectorDriver; expectedVersion: number; idempotencyKey: string }
  | { type: "cancel"; runId: string; expectedVersion: number; idempotencyKey: string };

export async function getDirectorSummary(novelId: string): Promise<ApiResponse<DashboardView | null>> {
  try {
    const { data } = await apiClient.get<ApiResponse<DashboardView | null>>(
      `/director-next/novels/${encodeURIComponent(novelId)}/current`,
      { params: { optional: "1" }, silentErrorStatuses: [404], errorPresentation: "inline" },
    );
    return data;
  } catch (error) {
    const httpError = error as ApiHttpError;
    const details = httpError.details as { error?: string } | undefined;
    if (httpError.status === 404 && details?.error === "这本小说没有创作记录。") {
      return { success: true, data: null, message: "当前没有进行中的创作。" };
    }
    throw error;
  }
}

export async function getDirectorDetail(novelId: string): Promise<ApiResponse<DirectorRunDetail | null>> {
  const summary = await getDirectorSummary(novelId);
  if (!summary.data) {
    return { ...summary, data: null };
  }
  const { data } = await apiClient.get<ApiResponse<DashboardView & { timeline: DirectorTimelineEvent[] }>>(
    `/director-next/runs/${encodeURIComponent(summary.data.runId)}`,
  );
  return {
    ...data,
    data: data.data ? { view: data.data, timeline: data.data.timeline ?? [] } : undefined,
  };
}

export async function getDirectorRunDetail(runId: string): Promise<ApiResponse<DirectorRunDetail>> {
  const { data } = await apiClient.get<ApiResponse<DashboardView & { timeline: DirectorTimelineEvent[] }>>(
    `/director-next/runs/${encodeURIComponent(runId)}`,
    {errorPresentation: "inline"},
  );
  return {
    ...data,
    data: data.data
      ? { view: data.data, timeline: data.data.timeline ?? [] }
      : undefined,
  };
}

export async function getDirectorRuntimeStatus(novelId: string): Promise<ApiResponse<DirectorRuntimeStatus>> {
  return (await apiClient.get<ApiResponse<DirectorRuntimeStatus>>(`/director-next/novels/${encodeURIComponent(novelId)}/runtime-status`,
    {errorPresentation: "inline"})).data;
}

export async function listDirectorRuns(options?: { needsAttention?: boolean; limit?: number }): Promise<ApiResponse<DirectorRunRecord[]> & {warnings?: DirectorRecordWarning[]}> {
  const { data } = await apiClient.get<ApiResponse<DirectorRunRecord[]> & {warnings?: DirectorRecordWarning[]}>("/director-next/records", {
    params: options,
    errorPresentation: "inline",
  });
  return data;
}

let directorCommandSequence = 0;

export async function getDirectorCharacterCandidates(runId: string) {
  const {data} = await apiClient.get<ApiResponse<import('@ai-novel/shared/types/director/characterCandidates').DirectorCharacterCandidatePage>>(
    `/director-next/runs/${encodeURIComponent(runId)}/character-candidates`);
  return data;
}
export async function getDirectorCharacterAppearances(novelId: string, characterId: string) {
  const {data} = await apiClient.get<ApiResponse<import('@ai-novel/shared/types/director/characterAppearances').DirectorCharacterAppearances>>(
    `/director-next/novels/${encodeURIComponent(novelId)}/characters/${encodeURIComponent(characterId)}/appearances`);
  return data;
}

export async function fillDirectorInitialCharacterSchedule(novelId:string,input:{provider:string;model:string}) {
  return (await apiClient.post<ApiResponse<import('@ai-novel/shared/types/director/characterAppearances').InitialCharacterScheduleResult>>(
    `/director-next/novels/${encodeURIComponent(novelId)}/character-appearances/initial-schedule`,input,{timeout:180000})).data;
}

export interface WorldMapLayoutEnrichmentResult {
  updatedLocations: number;
  addedConnections: number;
  addedForceRelations: number;
}

export async function enrichDirectorWorldMapLayout(novelId: string, input: { provider: string; model: string }) {
  return (await apiClient.post<ApiResponse<WorldMapLayoutEnrichmentResult>>(
    `/director-next/novels/${encodeURIComponent(novelId)}/world-map/enrich-layout`,
    input,
    { timeout: 180000 },
  )).data;
}

export async function getDirectorNovelCharacterAppearances(novelId: string) {
  const {data} = await apiClient.get<ApiResponse<import('@ai-novel/shared/types/director/characterAppearances').DirectorNovelCharacterAppearances>>(
    `/director-next/novels/${encodeURIComponent(novelId)}/character-appearances`);
  return data;
}

export async function resolveDirectorCharacterCandidates(runId: string, input: import('@ai-novel/shared/types/director/characterCandidates').ResolveDirectorCharacterCandidates) {
  const {data} = await apiClient.post<ApiResponse<unknown>>(`/director-next/runs/${encodeURIComponent(runId)}/character-candidates`, input);
  return data;
}

/** Command deduplication identity, not an authentication token. LAN HTTP lacks randomUUID. */
export function createDirectorCommandKey(): string {
  const crypto = globalThis.crypto;
  if (typeof crypto?.randomUUID === "function") return crypto.randomUUID();
  const entropy = typeof crypto?.getRandomValues === "function"
    ? Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("")
    : Math.random().toString(36).slice(2);
  return `director-next:${Date.now()}:${++directorCommandSequence}:${entropy}`;
}

export async function submitDirectorCommand(command: DirectorCommand): Promise<ApiResponse<{ runId: string; controlVersion: number }>> {
  const { data } = await apiClient.post<ApiResponse<{ runId: string; controlVersion: number }>>(
    "/director-next/commands",
    command,
  );
  return data;
}

export function pauseActiveDirectorRun(view: DashboardView | null | undefined) {
  if (!view?.runId || (view.mode !== "running" && view.mode !== "queued")) {
    throw createUiMessageError({
      key: "directorNext:bookEditNoActiveRunToPause",
      fallback: "当前没有正在运行的自动创作任务。",
    });
  }
  return submitDirectorCommand({
    type: "pause",
    runId: view.runId,
    expectedVersion: view.sourceTrace.controlVersion,
    idempotencyKey: createDirectorCommandKey(),
  });
}

export async function cancelDirectorRunById(runId: string): Promise<ApiResponse<{ runId: string; controlVersion: number }>> {
  const detail = await getDirectorRunDetail(runId);
  const expectedVersion = detail.data?.view.sourceTrace.controlVersion;
  if (typeof expectedVersion !== "number") {
    throw createUiMessageError({
      key: "directorNext:activeRunCancelFailed",
      fallback: "无法读取当前创作状态，请刷新页面后重试。",
    });
  }
  return submitDirectorCommand({
    type: "cancel",
    runId,
    expectedVersion,
    idempotencyKey: createDirectorCommandKey(),
  });
}

export async function getDirectorUsage(runId:string,params:{cursor?:string;limit?:number}={}) {
 const {data}=await apiClient.get<ApiResponse<import('@ai-novel/shared/types/llmUsage').LlmInvocationUsagePage>>(
 '/director-next/runs/'+encodeURIComponent(runId)+'/usage',{params});return data;
}

export interface GenerateDirectorBatchStageSummaryResponse {
  record: import("@ai-novel/shared/types/director/batchStageSummary").BatchStageSummaryRecord | null;
  staleDiscarded: boolean;
  skippedReason: "stale_version" | "existing_completed_same_version" | "existing_partial_same_version" | null;
  deduplicated: boolean;
  error: string | null;
  errorUiMessage?: UiMessage;
}

export async function getDirectorBatchStageSummary(
  novelId: string,
  range?: { from: number; to: number },
): Promise<ApiResponse<import("@ai-novel/shared/types/director/batchStageSummary").DirectorBatchStageSummaryProjection>> {
  const { data } = await apiClient.get<
    ApiResponse<import("@ai-novel/shared/types/director/batchStageSummary").DirectorBatchStageSummaryProjection>
  >(
    `/director-next/novels/${encodeURIComponent(novelId)}/batch-stage-summary`,
    {
      params: range ? { from: range.from, to: range.to } : undefined,
      errorPresentation: "inline",
    },
  );
  return data;
}

export async function updateDirectorBatchStageSummarySettings(
  novelId: string,
  input: import("@ai-novel/shared/types/director/batchStageSummary").BatchStageSummarySettings,
): Promise<ApiResponse<import("@ai-novel/shared/types/director/batchStageSummary").BatchStageSummarySettings>> {
  const { data } = await apiClient.put<
    ApiResponse<import("@ai-novel/shared/types/director/batchStageSummary").BatchStageSummarySettings>
  >(
    `/director-next/novels/${encodeURIComponent(novelId)}/batch-stage-summary/settings`,
    input,
    { errorPresentation: "inline" },
  );
  return data;
}

export async function generateDirectorBatchStageSummary(
  novelId: string,
  input: {
    from: number;
    to: number;
    runId?: string | null;
    provider?: string;
    model?: string;
    temperature?: number;
  },
): Promise<ApiResponse<GenerateDirectorBatchStageSummaryResponse>> {
  const { data } = await apiClient.post<ApiResponse<GenerateDirectorBatchStageSummaryResponse>>(
    `/director-next/novels/${encodeURIComponent(novelId)}/batch-stage-summary/generate`,
    input,
    { timeout: 180000, errorPresentation: "inline" },
  );
  return data;
}

export async function getDirectorBookGoal(
  novelId: string,
): Promise<ApiResponse<{ bookGoal: import("@ai-novel/shared/types/director/bookGoal").BookGoal | null }>> {
  const { data } = await apiClient.get<
    ApiResponse<{ bookGoal: import("@ai-novel/shared/types/director/bookGoal").BookGoal | null }>
  >(
    `/director-next/novels/${encodeURIComponent(novelId)}/book-goal`,
    { errorPresentation: "inline" },
  );
  return data;
}

export async function saveDirectorBookGoal(
  novelId: string,
  input: import("@ai-novel/shared/types/director/bookGoal").SaveBookGoalInput,
): Promise<ApiResponse<{ bookGoal: import("@ai-novel/shared/types/director/bookGoal").BookGoal | null }>> {
  const { data } = await apiClient.put<
    ApiResponse<{ bookGoal: import("@ai-novel/shared/types/director/bookGoal").BookGoal | null }>
  >(
    `/director-next/novels/${encodeURIComponent(novelId)}/book-goal`,
    input,
    { errorPresentation: "inline" },
  );
  return data;
}

export async function organizeDirectorBookGoal(
  novelId: string,
  input: import("@ai-novel/shared/types/director/bookGoal").OrganizeBookGoalInput,
): Promise<ApiResponse<{ bookGoal: import("@ai-novel/shared/types/director/bookGoal").BookGoal }>> {
  const { data } = await apiClient.post<
    ApiResponse<{ bookGoal: import("@ai-novel/shared/types/director/bookGoal").BookGoal }>
  >(
    `/director-next/novels/${encodeURIComponent(novelId)}/book-goal/organize`,
    input,
    { timeout: 120000, errorPresentation: "inline" },
  );
  return data;
}

export async function saveDirectorVolumeTensionCurve(
  novelId: string,
  volumeId: string,
  input: import("@ai-novel/shared/types/director/volumeTensionCurve").SaveVolumeTensionCurveInput,
): Promise<ApiResponse<import("@ai-novel/shared/types/director/volumeTensionCurve").SaveVolumeTensionCurveResult>> {
  const { data } = await apiClient.put<
    ApiResponse<import("@ai-novel/shared/types/director/volumeTensionCurve").SaveVolumeTensionCurveResult>
  >(
    `/director-next/novels/${encodeURIComponent(novelId)}/volumes/${encodeURIComponent(volumeId)}/tension-curve`,
    input,
    { errorPresentation: "inline" },
  );
  return data;
}

export async function suggestDirectorBookEndingOptions(
  novelId: string,
  input: import("@ai-novel/shared/types/director/bookGoal").SuggestBookEndingOptionsInput = {},
): Promise<ApiResponse<import("@ai-novel/shared/types/director/bookGoal").BookEndingOptionsResult>> {
  const { data } = await apiClient.post<
    ApiResponse<import("@ai-novel/shared/types/director/bookGoal").BookEndingOptionsResult>
  >(
    `/director-next/novels/${encodeURIComponent(novelId)}/book-goal/ending-options`,
    input,
    { timeout: 120000, errorPresentation: "inline" },
  );
  return data;
}

export async function checkDirectorBookPlanningConsistency(
  novelId: string,
  input: import("@ai-novel/shared/types/director/bookGoal").CheckBookPlanningConsistencyInput = {},
): Promise<ApiResponse<import("@ai-novel/shared/types/director/bookGoal").BookPlanningConsistencyReport>> {
  const { data } = await apiClient.post<
    ApiResponse<import("@ai-novel/shared/types/director/bookGoal").BookPlanningConsistencyReport>
  >(
    `/director-next/novels/${encodeURIComponent(novelId)}/book-goal/check-planning`,
    input,
    { timeout: 120000, errorPresentation: "inline" },
  );
  return data;
}

export async function saveDirectorBookPeakMap(
  novelId: string,
  input: import("@ai-novel/shared/types/director/bookPeakMap").SaveBookPeakMapInput,
): Promise<ApiResponse<import("@ai-novel/shared/types/director/bookPeakMap").SaveBookPeakMapResult>> {
  const { data } = await apiClient.put<
    ApiResponse<import("@ai-novel/shared/types/director/bookPeakMap").SaveBookPeakMapResult>
  >(
    `/director-next/novels/${encodeURIComponent(novelId)}/book-goal/peak-map`,
    input,
    { errorPresentation: "inline" },
  );
  return data;
}
