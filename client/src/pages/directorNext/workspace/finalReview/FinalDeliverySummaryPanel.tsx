import { useState } from "react";
import { AlertTriangle, Check, Copy, Info, ShieldAlert } from "lucide-react";
import type {
  FinalApprovalStaleChapter,
  FinalDeliverySummary,
} from "@ai-novel/shared/types/director/finalReview/contract";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatNumber, i18n as uiI18n, localizeMessage, useTranslation as useUiTranslation } from "@/i18n";

function changeKindLabel(kind: FinalApprovalStaleChapter["changeKind"]): string {
  const keyMap = {
    manual_edit: "deliveryChangeKindManualEdit",
    revision_or_rewrite: "deliveryChangeKindRevision",
    restored_snapshot: "deliveryChangeKindRestored",
    title_or_order_changed: "deliveryChangeKindStructure",
    added: "deliveryChangeKindAdded",
    removed: "deliveryChangeKindRemoved",
  } as const;
  return uiI18n.t(keyMap[kind], { ns: "directorNext" });
}

function buildCopyableManifestText(summary: FinalDeliverySummary): string {
  const lines = [
    uiI18n.t("deliverySummaryTitle", { ns: "directorNext" }),
    `${uiI18n.t("deliveryScopePlanned", { ns: "directorNext" })}: ${summary.chapterScope.plannedCount}`,
    `${uiI18n.t("deliveryScopeSaved", { ns: "directorNext" })}: ${summary.chapterScope.savedCount}`,
    `${uiI18n.t("deliveryScopePendingOrg", { ns: "directorNext" })}: ${summary.chapterScope.pendingOrganizationCount}`,
    `${uiI18n.t("deliveryScopePendingReview", { ns: "directorNext" })}: ${summary.chapterScope.pendingReviewCount}`,
    `${uiI18n.t("deliveryScopeExportable", { ns: "directorNext" })}: ${summary.chapterScope.exportableCount}`,
    `Version: ${summary.inspectionScope.manuscriptVersion?.slice(0, 12) ?? "-"}`,
    `Inspected: ${summary.inspectionScope.inspectedChapters}/${summary.inspectionScope.totalChapters} (findings: ${summary.inspectionScope.totalFindings})`,
    "",
    ...summary.chapterManifest.map((item) => (
      `- Ch.${item.order} ${item.title} | ${item.wordCount} | sync:${item.syncStatus} | review:${item.reviewStatus} | export:${item.includedInExport ? "yes" : "no"}`
    )),
  ];
  return lines.join("\n");
}

