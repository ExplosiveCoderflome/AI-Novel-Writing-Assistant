import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useEffect } from "react";
import { useMutation } from "@tanstack/react-query";
import type { DirectorManualEditImpact, DirectorManualEditImpactLevel } from "@ai-novel/shared/types/directorRuntime";
import type { UnifiedTaskDetail } from "@ai-novel/shared/types/task";
import { getDirectorManualEditImpact } from "@/api/novelDirector";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";

interface TaskCenterManualEditImpactCardProps {
  task: UnifiedTaskDetail;
}

function formatImpactLevel(level: DirectorManualEditImpactLevel): string {
  if (level === "none") {
    return uiI18n.t("presentation.noImpactFound", {ns: "tasks"});
  }
  if (level === "low") {
    return uiI18n.t("presentation.lowImpact", {ns: "tasks"});
  }
  if (level === "medium") {
    return uiI18n.t("presentation.moderateImpact", {ns: "tasks"});
  }
  return uiI18n.t("presentation.highImpact", {ns: "tasks"});
}

function impactVariant(level: DirectorManualEditImpactLevel): "default" | "outline" | "secondary" | "destructive" {
  if (level === "high") {
    return "destructive";
  }
  if (level === "medium") {
    return "secondary";
  }
  if (level === "low") {
    return "default";
  }
  return "outline";
}

function renderImpactResult(impact: DirectorManualEditImpact) {
  return (
    <div className="mt-3 space-y-3">
      <div className="flex flex-wrap gap-2">
        <Badge variant={impactVariant(impact.impactLevel)}>{formatImpactLevel(impact.impactLevel)}</Badge>
        <Badge variant={impact.safeToContinue ? "default" : "secondary"}>
          {impact.safeToContinue ? uiI18n.t("safeToContinue", {ns: "tasks"}) : uiI18n.t("reviewTheImpactFirst", {ns: "tasks"})}
        </Badge>
        {impact.requiresApproval ? <Badge variant="outline">{uiI18n.t("needsConfirmation", {ns: "tasks"})}</Badge> : null}
      </div>
      <div className="text-sm leading-6 text-muted-foreground">{impact.summary}</div>
      {impact.changedChapters.length > 0 ? (
        <div className="space-y-2">
          <div className="text-xs font-medium text-muted-foreground">{uiI18n.t("affectedChapters", {ns: "tasks"})}</div>
          {impact.changedChapters.slice(0, 4).map((chapter) => (
            <div key={chapter.chapterId} className="rounded-md border bg-background px-3 py-2 text-xs"><UiText namespace="tasks" messageKey="chapter" values={{order: (chapter.order), title: (chapter.title)}} /></div>
          ))}
        </div>
      ) : null}
      {impact.minimalRepairPath.length > 0 ? (
        <div className="space-y-2">
          <div className="text-xs font-medium text-muted-foreground">{uiI18n.t("recommendedSteps", {ns: "tasks"})}</div>
          {impact.minimalRepairPath.map((step, index) => (
            <div key={`${step.action}:${index}`} className="rounded-md border bg-muted/20 px-3 py-2 text-xs leading-5">
              <div className="font-medium text-foreground">{step.label}</div>
              <div className="mt-1 text-muted-foreground">{step.reason}</div>
            </div>
          ))}
        </div>
      ) : null}
      {impact.riskNotes.length > 0 ? (
        <div className="text-xs leading-5 text-muted-foreground"><UiText namespace="tasks" messageKey="risks" values={{value1: (impact.riskNotes.join(uiI18n.t("presentation.listSeparator", {ns: "tasks"})))}} /></div>
      ) : null}
    </div>
  );
}

export default function TaskCenterManualEditImpactCard({
  task,
}: TaskCenterManualEditImpactCardProps) {
  useUiTranslation("tasks");
  const canAnalyze = task.kind === "novel_workflow"
    && task.meta.lane === "auto_director"
    && task.sourceResource?.type === "novel";
  const mutation = useMutation({
    mutationFn: () => getDirectorManualEditImpact(task.ownerId, {
      workflowTaskId: task.id,
      ai: true,
    }),
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : uiI18n.t("presentation.couldNotCheckChapterEditImpact", {ns: "tasks"}));
    },
  });

  useEffect(() => {
    mutation.reset();
  }, [mutation.reset, task.id]);

  if (!canAnalyze) {
    return null;
  }

  const impact = mutation.data?.data?.impact ?? null;
  return (
    <div className="rounded-md border bg-muted/20 p-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="font-medium">{uiI18n.t("chapterEditImpact", {ns: "tasks"})}</div>
          <div className="mt-1 text-sm leading-6 text-muted-foreground">{uiI18n.t("compareTheManuscriptWithDirectorRunRecordsToFind", {ns: "tasks"})}</div>
        </div>
        <Button
          size="sm"
          variant="outline"
          onClick={() => mutation.mutate()}
          disabled={mutation.isPending}
        >
          {mutation.isPending ? uiI18n.t("checking", {ns: "tasks"}) : uiI18n.t("checkImpact", {ns: "tasks"})}
        </Button>
      </div>
      {impact ? renderImpactResult(impact) : null}
    </div>
  );
}
