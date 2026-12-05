import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Bug, CheckCircle2, Loader2, RefreshCw } from "lucide-react";
import type { DirectorTaskFactInspectionStep } from "@ai-novel/shared/types/directorRuntime";
import { getDirectorNovelFactInspection } from "@/api/novelDirector";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

function formatPercent(ratio: number): string {
  return `${Math.max(0, Math.min(100, Math.round(ratio * 100)))}%`;
}

function formatStageLabel(stage: string): string {
  if (stage === "candidate_selection") return uiI18n.t("presentation.storyDirection", {ns: "novelDirectorFactDebugDialog"});
  if (stage === "candidate_confirm") return uiI18n.t("presentation.createProject", {ns: "novelDirectorFactDebugDialog"});
  if (stage === "story_macro") return uiI18n.t("presentation.storyPlan", {ns: "novelDirectorFactDebugDialog"});
  if (stage === "book_contract") return uiI18n.t("presentation.bookContract", {ns: "novelDirectorFactDebugDialog"});
  if (stage === "character_setup") return uiI18n.t("presentation.characterPreparation", {ns: "novelDirectorFactDebugDialog"});
  if (stage === "volume_strategy") return uiI18n.t("presentation.volumePlanning", {ns: "novelDirectorFactDebugDialog"});
  if (stage === "structured_outline") return uiI18n.t("presentation.pacingAndChapterPlanning", {ns: "novelDirectorFactDebugDialog"});
  if (stage === "chapter_execution") return uiI18n.t("presentation.chapterWriting", {ns: "novelDirectorFactDebugDialog"});
  if (stage === "quality_repair") return uiI18n.t("presentation.qualityReviewAndRepair", {ns: "novelDirectorFactDebugDialog"});
  if (stage === "takeover") return uiI18n.t("presentation.takeOverAnExistingProject", {ns: "novelDirectorFactDebugDialog"});
  return stage;
}

function formatNextAction(action?: string | null): string {
  if (!action) return uiI18n.t("presentation.noAdditionalActionSuggested", {ns: "novelDirectorFactDebugDialog"});
  if (action === "run_chapter_detail_generation") return uiI18n.t("presentation.continueDetailingTheRemainingChapterPlans", {ns: "novelDirectorFactDebugDialog"});
  if (action === "run_chapter_list_generation") return uiI18n.t("presentation.completeTheVolumeChapterList", {ns: "novelDirectorFactDebugDialog"});
  if (action === "sync_execution_contracts") return uiI18n.t("presentation.synchronizeChapterExecutionContracts", {ns: "novelDirectorFactDebugDialog"});
  const text = action
    .replace(/_/g, " ")
    .replace(/\./g, " ")
    .trim();
  return text || action;
}

function formatResumeFrom(resumeFrom?: string | null): string {
  if (!resumeFrom) return uiI18n.t("presentation.reassessTheCurrentProjectState", {ns: "novelDirectorFactDebugDialog"});
  if (resumeFrom === "chapter_detail_bundle") return uiI18n.t("presentation.resumeTheRemainingChapterDetails", {ns: "novelDirectorFactDebugDialog"});
  if (resumeFrom === "chapter_list") return uiI18n.t("presentation.resumeTheVolumeChapterList", {ns: "novelDirectorFactDebugDialog"});
  if (resumeFrom === "beat_sheet") return uiI18n.t("presentation.resumeTheVolumeBeatSheet", {ns: "novelDirectorFactDebugDialog"});
  if (resumeFrom.startsWith("chapter:")) {
    const rawOrder = resumeFrom.slice("chapter:".length).trim();
    const order = Number(rawOrder);
    if (Number.isFinite(order) && order > 0) {
      return uiI18n.t("presentation.chapter", {ns: "novelDirectorFactDebugDialog", chapter: order});
    }
  }
  return resumeFrom.replace(/_/g, " ").trim() || resumeFrom;
}

