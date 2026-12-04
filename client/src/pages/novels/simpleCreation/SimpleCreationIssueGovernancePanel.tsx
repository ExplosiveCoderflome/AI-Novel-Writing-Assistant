import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ShieldAlert, SlidersHorizontal } from "lucide-react";
import { Link } from "react-router-dom";
import type { DirectorIssueAction } from "@ai-novel/shared/types/directorIssue";
import { getDirectorTaskSnapshot, getNovelDirectorIssuePolicy } from "@/api/novelDirector";
import { queryKeys } from "@/api/queryKeys";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import NovelDirectorIssuePolicyCard from "../components/NovelDirectorIssuePolicyCard";

const ACTION_LABELS: Record<DirectorIssueAction, string> = {
  get auto_retry(){return uiI18n.t("presentation.automaticRetry", {ns: "simpleCreation"});},
  get continue_with_warning(){return uiI18n.t("presentation.continueWithAWarning", {ns: "simpleCreation"});},
  get pause_for_manual(){return uiI18n.t("presentation.pauseForAttention", {ns: "simpleCreation"});},
  get fail_task(){return uiI18n.t("presentation.endTask", {ns: "simpleCreation"});},
};

export default function SimpleCreationIssueGovernancePanel(props: {
  novelId: string;
  directorTaskId?: string | null;
}) {
  useUiTranslation("simpleCreation");
  const [managementOpen, setManagementOpen] = useState(false);
  const policyQuery = useQuery({
    queryKey: queryKeys.tasks.directorIssuePolicy(props.novelId),
    queryFn: () => getNovelDirectorIssuePolicy(props.novelId),
    enabled: Boolean(props.novelId),
  });
  const taskQuery = useQuery({
    queryKey: queryKeys.tasks.directorTaskSnapshot(props.directorTaskId ?? "none"),
    queryFn: () => getDirectorTaskSnapshot(props.directorTaskId as string),
    enabled: Boolean(props.directorTaskId),
    refetchInterval: 10_000,
  });
  const policy = policyQuery.data?.data;
  const issues = taskQuery.data?.data?.snapshot?.projection?.recentIssues?.slice(0, 6) ?? [];
  const overrideCount = Object.keys(policy?.override?.issueActions ?? {}).length
    + (policy?.override?.maxAutomaticRetries !== undefined ? 1 : 0);

  return (
    <details open className="overflow-hidden rounded-2xl border border-border bg-background">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-4">
        <div className="flex min-w-0 items-start gap-3">
          <span className="mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
            <ShieldAlert className="h-4 w-4" />
          </span>
          <div>
            <div className="font-medium text-foreground">{uiI18n.t("aiIssueHandling", {ns: "simpleCreation"})}</div>
            <div className="mt-1 text-xs leading-5 text-muted-foreground">{uiI18n.t("reviewThisNovelSIssueHandlingAndTheIssues", {ns: "simpleCreation"})}</div>
          </div>
        </div>
        <Badge variant="outline"><UiText namespace="simpleCreation" messageKey="records" values={{length: (issues.length)}} /></Badge>
      </summary>

      <div className="space-y-4 border-t border-border/60 px-5 py-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
            <span className="self-center">{policy?.source === "novel" ? uiI18n.t("novelOverrides", {ns: "simpleCreation", overrideCount: uiTextValue((overrideCount), "template")}) : uiI18n.t("inheritGlobalRules", {ns: "simpleCreation"})}</span>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => setManagementOpen(true)}>
              <SlidersHorizontal className="h-4 w-4" /> {(" " + uiI18n.t("issuePolicy", {ns: "simpleCreation"}))}</Button>
            <Button asChild size="sm" variant="outline"><Link to="/settings">{uiI18n.t("globalRules", {ns: "simpleCreation"})}</Link></Button>
          </div>
        </div>

        {issues.length > 0 ? (
          <div className="space-y-2">
            {issues.map(({ occurrence, decision }) => (
              <div key={occurrence.fingerprint} className="rounded-xl border border-border/70 bg-muted/20 px-3 py-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-foreground">{occurrence.summary}</span>
                  <Badge variant="outline"><UiText namespace="simpleCreation" messageKey="riskScore" values={{value1: (occurrence.riskScore ?? uiI18n.t("pendingEvaluation", {ns: "simpleCreation"}))}} /></Badge>
                </div>
                <div className="mt-1 text-xs leading-5 text-muted-foreground">
                  {occurrence.chapterOrder ? (uiI18n.t("chapterOrderPrefix", {ns: "simpleCreation", chapterOrder: uiTextValue((occurrence.chapterOrder), "template")}) + " ") : ""}{occurrence.issueCode}
                  {decision ? ` · ${ACTION_LABELS[decision.action]}` : ""}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="rounded-xl bg-muted/30 p-3 text-sm leading-6 text-muted-foreground">{uiI18n.t("noIssuesNeedYourAttentionAiContinuesHandlingOrdinary", {ns: "simpleCreation"})}</div>
        )}
      </div>

      <Dialog open={managementOpen} onOpenChange={setManagementOpen}>
        <DialogContent className="max-h-[85vh] max-w-3xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{uiI18n.t("issuePolicyForThisNovel", {ns: "simpleCreation"})}</DialogTitle>
            <DialogDescription>{uiI18n.t("saveOnlyPreferencesThatDifferFromGlobalRulesSafety", {ns: "simpleCreation"})}</DialogDescription>
          </DialogHeader>
          <NovelDirectorIssuePolicyCard novelId={props.novelId} />
        </DialogContent>
      </Dialog>
    </details>
  );
}
