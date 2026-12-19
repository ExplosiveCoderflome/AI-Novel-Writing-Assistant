import { useState } from "react";
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, RefreshCw, X } from "lucide-react";
import type { WriteGuardItemOutcome, WriteGuardSummary } from "@ai-novel/shared/types/writeGuard";
import { Button } from "@/components/ui/button";
import { i18n as uiI18n, useTranslation } from "@/i18n";

interface WriteGuardSummaryNoticeProps {
  summary: WriteGuardSummary;
  mode?: "result" | "preview";
  onRegenerate?: (items: WriteGuardItemOutcome[]) => void;
  regenerating?: boolean;
  regenerateLabel?: string;
  onDismiss?: () => void;
}

function decisionLabel(
  decision: WriteGuardItemOutcome["decision"],
  isPreview: boolean,
): string {
  if (decision === "apply") {
    if (isPreview) return uiI18n.t("willApply", { ns: "interaction" });
    return uiI18n.t("applied", { ns: "interaction" });
  }
  if (decision === "skip") {
    if (isPreview) return uiI18n.t("willKeep", { ns: "interaction" });
    return uiI18n.t("kept", { ns: "interaction" });
  }
  if (decision === "conflict") return uiI18n.t("review", { ns: "interaction" });
  return uiI18n.t("pending", { ns: "interaction" });
}

function compactPreview(value: string | null | undefined, max = 90): string {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  if (!text) return "";
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

export function WriteGuardSummaryNotice({
  summary,
  mode = "result",
  onRegenerate,
  regenerating = false,
  regenerateLabel,
  onDismiss,
}: WriteGuardSummaryNoticeProps) {
  useTranslation("interaction");
  const isPreview = mode === "preview";
  const attentionItems = summary.items.filter((item) => item.decision !== "apply");
  const regeneratableItems = attentionItems.filter((item) => item.canRegenerate);
  const [expanded, setExpanded] = useState(attentionItems.length > 0 && attentionItems.length <= 5);

  if (summary.items.length === 0) {
    return null;
  }

  const hasWarning = summary.skippedCount > 0 || summary.conflictCount > 0 || summary.pendingCount > 0;
  const parts: string[] = [];
  if (summary.appliedCount > 0) {
    parts.push(
      isPreview
        ? (uiI18n.t("willApplyCount", { ns: "interaction", count: summary.appliedCount }))
        : (uiI18n.t("appliedCount", { ns: "interaction", count: summary.appliedCount })),
    );
  }
  if (summary.skippedCount > 0) {
    parts.push(
      isPreview
        ? (uiI18n.t("willSkipCount", { ns: "interaction", count: summary.skippedCount }))
        : (uiI18n.t("skippedCount", { ns: "interaction", count: summary.skippedCount })),
    );
  }
  if (summary.conflictCount > 0) {
    parts.push(uiI18n.t("changedCount", { ns: "interaction", count: summary.conflictCount }));
  }
  if (summary.pendingCount > 0) {
    parts.push(uiI18n.t("pendingCount", { ns: "interaction", count: summary.pendingCount }));
  }

  return (
    <div
      className={`rounded-xl px-3.5 py-2.5 text-xs ${
        hasWarning
          ? "border border-amber-500/35 bg-amber-500/10 text-amber-950 dark:text-amber-100"
          : "bg-muted/40 text-foreground"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {hasWarning ? (
            <AlertTriangle className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
          ) : (
            <CheckCircle2 className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
          )}
          <span className="font-medium">{parts.join(" · ")}</span>
        </div>

        <div className="flex items-center gap-1.5">
          {onRegenerate && regeneratableItems.length > 0 ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 px-2.5 text-xs"
              disabled={regenerating}
              onClick={() => onRegenerate(regeneratableItems)}
            >
              <RefreshCw className="mr-1 size-3" aria-hidden="true" />
              {regenerateLabel ?? (uiI18n.t("regenerateSkipped", { ns: "interaction" }))}
            </Button>
          ) : null}
          {attentionItems.length > 0 ? (
            <button
              type="button"
              onClick={() => setExpanded((prev) => !prev)}
              className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-xs text-muted-foreground hover:bg-background/60 hover:text-foreground"
            >
              {expanded ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
              <span>{expanded ? (uiI18n.t("hideDetails", { ns: "interaction" })) : (uiI18n.t("viewDetails", { ns: "interaction" }))}</span>
            </button>
          ) : null}
          {onDismiss ? (
            <button
              type="button"
              onClick={onDismiss}
              aria-label={uiI18n.t("dismiss", { ns: "interaction" })}
              className="rounded-md p-1 text-muted-foreground hover:bg-background/60 hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
          ) : null}
        </div>
      </div>

      {expanded && attentionItems.length > 0 ? (
        <ul className="mt-2.5 space-y-2 border-t border-border/50 pt-2">
          {attentionItems.slice(0, 12).map((item, idx) => {
            const currentSnippet = compactPreview(item.currentValue);
            const proposedSnippet = compactPreview(item.proposedValue);
            const showDiff = Boolean(currentSnippet && proposedSnippet && currentSnippet !== proposedSnippet);
            return (
              <li key={`${item.targetId}:${item.field}:${idx}`} className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{item.label || `${item.targetType} · ${item.field}`}</span>
                  <span className="rounded bg-background/70 px-1.5 py-0.5 text-[11px] text-muted-foreground">
                    {decisionLabel(item.decision, isPreview)}
                  </span>
                </div>
                {item.message ? <div className="text-muted-foreground">{item.message}</div> : null}
                {showDiff ? (
                  <div className="grid gap-1 rounded-lg bg-background/70 px-2.5 py-1.5 text-[11px] text-muted-foreground">
                    <div>
                      <span className="font-medium text-foreground">{uiI18n.t("current", { ns: "interaction" })}</span>
                      {currentSnippet}
                    </div>
                    <div>
                      <span className="font-medium text-foreground">{uiI18n.t("suggestion", { ns: "interaction" })}</span>
                      {proposedSnippet}
                    </div>
                  </div>
                ) : null}
              </li>
            );
          })}
          {attentionItems.length > 12 ? (
            <li className="text-muted-foreground">
              {uiI18n.t("keptMore", { ns: "interaction", count: attentionItems.length - 12 })}
            </li>
          ) : null}
        </ul>
      ) : null}
    </div>
  );
}
