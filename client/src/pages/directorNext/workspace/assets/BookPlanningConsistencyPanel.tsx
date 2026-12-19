import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { CheckCircle2, ClipboardCheck, Loader2, Sparkles } from "lucide-react";
import type { BookPlanningConsistencyReport } from "@ai-novel/shared/types/director/bookGoal";
import { planningCheckRevision } from "@ai-novel/shared/types/director/bookGoal";
import type { DirectorWorkspaceRevisionSummary } from "@ai-novel/shared/types/director/workspaceStatus";
import { checkDirectorBookPlanningConsistency, getDirectorWorkspaceStatus } from "@/api/directorNext";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";

interface BookPlanningConsistencyPanelProps {
  novelId: string;
  hasVolumes: boolean;
  revision?: DirectorWorkspaceRevisionSummary;
  preview?: boolean;
  onHandoffToBookEdit?: (prompt: string) => void;
}

export function buildPlanningAdjustmentPrompt(
  report: BookPlanningConsistencyReport,
  locale: "zh-CN" | "en",
): string {
  const topIssues = report.issues.slice(0, 5);
  if (locale === "en") {
    const issueLines = topIssues.length > 0
      ? topIssues.map((item, idx) => `${idx + 1}. ${item.title}: ${item.detail}`).join("\n")
      : report.summary;
    return [
      "I just ran a whole-book planning consistency check and want to adjust the remaining unwritten plan while preserving all written prose.",
      "Issues found:",
      issueLines,
      "Please propose a previewable change plan that aligns the upcoming volumes and progression ladder with my book goal.",
    ].join("\n");
  }
  const issueLines = topIssues.length > 0
    ? topIssues.map((item, idx) => `${idx + 1}. ${item.title}：${item.detail}`).join("\n")
    : report.summary;
  return [
    "我刚检查了全书规划一致性，希望保留所有已写正文，仅调整后续未写分卷与推进阶梯。",
    "本次发现的问题：",
    issueLines,
    "请先给出可预览、可勾选的调整方案，让后续分卷稳步抵达我的全书目标。",
  ].join("\n");
}

function severityBadgeClass(severity: "low" | "medium" | "high"): string {
  if (severity === "high") return "bg-destructive/12 text-destructive";
  if (severity === "medium") return "bg-warning/15 text-warning";
  return "bg-muted text-muted-foreground";
}

