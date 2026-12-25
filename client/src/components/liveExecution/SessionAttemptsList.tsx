import { formatNumber, i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import UiText from "@/components/i18n/LocalizedText";
import type { LlmLiveAttempt, LlmLiveSessionSnapshot } from "@ai-novel/shared/types/llmLive";
import { cn } from "@/lib/utils";

function attemptKindLabel(kind: LlmLiveAttempt["kind"]): string {
  switch (kind) {
    case "repair":
      return uiI18n.t("attemptKindRepair", { ns: "liveExecution" });
    case "retry":
      return uiI18n.t("attemptKindRetry", { ns: "liveExecution" });
    case "fallback":
      return uiI18n.t("attemptKindFallback", { ns: "liveExecution" });
    case "semantic-retry":
      return uiI18n.t("attemptKindSemanticRetry", { ns: "liveExecution" });
    default:
      return uiI18n.t("attemptKindMain", { ns: "liveExecution" });
  }
}

function attemptStatusLabel(status: LlmLiveAttempt["status"]): string {
  switch (status) {
    case "completed":
      return uiI18n.t("attemptStatusCompleted", { ns: "liveExecution" });
    case "partial":
      return uiI18n.t("attemptStatusPartial", { ns: "liveExecution" });
    case "failed":
      return uiI18n.t("attemptStatusFailed", { ns: "liveExecution" });
    default:
      return uiI18n.t("attemptStatusRunning", { ns: "liveExecution" });
  }
}

function formatAttemptDuration(durationMs: number | null | undefined): string {
  if (typeof durationMs !== "number" || !Number.isFinite(durationMs)) {
    return uiI18n.t("presentation.unknown", { ns: "liveExecution" });
  }
  const seconds = Math.max(0, durationMs) / 1_000;
  return uiI18n.t("presentation.seconds", {
    ns: "liveExecution",
    seconds: formatNumber(seconds, { minimumFractionDigits: 1, maximumFractionDigits: 1 }),
  });
}

export function SessionAttemptsList({ session }: { session: LlmLiveSessionSnapshot }) {
  useUiTranslation("liveExecution");
  const attempts = session.attempts;
  if (!Array.isArray(attempts) || attempts.length === 0) {
    return null;
  }
  const totalCount = session.totalAttempts ?? attempts.length;
  return (
    <div className="mb-2 border-l-2 border-emerald-400/25 pl-2.5 text-[10px] leading-4 text-emerald-100/75">
      <div className="mb-1 flex flex-wrap items-center gap-x-2 text-[11px] font-semibold text-emerald-200/80">
        <span>
          <UiText
            namespace="liveExecution"
            messageKey="attemptsTitle"
            values={{ count: formatNumber(totalCount) }}
          />
        </span>
        {session.attemptsTruncated ? (
          <span className="font-normal text-amber-200/80">
            {uiI18n.t("attemptsTruncatedNotice", { ns: "liveExecution" })}
          </span>
        ) : null}
      </div>
      <ul className="space-y-1">
        {attempts.map((attempt) => {
          const provider = attempt.provider?.trim() || uiI18n.t("presentation.notRecorded", { ns: "liveExecution" });
          const model = attempt.model?.trim() || uiI18n.t("presentation.notRecorded", { ns: "liveExecution" });
          const usage = attempt.tokenUsage;
          const isFailed = attempt.status === "failed";
          return (
            <li
              key={attempt.invocationId}
              className="flex flex-wrap items-center gap-x-2 gap-y-0.5 border-b border-emerald-400/10 pb-1 last:border-b-0 last:pb-0 tabular-nums"
            >
              <span className="text-emerald-300/80">#{formatNumber(attempt.attemptIndex)}</span>
              <span className="rounded border border-emerald-400/25 px-1 text-emerald-200/90">
                {attemptKindLabel(attempt.kind)}
              </span>
              <span className="max-w-[16rem] truncate text-emerald-100/80">
                {provider} / {model}
              </span>
              <span className={cn(isFailed ? "text-red-300" : "text-emerald-200/75")}>
                {attemptStatusLabel(attempt.status)}
              </span>
              <span className="text-emerald-100/55">{formatAttemptDuration(attempt.durationMs)}</span>
              <span className="text-emerald-100/60">
                {usage
                  ? uiI18n.t("attemptTokensSummary", {
                    ns: "liveExecution",
                    prompt: formatNumber(usage.promptTokens),
                    completion: formatNumber(usage.completionTokens),
                    total: formatNumber(usage.totalTokens),
                  })
                  : uiI18n.t("notReturnedStatus", { ns: "liveExecution" })}
              </span>
              {attempt.routeDegraded ? (
                <span className="text-amber-200/85">
                  {uiI18n.t("attemptRouteDegraded", { ns: "liveExecution" })}
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
