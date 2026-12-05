import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  DIRECTOR_ISSUE_ACTIONS,
  DIRECTOR_ISSUE_CATALOG,
  DIRECTOR_ISSUE_POLICY_PRESETS,
  resolveChapterReviewRetryPolicy,
  type DirectorIssueAction,
  type DirectorIssueCode,
  type DirectorIssuePolicyOverride,
} from "@ai-novel/shared/types/directorIssue";
import { getNovelDirectorIssuePolicy, saveNovelDirectorIssuePolicy } from "@/api/novelDirector";
import { queryKeys } from "@/api/queryKeys";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ChapterReviewRetryFields } from "@/components/settings/ChapterReviewRetryFields";
import { createUiFeedback, feedbackFromResponse, presentUiFeedback, type UiFeedback } from "@/i18n";
import { presentDirectorIssueEntry, presentDirectorIssuePreset } from "@/lib/directorPresentation";

const ACTION_LABELS: Record<DirectorIssueAction, string> = {
  get auto_retry(){return uiI18n.t("presentation.retryAutomatically", {ns: "novelDirectorIssuePolicyCard"});},
  get continue_with_warning(){return uiI18n.t("presentation.continueWithAWarning", {ns: "novelDirectorIssuePolicyCard"});},
  get pause_for_manual(){return uiI18n.t("presentation.pauseForReview", {ns: "novelDirectorIssuePolicyCard"});},
  get fail_task(){return uiI18n.t("presentation.endTask", {ns: "novelDirectorIssuePolicyCard"});},
};

const CONFIGURABLE_ISSUES = DIRECTOR_ISSUE_CATALOG;

