import type { DiagnosticRuntimeKind } from "./types.js";
import { redactSensitiveText } from "./sanitize.js";

export const GITHUB_REPO_OWNER = "ExplosiveCoderflome";
export const GITHUB_REPO_NAME = "AI-Novel-Writing-Assistant";
export const GITHUB_NEW_ISSUE_BASE_URL = `https://github.com/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}/issues/new`;
export const MAX_GITHUB_ISSUE_URL_LENGTH = 1800;

export function resolveGithubIssuePlatformOption(
  runtime: DiagnosticRuntimeKind | undefined,
  platform: string | undefined,
): string {
  if (runtime === "demo") {
    return "Demo / staging 演示站";
  }
  if (runtime === "desktop") {
    if (platform && /win/i.test(platform)) {
      return "Windows desktop 桌面版";
    }
    return "Other 其他";
  }
  return "Web / self-hosted 网页自托管";
}

function buildSafeIssueTitle(rawTitle: string | undefined): string {
  const cleaned = redactSensitiveText(rawTitle ?? "", [], 90);
  if (!cleaned) {
    return "[Bug] ";
  }
  const prefixed = /^\[bug\]/i.test(cleaned) ? cleaned : `[Bug] ${cleaned}`;
  return prefixed.length > 100 ? `${prefixed.slice(0, 97)}...` : prefixed;
}

function buildLogsPlaceholder(locale: "zh-CN" | "en", summaryHint?: string): string {
  const hint = summaryHint ? redactSensitiveText(summaryHint, [], 180) : "";
  if (locale === "en") {
    return [
      "<!-- Paste (Ctrl+V / Cmd+V) the sanitized diagnostics report copied to your clipboard here. -->",
      ...(hint ? [`Context: ${hint}`] : []),
    ].join("\n");
  }
  return [
    "<!-- 请在此粘贴（Ctrl+V / Cmd+V）已自动复制到剪贴板的脱敏诊断报告。 -->",
    ...(hint ? [`附注：${hint}`] : []),
  ].join("\n");
}

function serializeIssueUrl(params: URLSearchParams): string {
  return `${GITHUB_NEW_ISSUE_BASE_URL}?${params.toString()}`;
}

export function buildGithubBugIssueUrl(options: {
  title?: string;
  version?: string;
  runtime?: DiagnosticRuntimeKind;
  platform?: string;
  summaryHint?: string;
  locale?: "zh-CN" | "en";
} = {}): string {
  const locale = options.locale === "en" ? "en" : "zh-CN";
  const params = new URLSearchParams();
  params.set("template", "bug_report.yml");
  params.set("labels", "bug");
  params.set("title", buildSafeIssueTitle(options.title));

  if (options.version) {
    const safeVersion = redactSensitiveText(options.version, [], 48);
    if (safeVersion) {
      params.set("version", safeVersion.startsWith("v") ? safeVersion : `v${safeVersion}`);
    }
  }

  params.set("platform", resolveGithubIssuePlatformOption(options.runtime, options.platform));
  params.set("logs", buildLogsPlaceholder(locale, options.summaryHint));

  let candidate = serializeIssueUrl(params);
  if (candidate.length <= MAX_GITHUB_ISSUE_URL_LENGTH) {
    return candidate;
  }

  // Drop optional summary hint first if URL length approaches safe limit.
  params.set("logs", buildLogsPlaceholder(locale));
  candidate = serializeIssueUrl(params);
  if (candidate.length <= MAX_GITHUB_ISSUE_URL_LENGTH) {
    return candidate;
  }

  // Drop logs placeholder next.
  params.delete("logs");
  candidate = serializeIssueUrl(params);
  if (candidate.length <= MAX_GITHUB_ISSUE_URL_LENGTH) {
    return candidate;
  }

  // Last resort: truncate title so URL is strictly bounded.
  const minimal = new URLSearchParams();
  minimal.set("template", "bug_report.yml");
  minimal.set("labels", "bug");
  minimal.set("title", "[Bug] ");
  return serializeIssueUrl(minimal);
}
