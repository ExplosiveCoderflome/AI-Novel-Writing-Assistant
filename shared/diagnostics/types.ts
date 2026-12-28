export const DIAGNOSTIC_RESULT_CATEGORIES = [
  "success",
  "network_timeout",
  "connection_reset",
  "provider_4xx",
  "provider_5xx",
  "local_exception",
] as const;

export type DiagnosticResultCategory = (typeof DIAGNOSTIC_RESULT_CATEGORIES)[number];

export type DiagnosticRuntimeKind = "desktop" | "server" | "demo";

export interface DiagnosticRequestRecord {
  id: string;
  timestamp: string;
  provider: string;
  model: string;
  durationMs: number;
  category: DiagnosticResultCategory;
  httpStatus: number | null;
  errorCode: string | null;
  requestProtocol: string | null;
  operation: string | null;
  release: string;
  platform: string;
  runtime: DiagnosticRuntimeKind;
}

export interface DiagnosticCategoryCounts {
  success: number;
  network_timeout: number;
  connection_reset: number;
  provider_4xx: number;
  provider_5xx: number;
  local_exception: number;
}

export interface DiagnosticsSummary {
  totalRequests: number;
  failureCount: number;
  countsByCategory: DiagnosticCategoryCounts;
  medianDurationMs: number | null;
  maxDurationMs: number | null;
  lastRecordedAt: string | null;
}

export interface DiagnosticsStatusSnapshot {
  runtime: DiagnosticRuntimeKind;
  release: string;
  version: string;
  buildChannel?: string;
  buildSha?: string;
  displayVersion?: string;
  platform: string;
  sentryConfigured: boolean;
  telemetryEnabled: boolean;
  telemetryActive: boolean;
  canToggleTelemetry: boolean;
  tracesSampleRate: number;
  summary: DiagnosticsSummary;
}

export interface DiagnosticsExportMeta {
  generatedAt: string;
  release: string;
  version: string;
  buildChannel?: string;
  buildSha?: string;
  displayVersion?: string;
  runtime: DiagnosticRuntimeKind;
  platform: string;
  osVersion?: string;
  telemetryEnabled: boolean;
  sentryConfigured: boolean;
}

export const DIAGNOSTICS_FEEDBACK_LIMITS = {
  minDescriptionLength: 5,
  maxDescriptionLength: 2000,
  maxContactLength: 160,
  maxMetadataSummaryLength: 1200,
  maxRequestBodyBytes: 16 * 1024,
} as const;

export interface OneShotDiagnosticSendInput {
  source?: string;
  provider?: string | null;
  model?: string | null;
  category?: DiagnosticResultCategory;
  httpStatus?: number | null;
  errorCode?: string | null;
  requestProtocol?: string | null;
  operation?: string | null;
}

export interface OneShotDiagnosticSendResult {
  sent: boolean;
  reason?: "sentry_not_configured" | "send_failed";
  eventId: string | null;
  release: string;
  environment: string;
  telemetryEnabled: boolean;
}

export interface BugFeedbackSubmitInput {
  description: string;
  contact?: string;
  includeDiagnosticsSummary?: boolean;
  source?: string;
  associatedEventId?: string | null;
}

export interface BugFeedbackSubmitResult {
  sent: boolean;
  reason?: "sentry_not_configured" | "send_failed";
  eventId: string | null;
  release: string;
  environment: string;
  includedDiagnosticsSummary: boolean;
}