function summarizeStep(step: DirectorTaskFactInspectionStep): {
  tone: "done" | "current" | "blocked" | "working" | "error";
  title: string;
  detail: string;
} {
  if (step.inspectError) {
    return {
      tone: "error",
      title: uiI18n.t("presentation.inspectionIncomplete", {ns: "novelDirectorFactDebugDialog"}),
      detail: step.inspectError,
    };
  }
  if (step.completed) {
    return {
      tone: "done",
      title: uiI18n.t("presentation.confirmedComplete", {ns: "novelDirectorFactDebugDialog"}),
      detail: uiI18n.t("presentation.savedResultsForThisStepAreAvailableToReuse", {ns: "novelDirectorFactDebugDialog"}),
    };
  }
  if (!step.ready) {
    return {
      tone: "blocked",
      title: uiI18n.t("presentation.notReadyToRun", {ns: "novelDirectorFactDebugDialog"}),
      detail: step.blockers[0]?.reason || uiI18n.t("presentation.completeTheMissingPrerequisitesBeforeStartingThisStep", {ns: "novelDirectorFactDebugDialog"}),
    };
  }
  if (step.isCurrentFactStep) {
    return {
      tone: "current",
      title: uiI18n.t("presentation.nextPriority", {ns: "novelDirectorFactDebugDialog"}),
      detail: step.progress?.label || uiI18n.t("presentation.theSavedProjectStateIdentifiesThisAsTheNext", {ns: "novelDirectorFactDebugDialog"}),
    };
  }
  return {
    tone: "working",
    title: uiI18n.t("presentation.notComplete", {ns: "novelDirectorFactDebugDialog"}),
    detail: step.progress?.label || uiI18n.t("presentation.thisStepIsReadyToRunButItsResults", {ns: "novelDirectorFactDebugDialog"}),
  };
}

function toneBadgeVariant(tone: ReturnType<typeof summarizeStep>["tone"]): "default" | "secondary" | "outline" | "destructive" {
  if (tone === "done") return "secondary";
  if (tone === "current") return "default";
  if (tone === "blocked" || tone === "error") return "destructive";
  return "outline";
}