export function FinalDeliverySummaryPanel({
  summary,
  onSelectChapterId,
  onDownloadSavedDraftBackup,
}: {
  summary: FinalDeliverySummary;
  onSelectChapterId?: (chapterId: string) => void;
  onDownloadSavedDraftBackup?: () => void;
}) {
  useUiTranslation("directorNext");
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    if (!navigator.clipboard?.writeText) return;
    try {
      await navigator.clipboard.writeText(buildCopyableManifestText(summary));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      /* Clipboard access may be unavailable. */
    }
  };

  const versionShort = (summary.approvalState.confirmedVersion ?? summary.inspectionScope.manuscriptVersion)?.slice(0, 12) ?? null;

  return (
    <section className="space-y-3 rounded-xl bg-muted/25 p-3.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold text-foreground">
          {uiI18n.t("deliverySummaryTitle", { ns: "directorNext" })}
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
          {versionShort ? (
            <Badge variant="outline" className="font-mono text-[11px]">
              {uiI18n.t("deliveryBoundVersionLabel", { ns: "directorNext", version: versionShort })}
            </Badge>
          ) : null}
          <Button size="sm" variant="ghost" className="h-6 px-2 text-[11px]" onClick={() => void handleCopy()}>
            {copied ? <Check className="mr-1 size-3 text-success" aria-hidden="true" /> : <Copy className="mr-1 size-3" aria-hidden="true" />}
            {uiI18n.t(copied ? "deliveryCopiedSummary" : "deliveryCopySummary", { ns: "directorNext" })}
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {([
          ["deliveryScopePlanned", summary.chapterScope.plannedCount],
          ["deliveryScopeSaved", summary.chapterScope.savedCount],
          ["deliveryScopePendingOrg", summary.chapterScope.pendingOrganizationCount],
          ["deliveryScopePendingReview", summary.chapterScope.pendingReviewCount],
          ["deliveryScopeExportable", summary.chapterScope.exportableCount],
        ] as const).map(([labelKey, count]) => (
          <div key={labelKey} className="rounded-lg bg-background/70 px-2.5 py-2">
            <div className="text-[11px] text-muted-foreground">{uiI18n.t(labelKey, { ns: "directorNext" })}</div>
            <div className="mt-0.5 text-sm font-semibold tabular-nums text-foreground">{formatNumber(count)}</div>
          </div>
        ))}
      </div>

      <p className="text-[11px] text-muted-foreground">
        {summary.chapterScope.exportableOrderRange
          ? uiI18n.t("deliverySavedAndRangeLine", {
            ns: "directorNext",
            saved: formatNumber(summary.savedOutcome.savedChapterCount),
            words: formatNumber(summary.savedOutcome.totalWordCount),
            from: summary.chapterScope.exportableOrderRange.from,
            to: summary.chapterScope.exportableOrderRange.to,
          })
          : uiI18n.t("deliveryNoExportableChapters", { ns: "directorNext" })}
      </p>

      {summary.approvalState.status === "outdated" ? (
        <div role="alert" className="space-y-1.5 rounded-lg border border-warning/40 bg-warning/10 p-2.5 text-warning">
          <div className="flex items-center gap-1.5 font-semibold">
            <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
            <span>{uiI18n.t("deliveryApprovalOutdatedTitle", { ns: "directorNext" })}</span>
          </div>
          <p className="text-[11px] leading-5">
            {uiI18n.t("deliveryApprovalOutdatedDetail", { ns: "directorNext" })}
          </p>
          {summary.approvalState.changedChapters.length > 0 ? (
            <ul className="space-y-0.5 pl-4 text-[11px] list-disc">
              {summary.approvalState.changedChapters.slice(0, 8).map((item) => (
                <li key={`${item.chapterId}:${item.changeKind}`}>
                  {uiI18n.t("deliveryApprovalChangedChapterItem", {
                    ns: "directorNext",
                    order: item.order,
                    title: item.title,
                    kind: changeKindLabel(item.changeKind),
                  })}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {summary.blockingErrors.length > 0 ? (
        <div role="alert" className="space-y-2 rounded-lg border border-destructive/40 bg-destructive/10 p-2.5 text-destructive">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 font-semibold">
              <ShieldAlert className="size-3.5 shrink-0" aria-hidden="true" />
              {uiI18n.t("deliveryBlockingHeading", { ns: "directorNext", count: summary.blockingErrors.length })}
            </span>
            {onDownloadSavedDraftBackup && summary.savedOutcome.canExportSavedDraftBackup ? (
              <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" onClick={onDownloadSavedDraftBackup}>
                {uiI18n.t("deliveryDownloadSavedBackup", { ns: "directorNext" })}
              </Button>
            ) : null}
          </div>
          <ul className="space-y-1.5 text-[11px] leading-5">
            {summary.blockingErrors.map((issue) => (
              <li key={issue.code} className="rounded-md bg-background/70 px-2 py-1.5 text-foreground">
                <div className="font-medium text-destructive">{localizeMessage(issue.titleUiMessage, issue.title)}</div>
                <div className="text-muted-foreground">{localizeMessage(issue.detailUiMessage, issue.detail)}</div>
                <div className="text-muted-foreground">
                  {uiI18n.t("deliveryIssueImpactLabel", { ns: "directorNext" })}: {localizeMessage(issue.impactUiMessage, issue.impact)}
                </div>
                <div className="font-medium text-foreground">
                  {uiI18n.t("deliveryIssueNextStepLabel", { ns: "directorNext" })}: {localizeMessage(issue.nextStepUiMessage, issue.nextStep)}
                </div>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {summary.advisories.length > 0 ? (
        <div className="space-y-1.5 rounded-lg bg-warning/[0.08] p-2.5">
          <div className="flex items-center gap-1.5 font-medium text-foreground">
            <Info className="size-3.5 shrink-0 text-warning" aria-hidden="true" />
            <span>{uiI18n.t("deliveryAdvisoriesHeading", { ns: "directorNext", count: summary.advisories.length })}</span>
          </div>
          <ul className="space-y-1 text-[11px] leading-5 text-muted-foreground">
            {summary.advisories.map((issue) => (
              <li key={issue.code}>
                <span className="font-medium text-foreground">{localizeMessage(issue.titleUiMessage, issue.title)}</span> — {localizeMessage(issue.detailUiMessage, issue.detail)} ({localizeMessage(issue.nextStepUiMessage, issue.nextStep)})
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <details className="border-t border-border/40 pt-2">
        <summary className="cursor-pointer font-medium text-muted-foreground">
          {uiI18n.t("deliveryManifestToggle", {
            ns: "directorNext",
            total: summary.inspectionScope.totalChapters,
            inspected: summary.inspectionScope.inspectedChapters,
            findings: summary.inspectionScope.totalFindings,
          })}
        </summary>
        <ul className="mt-2 max-h-48 divide-y divide-border/40 overflow-y-auto text-[11px]">
          {summary.chapterManifest.map((item) => (
            <li key={item.chapterId} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
              <div className="min-w-0 flex-1">
                {onSelectChapterId && item.hasProse ? (
                  <button
                    type="button"
                    className="truncate text-left font-medium text-foreground hover:underline"
                    onClick={() => onSelectChapterId(item.chapterId)}
                  >
                    Ch.{item.order} · {item.title}
                  </button>
                ) : (
                  <span className="truncate font-medium text-foreground">Ch.{item.order} · {item.title}</span>
                )}
                <span className="ml-2 tabular-nums text-muted-foreground">{formatNumber(item.wordCount)}</span>
              </div>
              <div className="flex flex-wrap items-center gap-1">
                {item.isDirtySinceLastApproval ? (
                  <Badge variant="outline" className="border-warning/50 text-[10px] text-warning">
                    {uiI18n.t("deliveryManifestDirtyBadge", { ns: "directorNext" })}
                  </Badge>
                ) : null}
                {item.syncStatus === "pending" || item.syncStatus === "failed" ? (
                  <Badge variant="outline" className="text-[10px]">
                    {uiI18n.t(
                      item.syncStatus === "failed" ? "deliveryManifestSyncFailed" : "deliveryManifestSyncPending",
                      { ns: "directorNext" },
                    )}
                  </Badge>
                ) : null}
                <Badge variant={item.includedInExport ? "secondary" : "outline"} className="text-[10px]">
                  {uiI18n.t(
                    item.includedInExport ? "deliveryManifestIncluded" : "deliveryManifestExcluded",
                    { ns: "directorNext" },
                  )}
                </Badge>
              </div>
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}
