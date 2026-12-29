import {
  buildGithubBugIssueUrl,
  type DiagnosticRuntimeKind,
} from "@ai-novel/shared/diagnostics";
import { exportDiagnosticsReport, getDiagnosticsStatus } from "../api/settings.ts";
import { APP_DISPLAY_VERSION, APP_RUNTIME, APP_VERSION } from "./constants.ts";
import { openDesktopExternalUrl } from "./desktop.ts";
export { shouldAttachErrorToastGuidance } from "./diagnosticsGuidancePolicy.ts";

export async function copyTextToClipboard(text: string): Promise<void> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // Fallback for non-secure LAN contexts.
    }
  }
  if (typeof document === "undefined") {
    throw new Error("copy_failed");
  }
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "true");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  const ok = document.execCommand("copy");
  textarea.remove();
  if (!ok) {
    throw new Error("copy_failed");
  }
}

export async function openExternalUrlSafely(url: string): Promise<boolean> {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") {
      return false;
    }
    const safeUrl = parsed.toString();
    if (APP_RUNTIME === "desktop") {
      return await openDesktopExternalUrl(safeUrl);
    }
    if (typeof window !== "undefined" && typeof window.open === "function") {
      window.open(safeUrl, "_blank", "noopener,noreferrer");
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export async function openGithubBugIssueWithReport(options: {
  title?: string;
  summaryHint?: string;
  locale?: "zh-CN" | "en";
} = {}): Promise<{ copied: boolean; opened: boolean; url: string }> {
  const [reportResult, statusResult] = await Promise.allSettled([
    exportDiagnosticsReport(),
    getDiagnosticsStatus(),
  ]);

  let copied = false;
  if (reportResult.status === "fulfilled" && reportResult.value) {
    try {
      await copyTextToClipboard(reportResult.value);
      copied = true;
    } catch {
      copied = false;
    }
  }

  const statusData = statusResult.status === "fulfilled" ? statusResult.value?.data : undefined;
  const runtime: DiagnosticRuntimeKind = statusData?.runtime
    ?? (APP_RUNTIME === "desktop" ? "desktop" : "server");
  const version = statusData?.displayVersion
    || (statusData?.version && statusData.version !== APP_VERSION ? statusData.version : APP_DISPLAY_VERSION);
  const platform = statusData?.platform;

  const url = buildGithubBugIssueUrl({
    title: options.title,
    version,
    runtime,
    platform,
    summaryHint: options.summaryHint,
    locale: options.locale,
  });

  const opened = await openExternalUrlSafely(url);
  return { copied, opened, url };
}