export default function NovelDirectorIssuePolicyCard({ novelId }: { novelId: string }) {
  useUiTranslation("novelDirectorIssuePolicyCard");
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: queryKeys.tasks.directorIssuePolicy(novelId),
    queryFn: () => getNovelDirectorIssuePolicy(novelId),
  });
  const response = query.data?.data;
  const [draft, setDraft] = useState<DirectorIssuePolicyOverride | null>(null);
  const [message, setMessage] = useState<UiFeedback>("");
  const messageText = presentUiFeedback(message);

  useEffect(() => {
    if (response) setDraft(response.override ?? {});
  }, [response]);

  const mutation = useMutation({
    mutationFn: (override: DirectorIssuePolicyOverride | null) => saveNovelDirectorIssuePolicy(novelId, override),
    onSuccess: async (result) => {
      setMessage(feedbackFromResponse(result, createUiFeedback("novelDirectorIssuePolicyCard:presentation.saved", "本书处理规则已保存。")));
      await queryClient.invalidateQueries({ queryKey: queryKeys.tasks.directorIssuePolicy(novelId) });
    },
    onError: (error) => setMessage(error instanceof Error ? error : createUiFeedback("novelDirectorIssuePolicyCard:presentation.saveFailed", "保存本书处理规则失败。")),
  });

  if (!response || draft === null) return null;
  const overrideActions = draft.issueActions ?? {};
  const savedActions = response.override?.issueActions ?? {};
  const hasCompleteActionMap = CONFIGURABLE_ISSUES.every(
    (entry) => overrideActions[entry.code] !== undefined,
  );
  const hasChanges = JSON.stringify(overrideActions) !== JSON.stringify(savedActions)
    || draft.maxAutomaticRetries !== response.override?.maxAutomaticRetries;
  const retryChanged = JSON.stringify(draft.chapterReviewRetryPolicy) !== JSON.stringify(response.override?.chapterReviewRetryPolicy);

  const setAction = (code: DirectorIssueCode, value: string) => {
    const nextActions = { ...overrideActions };
    if (!value) delete nextActions[code];
    else nextActions[code] = value as DirectorIssueAction;
    setDraft({ ...draft, issueActions: nextActions });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>{uiI18n.t("issueHandlingForThisNovel", {ns: "novelDirectorIssuePolicyCard"})}</CardTitle>
        <CardDescription>{uiI18n.t("chooseAPolicyForThisNovelOrAdjustIndividual", {ns: "novelDirectorIssuePolicyCard"})}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid gap-3 md:grid-cols-2">
          {DIRECTOR_ISSUE_POLICY_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              className="rounded-xl border border-border p-4 text-left transition-colors hover:bg-muted/40"
              onClick={() => setDraft({
                maxAutomaticRetries: preset.policy.maxAutomaticRetries,
                chapterReviewRetryPolicy: { ...preset.policy.chapterReviewRetryPolicy },
                issueActions: { ...preset.policy.issueActions },
              })}
            >
              <div className="text-sm font-semibold">{presentDirectorIssuePreset(preset, "name")}</div>
              <div className="mt-1 text-xs leading-5 text-muted-foreground">{presentDirectorIssuePreset(preset, "description")}</div>
            </button>
          ))}
        </div>
        <label className="flex items-center justify-between gap-3 rounded-xl border border-border/70 px-3 py-2 text-sm">
          <span className="font-medium">{uiI18n.t("automaticChapterRetries", {ns: "novelDirectorIssuePolicyCard"})}</span>
          <select className="h-9 rounded-md border bg-background px-3 text-sm" value={draft.maxAutomaticRetries ?? response.effectivePolicy.maxAutomaticRetries} onChange={(event) => setDraft({ ...draft, maxAutomaticRetries: Number(event.target.value) })}>
            <option value={0}>{uiI18n.t("noAutomaticRetries", {ns: "novelDirectorIssuePolicyCard"})}</option>
            <option value={1}>{uiI18n.t("atMostOnce", {ns: "novelDirectorIssuePolicyCard"})}</option>
          </select>
        </label>
        <ChapterReviewRetryFields value={draft.chapterReviewRetryPolicy ?? resolveChapterReviewRetryPolicy(response.effectivePolicy)}
          onChange={chapterReviewRetryPolicy => setDraft({ ...draft, chapterReviewRetryPolicy })} />
        {CONFIGURABLE_ISSUES.map((entry) => (
          <div key={entry.code} className="grid gap-2 rounded-md border p-3 md:grid-cols-[minmax(0,1fr)_220px]">
            <div>
              <div className="text-sm font-medium">{presentDirectorIssueEntry(entry, "label")}</div>
              <div className="mt-1 text-xs text-muted-foreground"><UiText namespace="novelDirectorIssuePolicyCard" messageKey="globalPolicyValue1" values={{value1: (ACTION_LABELS[response.effectivePolicy.issueActions[entry.code] ?? entry.defaultAction])}} /></div>
              {entry.lockedReason ? <div className="mt-1 text-xs text-amber-700"><UiText namespace="novelDirectorIssuePolicyCard" messageKey="safetyNotice" values={{lockedReason: (presentDirectorIssueEntry(entry, "lockedReason")), value2: (entry.enforcedAction ? (" " + uiI18n.t("ifTriggeredTheCurrentActionRemains", {ns: "novelDirectorIssuePolicyCard", value1: uiTextValue((ACTION_LABELS[entry.enforcedAction]), "template")})) : "")}} /></div> : null}
            </div>
            <select className="h-9 rounded-md border bg-background px-3 text-sm" value={overrideActions[entry.code] ?? ""} onChange={(event) => setAction(entry.code, event.target.value)}>
              {!hasCompleteActionMap ? <option value="">{uiI18n.t("useGlobalPolicy", {ns: "novelDirectorIssuePolicyCard"})}</option> : null}
              {DIRECTOR_ISSUE_ACTIONS.map((value) => <option key={value} value={value}>{ACTION_LABELS[value]}</option>)}
            </select>
          </div>
        ))}
        {hasChanges || retryChanged ? (
          <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm leading-6 text-amber-950" role="status">{uiI18n.t("youHaveUnsavedChangesToThisNovelSIssue", {ns: "novelDirectorIssuePolicyCard"})}</div>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          <Button disabled={mutation.isPending} onClick={() => mutation.mutate(draft)}>{mutation.isPending ? uiI18n.t("savingEllipsis", {ns: "novelDirectorIssuePolicyCard"}) : uiI18n.t("saveNovelPreferences", {ns: "novelDirectorIssuePolicyCard"})}</Button>
          <Button variant="outline" disabled={mutation.isPending} onClick={() => mutation.mutate(null)}>{uiI18n.t("restoreGlobalPolicy", {ns: "novelDirectorIssuePolicyCard"})}</Button>
          {messageText ? <span className="text-xs text-muted-foreground">{messageText}</span> : null}
        </div>
      </CardContent>
    </Card>
  );
}
