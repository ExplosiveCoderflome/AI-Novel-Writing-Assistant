import type { ProviderAuthMode, ProviderRequestProtocol, ReasoningEffort } from "./llm.js";

export interface LlmResolutionDiagnostics {
  host: string | null;
  authMode: ProviderAuthMode;
  protocol: ProviderRequestProtocol;
  reasoningEnabled: boolean;
  reasoningEffort: ReasoningEffort | null;
  source: "cache" | "saved" | "defaults" | "override";
  cachedAt: string | null;
  route: "provider" | "task" | "explicit";
  routeDegraded: boolean;
  fallbackUsed: boolean;
  failure?: "cancelled" | "partial" | "request" | "structure";
  httpStatus?: number;
}

export interface ProviderResolutionSummary {
  provider: string;
  model: string;
  resolutionDiagnostics: LlmResolutionDiagnostics;
  savedMatches: boolean | null;
}

/** Provider-reported input accounting. Cache writes are included in cache misses. */
export interface LlmInputCacheUsage {
  cacheHitTokens: number | null;
  cacheMissTokens: number | null;
  cacheWriteTokens: number | null;
  cacheUsageStatus: "reported" | "unavailable" | "invalid";
}

export interface LlmOutputBudgetTrace {
  source: "task" | "route" | "automatic" | "frozen" | "endpoint" | "structured" | "provider";
  requestedMaxTokens: number | null;
  routeMaxTokens: number | null;
  automaticMaxTokens: number | null;
  endpointMaxTokens: number | null;
  frozenMaxTokens: number | null;
  structuredMaxTokens: number | null;
  reasoningReserveTokens?: number;
  finalMaxTokens: number | null;
}

export interface LlmInvocationUsageItem {
 resolutionDiagnostics?: LlmResolutionDiagnostics;
 invocationId:string; runId:string|null; generationJobId:string|null; workflowTaskId:string|null;
 novelId:string|null; chapterId:string|null; stage:string|null; provider:string|null; model:string|null;
 requestProtocol:string; promptId:string|null; promptVersion:string|null;
 status:string; startedAt:string; finishedAt:string;
 durationMs:number|null; firstTokenMs:number|null; attemptNumber:number; chainId:string|null; parentInvocationId:string|null; structuredMode:string|null;
 promptTokens:number|null; completionTokens:number|null; totalTokens:number|null; inputCache:LlmInputCacheUsage;
 budgetTrace?: LlmOutputBudgetTrace | null;
 finishReason?: string | null;
 structureStatus?: "valid" | "invalid" | null;
}
export interface LlmInvocationUsagePage {
 items:LlmInvocationUsageItem[]; nextCursor:string|null;
 recordedSummary:{inputCache:LlmInputCacheUsage;recordedCallCount:number;unknownCallCount:number;invalidCallCount:number;partialCallCount:number};
}

/** Known physical-call usage only. Null means no provider report, never an estimate. */
export interface NovelUsageSummary {
  recordedCallCount: number;
  promptTokens: number | null;
  completionTokens: number | null;
  totalTokens: number | null;
  cacheHitTokens: number | null;
  cacheMissTokens: number | null;
  unknownUsageCallCount: number;
  cacheReportedCallCount: number;
  failedCallCount: number;
  partialCallCount: number;
}

export interface NovelUsageQuery {
  limit?: number;
  cursor?: string | null;
  chapterId?: string;
  stage?: string;
  provider?: string;
  model?: string;
  status?: "completed" | "partial" | "failed";
}

export interface NovelUsageChapter {
  id: string;
  order: number;
  title: string;
}

export interface NovelUsagePage {
  novel: { id: string; title: string };
  summary: NovelUsageSummary;
  filteredSummary: NovelUsageSummary;
  chapterBreakdown: (NovelUsageSummary & { chapterId: string | null; label: string })[];
  facets: { chapters: NovelUsageChapter[]; stages: string[]; providers: string[]; models: string[] };
  items: (LlmInvocationUsageItem & { chapter: NovelUsageChapter | null })[];
  nextCursor: string | null;
  firstRecordedAt: string | null;
  timing: NovelUsageTiming;
}

export interface LlmInvocationPayloadData {
  messages: { role: string; content: unknown }[];
  response: string;
  parsed: unknown;
  error: string | null;
}
export interface LlmInvocationDetail {
  item: LlmInvocationUsageItem;
  payload: LlmInvocationPayloadData | null;
  chain: LlmInvocationUsageItem[];
}
export interface NovelUsageTiming {
  averageMs: number | null;
  slowest: { invocationId: string; durationMs: number } | null;
  chapters: { chapterId: string | null; steps: { stage: string | null; durationMs: number }[] }[];
}
export interface InvocationHistorySettings { enabled: boolean; retentionDays: number; maxMb: number }
