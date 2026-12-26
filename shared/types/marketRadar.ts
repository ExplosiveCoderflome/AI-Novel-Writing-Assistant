import type {
  NovelCreateResourceRecommendation,
  NovelResourceRecommendationOption,
} from "./novelResourceRecommendation.js";

export const MARKET_RADAR_PLATFORMS = ["fanqie", "qidian", "jinjiang"] as const;
export type MarketRadarPlatform = typeof MARKET_RADAR_PLATFORMS[number];

export const MARKET_INFLUENCE_MODES = ["follow_hot", "differentiate", "light"] as const;
export type MarketInfluenceMode = typeof MARKET_INFLUENCE_MODES[number];

export type MarketScanStatus = "queued" | "running" | "ready" | "analyzing" | "succeeded" | "partial" | "failed" | "interrupted";
export type MarketTrendDirection = "current" | "rising" | "stable" | "falling";

export const MARKET_RADAR_ANALYSIS_STARTABLE_STATUSES = ["ready", "partial", "interrupted", "succeeded"] as const satisfies readonly MarketScanStatus[];

export function canStartMarketRadarAnalysis(status: MarketScanStatus): boolean {
  return MARKET_RADAR_ANALYSIS_STARTABLE_STATUSES.some((candidate) => candidate === status);
}

export function resolveMarketRadarAnalysisAvailability(input: {
  hasReport: boolean;
  scanning: boolean;
  analyzing: boolean;
  selectedItemCount: number;
}): {
  selectionDisabled: boolean;
  startDisabled: boolean;
  canViewReport: boolean;
} {
  const selectionDisabled = input.scanning || input.analyzing;
  return {
    selectionDisabled,
    startDisabled: selectionDisabled || input.selectedItemCount === 0,
    canViewReport: input.hasReport,
  };
}

export function resolveMarketRadarPollingRunId(
  activeRunId: string,
  latestRun?: { id: string; status: MarketScanStatus } | null,
): string {
  if (activeRunId) return activeRunId;
  return latestRun?.status === "analyzing" ? latestRun.id : "";
}

export function shouldResetMarketRadarSignalSelection(
  selectedReportId: string,
  availableReportId?: string | null,
): boolean {
  return Boolean(availableReportId && selectedReportId !== availableReportId);
}

export interface MarketRadarListSource {
  platform: MarketRadarPlatform;
  platformLabel: string;
  listKey: string;
  listLabel: string;
  channel: "male" | "female" | "general";
  sourceUrl: string;
}

export interface MarketRankingItem {
  id: string;
  platform: MarketRadarPlatform;
  listKey: string;
  rank: number;
  title: string;
  author?: string | null;
  category?: string | null;
  tags: string[];
  synopsis?: string | null;
  heatLabel?: string | null;
  serialStatus?: string | null;
  sourceUrl: string;
}

export interface MarketRadarSignal {
  id: string;
  kind: "genre" | "protagonist" | "advantage" | "opening" | "relationship" | "title_pattern" | "opportunity" | "crowding";
  label: string;
  summary: string;
  direction: MarketTrendDirection;
  heat: number;
  crowding: number;
  recommended: boolean;
}

export interface MarketPlatformStatus {
  platform: MarketRadarPlatform;
  status: "succeeded" | "failed" | "stale";
  itemCount: number;
  capturedAt?: string | null;
  error?: string | null;
}

export interface MarketFoundationCandidate {
  existingId: string | null;
  name: string;
  reason: string;
}

export interface MarketProductionFoundationCandidate {
  genre: MarketFoundationCandidate;
  primaryStoryMode: MarketFoundationCandidate;
  secondaryStoryMode?: MarketFoundationCandidate | null;
}

export interface MarketProductionFoundationSyncState {
  genre?: NovelResourceRecommendationOption | null;
  storyModes?: {
    primaryStoryMode: NovelResourceRecommendationOption;
    secondaryStoryMode?: NovelResourceRecommendationOption | null;
  } | null;
}

export interface MarketRadarExecutionDiagnostics {
  provider?: string | null;
  model?: string | null;
  fallbackUsed: boolean;
  routeDegraded?: boolean;
  fallbackStages?: string[];
}

export interface MarketTrendReport {
  id: string;
  scanRunId: string;
  summary: string;
  signals: MarketRadarSignal[];
  analyzedLists?: MarketRadarAnalysisListSelection[];
  analyzedItemIds?: string[];
  platformStatuses: MarketPlatformStatus[];
  productionFoundationCandidate?: MarketProductionFoundationCandidate | null;
  productionFoundationSync?: MarketProductionFoundationSyncState | null;
  fallbackUsed?: boolean;
  executionDiagnostics?: MarketRadarExecutionDiagnostics | null;
  createdAt: string;
}

export interface MarketSavedTopic {
  id: string;
  reportId: string;
  signalId: string;
  kind: MarketRadarSignal["kind"];
  label: string;
  summary: string;
  direction: MarketTrendDirection;
  heat: number;
  crowding: number;
  createdAt: string;
}

export interface SaveMarketTopicRequest {
  reportId: string;
  signalId: string;
}

export interface MarketScanRun {
  id: string;
  status: MarketScanStatus;
  progress: number;
  requestedPlatforms: MarketRadarPlatform[];
  platformStatuses: MarketPlatformStatus[];
  rankingItems: MarketRankingItem[];
  report?: MarketTrendReport | null;
  provider?: string | null;
  model?: string | null;
  fallbackUsed?: boolean;
  executionDiagnostics?: MarketRadarExecutionDiagnostics | null;
  reused?: boolean;
  lastError?: string | null;
  createdAt: string;
  startedAt?: string | null;
  finishedAt?: string | null;
}

export interface MarketCreativeSeed {
  openingIdea: string;
  coreAdvantage: string;
  bookSellingPoint: string;
  first30ChapterPromise: string;
}

export interface MarketCreativeBrief {
  id: string;
  reportId: string;
  influenceMode: MarketInfluenceMode;
  selectedSignals: MarketRadarSignal[];
  summary: string;
  promptBlock: string;
  creativeSeed?: MarketCreativeSeed | null;
  productionFoundation?: NovelCreateResourceRecommendation | null;
  foundationStatus?: "resolved" | "pending" | "failed" | "legacy";
  foundationWarning?: string | null;
  createdAt: string;
}

export interface CreateMarketScanRequest {
  platforms?: MarketRadarPlatform[];
  force?: boolean;
}

export interface MarketRadarAnalysisListSelection {
  platform: MarketRadarPlatform;
  listKey: string;
}

export interface StartMarketRadarAnalysisRequest {
  selectedLists?: MarketRadarAnalysisListSelection[];
  selectedItemIds?: string[];
}

export interface CreateMarketCreativeBriefRequest {
  reportId: string;
  signalIds: string[];
  influenceMode: MarketInfluenceMode;
}