function StepFactCard({ step }: { step: DirectorTaskFactInspectionStep }) {
  useUiTranslation("novelDirectorFactDebugDialog");
  const summary = summarizeStep(step);

  return (
    <Card className="rounded-lg">
      <CardHeader className="space-y-3 p-4 pb-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="text-sm font-semibold text-foreground">{step.label}</div>
            <div className="text-xs text-muted-foreground">{formatStageLabel(step.stage)}</div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {step.isCurrentFactStep ? <Badge>{uiI18n.t("prioritizedNext", {ns: "novelDirectorFactDebugDialog"})}</Badge> : null}
            {step.isActiveRuntimeStep ? <Badge variant="outline">{uiI18n.t("runningInTheBackground", {ns: "novelDirectorFactDebugDialog"})}</Badge> : null}
            <Badge variant={toneBadgeVariant(summary.tone)}>{summary.title}</Badge>
          </div>
        </div>
        <div className="text-sm leading-6 text-muted-foreground">{summary.detail}</div>
      </CardHeader>
      <CardContent className="space-y-4 p-4 pt-0">
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{uiI18n.t("stepCompleteness", {ns: "novelDirectorFactDebugDialog"})}</span>
            <span>{formatPercent(step.completenessRatio)}</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-primary transition-all"
              style={{ width: formatPercent(step.completenessRatio) }}
            />
          </div>
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          <div className="rounded-lg border border-border/70 bg-muted/10 p-3">
            <div className="text-xs text-muted-foreground">{uiI18n.t("readinessToContinue", {ns: "novelDirectorFactDebugDialog"})}</div>
            <div className="mt-1 text-sm font-medium text-foreground">
              {step.ready ? uiI18n.t("readyToStartOrContinue", {ns: "novelDirectorFactDebugDialog"}) : uiI18n.t("prerequisitesAreMissing", {ns: "novelDirectorFactDebugDialog"})}
            </div>
          </div>
          <div className="rounded-lg border border-border/70 bg-muted/10 p-3">
            <div className="text-xs text-muted-foreground">{uiI18n.t("suggestedNextAction", {ns: "novelDirectorFactDebugDialog"})}</div>
            <div className="mt-1 text-sm font-medium text-foreground">{formatNextAction(step.nextAction)}</div>
          </div>
          <div className="rounded-lg border border-border/70 bg-muted/10 p-3">
            <div className="text-xs text-muted-foreground">{uiI18n.t("suggestedResumePoint", {ns: "novelDirectorFactDebugDialog"})}</div>
            <div className="mt-1 text-sm font-medium text-foreground">{formatResumeFrom(step.resumeFrom)}</div>
          </div>
          <div className="rounded-lg border border-border/70 bg-muted/10 p-3">
            <div className="text-xs text-muted-foreground">{uiI18n.t("latestStepProgress", {ns: "novelDirectorFactDebugDialog"})}</div>
            <div className="mt-1 text-sm font-medium text-foreground">{step.progress?.label || uiI18n.t("noFurtherDescription", {ns: "novelDirectorFactDebugDialog"})}</div>
          </div>
        </div>

        {step.blockers.length > 0 ? (
          <div className="space-y-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3">
            <div className="text-sm font-medium text-destructive">{uiI18n.t("whatIsBlockingThisStep", {ns: "novelDirectorFactDebugDialog"})}</div>
            <ul className="space-y-2 text-sm leading-6 text-destructive/90">
              {step.blockers.map((blocker) => (
                <li key={`${step.stepId}:${blocker.code}`}>{blocker.reason}</li>
              ))}
            </ul>
          </div>
        ) : null}

        {step.evidence ? (
          <div className="space-y-2">
            <div className="text-sm font-medium text-foreground">{uiI18n.t("evidence", {ns: "novelDirectorFactDebugDialog"})}</div>
            <pre className="overflow-x-auto rounded-lg border border-border/70 bg-muted/20 p-3 text-xs leading-5 text-muted-foreground">
              {JSON.stringify(step.evidence, null, 2)}
            </pre>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

export default function DirectorFactDebugDialog(input: {
  novelId: string;
  taskId?: string | null;
  disabled?: boolean;
}) {
  useUiTranslation("novelDirectorFactDebugDialog");
  const { novelId, disabled = false } = input;
  const [open, setOpen] = useState(false);
  const query = useQuery({
    queryKey: ["director-novel-fact-inspection", novelId],
    queryFn: () => getDirectorNovelFactInspection(novelId),
    enabled: open && Boolean(novelId),
    staleTime: 0,
  });

  const inspection = query.data?.data?.inspection ?? null;
  const summary = useMemo(() => {
    const steps = inspection?.steps ?? [];
    return {
      completedCount: steps.filter((step) => step.completed).length,
      blockedCount: steps.filter((step) => !step.completed && !step.ready).length,
      currentStep: steps.find((step) => step.isCurrentFactStep) ?? null,
    };
  }, [inspection]);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" disabled={disabled || !novelId}>
          <Bug className="h-4 w-4" />
          {uiI18n.t("progressInspection", {ns: "novelDirectorFactDebugDialog"})}</Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] w-[calc(100vw-2rem)] max-w-5xl overflow-hidden p-0">
        <DialogHeader className="border-b border-border/70 px-6 py-5">
          <DialogTitle>{uiI18n.t("directorStepCompleteness", {ns: "novelDirectorFactDebugDialog"})}</DialogTitle>
          <DialogDescription>{uiI18n.t("inspectSavedResultsForEachStepMissingPrerequisitesAnd", {ns: "novelDirectorFactDebugDialog"})}</DialogDescription>
        </DialogHeader>

        <div className="flex max-h-[calc(90vh-88px)] flex-col overflow-hidden">
          <div className="flex items-center justify-between gap-3 border-b border-border/70 px-6 py-4">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="secondary"><UiText namespace="novelDirectorFactDebugDialog" messageKey="confirmedCompleteCompletedcountNumberValue2Number" values={{completedCount: (summary.completedCount), value2: (inspection?.steps.length ?? 0)}} /></Badge>
              <Badge variant={summary.blockedCount > 0 ? "destructive" : "outline"}><UiText namespace="novelDirectorFactDebugDialog" messageKey="missingPrerequisitesBlockedcountNumber" values={{blockedCount: (summary.blockedCount)}} /></Badge>
              {summary.currentStep ? (
                <Badge><UiText namespace="novelDirectorFactDebugDialog" messageKey="nextPriorityLabel" values={{label: (summary.currentStep.label)}} /></Badge>
              ) : null}
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void query.refetch()}
              disabled={query.isFetching || !novelId}
            >
              {query.isFetching ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
              {uiI18n.t("recheck", {ns: "novelDirectorFactDebugDialog"})}</Button>
          </div>

          <div className="flex-1 overflow-y-auto px-6 py-5">
            {query.isLoading || query.isFetching ? (
              <div className="flex min-h-[240px] items-center justify-center text-sm text-muted-foreground">
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                {uiI18n.t("loadingTheDirectorWorkflowInspection", {ns: "novelDirectorFactDebugDialog"})}</div>
            ) : query.isError ? (
              <div className="flex min-h-[240px] items-center justify-center">
                <div className="max-w-md rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-4 text-sm text-destructive"><UiText namespace="novelDirectorFactDebugDialog" messageKey="couldNotCompleteTheInspectionValue1" values={{value1: (query.error instanceof Error ? query.error.message : uiI18n.t("pleaseTryAgainLater", {ns: "novelDirectorFactDebugDialog"}))}} /></div>
              </div>
            ) : !inspection ? (
              <div className="flex min-h-[240px] items-center justify-center">
                <div className="max-w-md rounded-lg border border-border/70 bg-muted/10 px-4 py-4 text-sm text-muted-foreground">{uiI18n.t("startOrTakeOverADirectorWorkflowToInspect", {ns: "novelDirectorFactDebugDialog"})}</div>
              </div>
            ) : (
              <div className="space-y-4">
                {inspection.currentFactEvidence ? (
                  <Card className="rounded-lg border-primary/20 bg-primary/5">
                    <CardHeader className="p-4 pb-2">
                      <CardTitle className="flex items-center gap-2 text-base">
                        <CheckCircle2 className="h-4 w-4" />
                        {uiI18n.t("nextStepToPrepare", {ns: "novelDirectorFactDebugDialog"})}</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-3 p-4 pt-0">
                      <div className="text-sm text-foreground">{inspection.currentFactStepLabel || uiI18n.t("determiningTheNextStep", {ns: "novelDirectorFactDebugDialog"})}</div>
                      <pre className="overflow-x-auto rounded-lg border border-border/70 bg-background/70 p-3 text-xs leading-5 text-muted-foreground">
                        {JSON.stringify(inspection.currentFactEvidence, null, 2)}
                      </pre>
                    </CardContent>
                  </Card>
                ) : null}

                <div className="grid gap-4">
                  {inspection.steps.map((step) => (
                    <StepFactCard key={step.stepId} step={step} />
                  ))}
                </div>

                {inspection.steps.some((step) => step.inspectError) ? (
                  <div className="flex items-start gap-2 rounded-lg border border-amber-300/60 bg-amber-50/60 px-4 py-3 text-sm text-amber-900">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    {uiI18n.t("someStepInspectionsAreIncompleteTheTaskStateOr", {ns: "novelDirectorFactDebugDialog"})}</div>
                ) : null}
              </div>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
