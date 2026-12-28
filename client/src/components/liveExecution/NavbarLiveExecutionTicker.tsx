import { useEffect, useState } from "react";
import { Radio } from "lucide-react";
import { formatNumber, i18n as uiI18n, localizeMessage, useTranslation as useUiTranslation } from "@/i18n";
import { cn } from "@/lib/utils";
import {
  extractReadableLiveSnippet,
  formatCleanLiveTaskName,
  useOptionalSharedLiveExecution,
} from "./LiveExecutionSharedContext";

function tickerPhaseLabel(phase: string): string {
  const labels: Record<string, string> = {
    requesting: uiI18n.t("presentation.connecting", { ns: "liveExecution" }),
    waiting_retry: uiI18n.t("presentation.waitingRetry", { ns: "liveExecution" }),
    streaming: uiI18n.t("presentation.generating", { ns: "liveExecution" }),
    assembling: uiI18n.t("presentation.organizing", { ns: "liveExecution" }),
    validating: uiI18n.t("presentation.checking", { ns: "liveExecution" }),
    repairing: uiI18n.t("presentation.repairing", { ns: "liveExecution" }),
    applying: uiI18n.t("presentation.applying", { ns: "liveExecution" }),
    persisting: uiI18n.t("presentation.saving", { ns: "liveExecution" }),
  };
  return labels[phase] ?? uiI18n.t("presentation.processing", { ns: "liveExecution" });
}

function tickerDurationLabel(startedAtIso: string, nowMs: number): string {
  const startedAt = Date.parse(startedAtIso);
  const durationMs = Number.isFinite(startedAt) ? Math.max(0, nowMs - startedAt) : 0;
  const seconds = durationMs / 1_000;
  if (seconds < 60) {
    return uiI18n.t("presentation.seconds", {
      ns: "liveExecution",
      seconds: formatNumber(seconds, { minimumFractionDigits: 1, maximumFractionDigits: 1 }),
    });
  }
  return uiI18n.t("presentation.minutesAndSeconds", {
    ns: "liveExecution",
    minutes: formatNumber(Math.floor(seconds / 60)),
    seconds: formatNumber(Math.floor(seconds % 60), { minimumIntegerDigits: 2 }),
  });
}

/**
 * Seamless borderless live-status area in the desktop Navbar, directly replacing the
 * old bordered "AI 实况" button on lg+ viewports.
 * - Idle: quiet borderless inline "AI 实况" trigger so history remains one click away.
 * - Active: flows naturally across the open navbar space with pulsing live dot, clean
 *   human prompt name (no internal key), current phase, readable streaming tail, and timer.
 * - Clicking opens/toggles the existing full LiveExecutionDialog floating popup.
 */
export function NavbarLiveExecutionTicker({ className }: { className?: string }) {
  useUiTranslation("liveExecution");
  const shared = useOptionalSharedLiveExecution();
  const [nowMs, setNowMs] = useState(() => Date.now());

  const activeCount = shared?.activeSessions.length ?? 0;
  const activeSession = shared?.latestActiveSession ?? null;

  useEffect(() => {
    if (activeCount === 0) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [activeCount]);

  if (!shared) {
    return null;
  }

  if (activeCount === 0 || !activeSession) {
    return (
      <div className={cn("hidden min-w-0 flex-1 items-center justify-end px-1 lg:flex", className)}>
        <button
          type="button"
          data-navbar-live-trigger="idle"
          onClick={() => shared.setOpen(!shared.open)}
          title={uiI18n.t("viewLiveAiCreation", { ns: "liveExecution" })}
          className={cn(
            "inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground transition-colors",
            "hover:bg-muted/45 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            shared.open && "bg-muted/50 text-foreground",
          )}
        >
          <Radio className="size-3.5 shrink-0 opacity-75" aria-hidden="true" />
          <span>{uiI18n.t("aiLiveLabel", { ns: "liveExecution" })}</span>
        </button>
      </div>
    );
  }

  const taskLabel = formatCleanLiveTaskName(activeSession);
  const phase = tickerPhaseLabel(activeSession.phase);
  const fallbackSnippet = localizeMessage(activeSession.phaseUiMessage, activeSession.phaseMessage)
    || uiI18n.t("presentation.waitingForTheModelToReturnContent", { ns: "liveExecution" });
  const snippet = extractReadableLiveSnippet(activeSession.preview, fallbackSnippet);
  const elapsed = tickerDurationLabel(activeSession.startedAt, nowMs);

  return (
    <div className={cn("hidden min-w-0 flex-1 items-center justify-end px-2 lg:flex", className)}>
      <button
        type="button"
        data-navbar-live-ticker
        onClick={() => shared.setOpen(!shared.open)}
        title={uiI18n.t("viewLiveAiCreation", { ns: "liveExecution" })}
        className={cn(
          "group flex h-8 w-full max-w-2xl min-w-0 items-center justify-end gap-2 rounded-md px-2.5 text-left transition-colors duration-150",
          "hover:bg-muted/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          shared.open && "bg-muted/50",
        )}
      >
        <span className="relative flex size-2 shrink-0" aria-hidden="true">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400/75" />
          <span className="relative inline-flex size-2 rounded-full bg-emerald-500" />
        </span>

        <span className="max-w-[10rem] shrink-0 truncate text-xs font-medium text-foreground">
          {taskLabel}
        </span>

        <span className="shrink-0 text-xs text-emerald-700/90 dark:text-emerald-300/90">
          {phase}
        </span>

        <span className="h-3 w-px shrink-0 bg-border/70" aria-hidden="true" />

        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground/90">
          {snippet}
        </span>

        <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground/75">
          {elapsed}
        </span>

        {activeCount > 1 ? (
          <span className="shrink-0 text-[11px] font-medium tabular-nums text-muted-foreground">
            +{formatNumber(activeCount - 1)}
          </span>
        ) : null}
      </button>
    </div>
  );
}