export function BookPlanningConsistencyPanel({
  novelId,
  hasVolumes,
  revision,
  preview = false,
  onHandoffToBookEdit,
}: BookPlanningConsistencyPanelProps) {
  useUiTranslation("directorNext");
  const locale = uiI18n.resolvedLanguage === "en" ? "en" : "zh-CN";
  const [report, setReport] = useState<BookPlanningConsistencyReport | null>(null);
  const [dismissed, setDismissed] = useState(false);

  const [outdated, setOutdated] = useState(false);
  const stale = outdated || !report?.sourceRevision || report.sourceRevision !== planningCheckRevision(revision);
  const verify = useMutation({
    mutationFn: async (checked: BookPlanningConsistencyReport) => {
      const status = await getDirectorWorkspaceStatus(novelId);
      if (!status.success || !status.data) throw new Error(uiI18n.t("bookOverview.planningCheckFailed", { ns: "directorNext" }));
      return checked.sourceRevision === planningCheckRevision(status.data);
    },
    onError: (error) => toast.error(error.message),
  });

  const checkMutation = useMutation({
    mutationFn: async () => {
      const response = await checkDirectorBookPlanningConsistency(novelId, {});
      if (!response.success || !response.data) {
        throw new Error(response.error || uiI18n.t("bookOverview.planningCheckFailed", { ns: "directorNext" }));
      }
      return response.data;
    },
    onSuccess: (data) => {
      setReport(data);
      setOutdated(false);
      setDismissed(false);
    },
    onError: (error) => {
      toast.error(
        error instanceof Error
          ? error.message
          : uiI18n.t("bookOverview.planningCheckFailed", { ns: "directorNext" }),
      );
    },
  });

  if (preview) return null;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-0.5">
          <p className="text-xs text-muted-foreground">
            {hasVolumes
              ? uiI18n.t("bookOverview.planningCheckHint", { ns: "directorNext" })
              : uiI18n.t("bookOverview.planningCheckNoVolumes", { ns: "directorNext" })}
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!hasVolumes || checkMutation.isPending || verify.isPending}
          onClick={() => checkMutation.mutate()}
        >
          {checkMutation.isPending ? (
            <Loader2 className="mr-1.5 size-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <ClipboardCheck className="mr-1.5 size-3.5" aria-hidden="true" />
          )}
          {checkMutation.isPending
            ? uiI18n.t("bookOverview.planningChecking", { ns: "directorNext" })
            : uiI18n.t("bookOverview.planningCheckCta", { ns: "directorNext" })}
        </Button>
      </div>

      {report && !dismissed ? (
        <div className="space-y-3 rounded-xl bg-muted/25 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-foreground">
                {uiI18n.t("bookOverview.planningCheckResultTitle", { ns: "directorNext" })}
              </span>
              <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${severityBadgeClass(report.overallRisk)}`}>
                {uiI18n.t(`bookOverview.planningCheckRisk_${report.overallRisk}`, { ns: "directorNext" })}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {onHandoffToBookEdit && report.issues.length > 0 ? (
                <Button
                  type="button"
                  size="sm"
                  disabled={stale || verify.isPending || checkMutation.isPending}
                  onClick={() => verify.mutate(report, {
                    onSuccess: (current) => {
                      if (!current) setOutdated(true);
                      else onHandoffToBookEdit(buildPlanningAdjustmentPrompt(report, locale));
                    },
                  })}
                >
                  <Sparkles className="mr-1.5 size-3.5" aria-hidden="true" />
                  {uiI18n.t("bookOverview.planningCheckAdjustCta", { ns: "directorNext" })}
                </Button>
              ) : null}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setDismissed(true)}
              >
                {uiI18n.t("bookOverview.planningCheckKeepCta", { ns: "directorNext" })}
              </Button>
            </div>
          </div>

          {stale && <p role="status" className="text-sm text-warning">
            {uiI18n.t("bookOverview.planningCheckStale", { ns: "directorNext" })}
          </p>}
          {report.summary ? (
            <p className="text-xs leading-6 text-foreground/90">{report.summary}</p>
          ) : null}

          {report.issues.length === 0 ? (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <CheckCircle2 className="size-4 text-primary" aria-hidden="true" />
              <span>{uiI18n.t("bookOverview.planningCheckNoIssues", { ns: "directorNext" })}</span>
            </div>
          ) : (
            <ul className="divide-y divide-border/50">
              {report.issues.map((issue, index) => (
                <li key={`${issue.targetRef}-${index}`} className="space-y-1 py-2.5 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${severityBadgeClass(issue.severity)}`}>
                      {uiI18n.t(`bookOverview.planningCheckSeverity_${issue.severity}`, { ns: "directorNext" })}
                    </span>
                    <span className="text-xs font-medium text-foreground">{issue.title}</span>
                  </div>
                  <p className="text-xs leading-6 text-muted-foreground">{issue.detail}</p>
                </li>
              ))}
            </ul>
          )}

          {report.recommendedActions.length > 0 ? (
            <div className="space-y-1 border-t border-border/40 pt-2.5">
              <p className="text-[11px] font-medium text-muted-foreground">
                {uiI18n.t("bookOverview.planningCheckSuggestionsTitle", { ns: "directorNext" })}
              </p>
              <ul className="list-disc space-y-1 pl-4 text-xs leading-6 text-foreground/90">
                {report.recommendedActions.map((action, index) => (
                  <li key={index}>{action}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
