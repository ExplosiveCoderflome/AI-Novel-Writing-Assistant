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
  runtime: DiagnosticRuntimeKind;
  platform: string;
  osVersion?: string;
  telemetryEnabled: boolean;
  sentryConfigured: boolean;
}
