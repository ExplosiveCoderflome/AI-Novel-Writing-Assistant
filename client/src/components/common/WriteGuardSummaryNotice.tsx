import { useState } from "react";
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, RefreshCw, X } from "lucide-react";
import type { WriteGuardItemOutcome, WriteGuardSummary } from "@ai-novel/shared/types/writeGuard";
import { Button } from "@/components/ui/button";
import { getLocale } from "@/i18n";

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
  isEn: boolean,
  isPreview: boolean,
): string {
  if (decision === "apply") {
    if (isPreview) return isEn ? "Will apply" : "将恢复/应用";
    return isEn ? "Applied" : "已应用";
  }
  if (decision === "skip") {
    if (isPreview) return isEn ? "Will keep" : "将保留现有";
    return isEn ? "Kept existing" : "已跳过";
  }
  if (decision === "conflict") return isEn ? "Needs review" : "有新变动";
  return isEn ? "Pending" : "待确认";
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
  const isEn = getLocale().startsWith("en");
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
        ? (isEn ? `Will apply ${summary.appliedCount}` : `将恢复 ${summary.appliedCount} 项`)
        : (isEn ? `Applied ${summary.appliedCount}` : `已应用 ${summary.appliedCount} 项`),
    );
  }
  if (summary.skippedCount > 0) {
    parts.push(
      isPreview
        ? (isEn ? `Will skip ${summary.skippedCount}` : `将保留跳过 ${summary.skippedCount} 项`)
        : (isEn ? `Skipped ${summary.skippedCount}` : `已跳过 ${summary.skippedCount} 项`),
    );
  }
  if (summary.conflictCount > 0) {
    parts.push(isEn ? `Needs update ${summary.conflictCount}` : `有新变动 ${summary.conflictCount} 项`);
  }
  if (summary.pendingCount > 0) {
    parts.push(isEn ? `Pending ${summary.pendingCount}` : `待确认 ${summary.pendingCount} 项`);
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
              {regenerateLabel ?? (isEn ? "Regenerate skipped" : "按最新内容重新生成")}
            </Button>
          ) : null}
          {attentionItems.length > 0 ? (
            <button
              type="button"
              onClick={() => setExpanded((prev) => !prev)}
              className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-xs text-muted-foreground hover:bg-background/60 hover:text-foreground"
            >
              {expanded ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
              <span>{expanded ? (isEn ? "Hide details" : "收起明细") : (isEn ? "View details" : "查看明细")}</span>
            </button>
          ) : null}
          {onDismiss ? (
            <button
              type="button"
              onClick={onDismiss}
              aria-label={isEn ? "Dismiss" : "关闭"}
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
                    {decisionLabel(item.decision, isEn, isPreview)}
                  </span>
                </div>
                {item.message ? <div className="text-muted-foreground">{item.message}</div> : null}
                {showDiff ? (
                  <div className="grid gap-1 rounded-lg bg-background/70 px-2.5 py-1.5 text-[11px] text-muted-foreground">
                    <div>
                      <span className="font-medium text-foreground">{isEn ? "Current: " : "当前保留："}</span>
                      {currentSnippet}
                    </div>
                    <div>
                      <span className="font-medium text-foreground">{isEn ? "AI suggestion: " : "本次建议："}</span>
                      {proposedSnippet}
                    </div>
                  </div>
                ) : null}
              </li>
            );
          })}
          {attentionItems.length > 12 ? (
            <li className="text-muted-foreground">
              {isEn
                ? `...and ${attentionItems.length - 12} more items.`
                : `……另有 ${attentionItems.length - 12} 项已保留现有内容。`}
            </li>
          ) : null}
        </ul>
      ) : null}
    </div>
  );
}
