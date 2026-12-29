import {
  DIAGNOSTICS_FEEDBACK_LIMITS,
  DIAGNOSTIC_RESULT_CATEGORIES,
  type DiagnosticCategoryCounts,
  type DiagnosticRequestRecord,
  type DiagnosticsExportMeta,
  type DiagnosticsSummary,
} from "./types.js";
import { redactSensitiveText, sanitizeDiagnosticRecord } from "./sanitize.js";

function computeMedian(values: number[]): number | null {
  if (values.length === 0) {
    return null;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? Math.round((sorted[mid - 1] + sorted[mid]) / 2)
    : sorted[mid];
}

export function summarizeDiagnosticRecords(records: readonly DiagnosticRequestRecord[]): DiagnosticsSummary {
  const countsByCategory: DiagnosticCategoryCounts = {
    success: 0,
    network_timeout: 0,
    connection_reset: 0,
    provider_4xx: 0,
    provider_5xx: 0,
    local_exception: 0,
  };
  const durations: number[] = [];
  let failureCount = 0;
  let lastRecordedAt: string | null = null;

  for (const record of records) {
    countsByCategory[record.category] += 1;
    if (record.category !== "success") {
      failureCount += 1;
    }
    if (Number.isFinite(record.durationMs) && record.durationMs >= 0) {
      durations.push(Math.round(record.durationMs));
    }
    if (!lastRecordedAt || record.timestamp > lastRecordedAt) {
      lastRecordedAt = record.timestamp;
    }
  }

  return {
    totalRequests: records.length,
    failureCount,
    countsByCategory,
    medianDurationMs: computeMedian(durations),
    maxDurationMs: durations.length > 0 ? Math.max(...durations) : null,
    lastRecordedAt,
  };
}

function escapeMarkdownCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") {
    return "-";
  }
  return redactSensitiveText(String(value), [], 96).replace(/\|/g, "\\|");
}

export function formatDiagnosticsIssueReport(input: {
  meta: DiagnosticsExportMeta;
  records: readonly DiagnosticRequestRecord[];
  maxRows?: number;
}): string {
  const maxRows = Math.max(1, Math.min(200, input.maxRows ?? 100));
  const sanitizedRecords = input.records
    .map((record) => sanitizeDiagnosticRecord(record))
    .sort((left, right) => right.timestamp.localeCompare(left.timestamp));
  const summary = summarizeDiagnosticRecords(sanitizedRecords);
  const rows = sanitizedRecords.slice(0, maxRows);

  const lines: string[] = [
    "## AI Novel Writing Assistant - Diagnostics Report",
    "",
    "> Automatically sanitized metadata only, for error troubleshooting and bug fixes only. Contains NO API keys, authorization headers, prompts, novel prose, or local file paths.",
    "",
    "### Environment",
    "",
    `- Generated At (UTC): \`${escapeMarkdownCell(input.meta.generatedAt)}\``,
    `- Release: \`${escapeMarkdownCell(input.meta.release)}\``,
    `- Version: \`${escapeMarkdownCell(input.meta.displayVersion || input.meta.version)}\``,
    `- Runtime: \`${escapeMarkdownCell(input.meta.runtime)}\``,
    `- Platform: \`${escapeMarkdownCell(input.meta.platform)}\``,
    ...(input.meta.osVersion ? [`- OS Version: \`${escapeMarkdownCell(input.meta.osVersion)}\``] : []),
    `- Anonymous Sentry Reporting: \`${input.meta.telemetryEnabled ? "enabled" : "disabled"}\``,
    `- Sentry DSN Configured: \`${input.meta.sentryConfigured ? "yes" : "no"}\``,
    "",
    "### Summary",
    "",
    "| Metric | Value |",
    "| --- | --- |",
    `| Total Requests | ${summary.totalRequests} |`,
    `| Failures | ${summary.failureCount} |`,
    `| Median Duration (ms) | ${summary.medianDurationMs ?? "-"} |`,
    `| Max Duration (ms) | ${summary.maxDurationMs ?? "-"} |`,
    ...DIAGNOSTIC_RESULT_CATEGORIES.map((category) => `| Category: \`${category}\` | ${summary.countsByCategory[category]} |`),
    "",
    `### Recent Requests (latest ${rows.length} of ${sanitizedRecords.length})`,
    "",
  ];

  if (rows.length === 0) {
    lines.push("No model requests have been recorded yet.");
  } else {
    lines.push(
      "| Time (UTC) | Provider | Model | Protocol | Operation | Duration (ms) | Category | Status / Code |",
      "| --- | --- | --- | --- | --- | ---: | --- | --- |",
    );
    for (const record of rows) {
      const statusParts = [
        record.httpStatus !== null ? String(record.httpStatus) : null,
        record.errorCode,
      ].filter(Boolean);
      lines.push(
        `| ${escapeMarkdownCell(record.timestamp)} | ${escapeMarkdownCell(record.provider)} | ${escapeMarkdownCell(record.model)} | ${escapeMarkdownCell(record.requestProtocol)} | ${escapeMarkdownCell(record.operation)} | ${record.durationMs} | \`${record.category}\` | ${escapeMarkdownCell(statusParts.join(" / "))} |`,
      );
    }
  }

  lines.push("");
  return lines.join("\n");
}

export function formatDiagnosticsCompactSummary(input: {
  meta: DiagnosticsExportMeta;
  records: readonly DiagnosticRequestRecord[];
  maxRecentFailures?: number;
  maxLength?: number;
}): string {
  const maxRecentFailures = Math.max(1, Math.min(10, input.maxRecentFailures ?? 5));
  const maxLength = Math.max(120, Math.min(4000, input.maxLength ?? DIAGNOSTICS_FEEDBACK_LIMITS.maxMetadataSummaryLength));
  const sanitizedRecords = input.records
    .map((record) => sanitizeDiagnosticRecord(record))
    .sort((left, right) => right.timestamp.localeCompare(left.timestamp));
  const summary = summarizeDiagnosticRecords(sanitizedRecords);
  const recentFailures = sanitizedRecords
    .filter((record) => record.category !== "success")
    .slice(0, maxRecentFailures);

  const lines: string[] = [
    `release=${redactSensitiveText(input.meta.release, [], 80)}`,
    `version=${redactSensitiveText(input.meta.displayVersion || input.meta.version, [], 48)}`,
    `runtime=${input.meta.runtime}`,
    `platform=${redactSensitiveText(input.meta.platform, [], 64)}`,
    `total=${summary.totalRequests} failures=${summary.failureCount} medianMs=${summary.medianDurationMs ?? "-"} maxMs=${summary.maxDurationMs ?? "-"}`,
    `categories=${DIAGNOSTIC_RESULT_CATEGORIES.map((category) => `${category}:${summary.countsByCategory[category]}`).join(",")}`,
  ];

  if (recentFailures.length > 0) {
    lines.push("recentFailures:");
    for (const record of recentFailures) {
      const statusToken = [
        record.httpStatus !== null ? String(record.httpStatus) : null,
        record.errorCode,
      ].filter(Boolean).join("/") || "-";
      lines.push(
        `- ${record.timestamp} ${record.provider}/${record.model} proto=${record.requestProtocol ?? "-"} op=${record.operation ?? "-"} ${record.durationMs}ms ${record.category} (${statusToken})`,
      );
    }
  }

  const combined = lines.join("\n");
  if (combined.length > maxLength) {
    return `${combined.slice(0, Math.max(1, maxLength - 3))}...`;
  }
  return combined;
}
