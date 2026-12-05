import { presentDirectorIssueEntry, presentDirectorIssuePreset, presentDirectorIssueAction, presentDirectorIssueCategory } from "@/lib/directorPresentation";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useEffect, useMemo, useState } from "react";
import {
  DIRECTOR_ISSUE_ACTIONS,
  DIRECTOR_ISSUE_CATALOG,
  DIRECTOR_ISSUE_POLICY_PRESETS,
  findDirectorIssuePolicyPreset,
  resolveChapterReviewRetryPolicy,
  type DirectorIssueAction,
  type DirectorIssueCategory,
  type DirectorIssuePolicy,
} from "@ai-novel/shared/types/directorIssue";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ChapterReviewRetryFields } from "@/components/settings/ChapterReviewRetryFields";

const ACTION_LABELS: Record<DirectorIssueAction, string> = {
  get auto_retry(){return presentDirectorIssueAction("auto_retry", "global", "自动重试");},
  get continue_with_warning(){return presentDirectorIssueAction("continue_with_warning", "global", "记录提醒并继续");},
  get pause_for_manual(){return presentDirectorIssueAction("pause_for_manual", "global", "暂停等待处理");},
  get fail_task(){return presentDirectorIssueAction("fail_task", "global", "结束当前任务");},
};

const CATEGORY_LABELS: Record<DirectorIssueCategory, string> = {
  get planning(){return presentDirectorIssueCategory("planning", "规划");},
  get generation(){return presentDirectorIssueCategory("generation", "生成");},
  get quality(){return presentDirectorIssueCategory("quality", "质量");},
  get runtime(){return presentDirectorIssueCategory("runtime", "运行");},
};

export function AutoDirectorIssuePolicyCard(props: {
  policy?: DirectorIssuePolicy | null;
  isLoading: boolean;
  isSaving: boolean;
  onSave: (policy: DirectorIssuePolicy) => void;
  saveButtonLabel?: string;
}) {
  useUiTranslation("settingsPages");
  const { policy, isLoading, isSaving, onSave, saveButtonLabel = uiI18n.t("presentation.issuePolicy.saveRules", {ns: "directorMetadata"}) } = props;
  const [draft, setDraft] = useState<DirectorIssuePolicy | null>(null);
  const [category, setCategory] = useState<DirectorIssueCategory | "all">("all");
  const [action, setAction] = useState<DirectorIssueAction | "all">("all");

  useEffect(() => {
    if (policy) setDraft(policy);
  }, [policy]);

  const current = draft ?? policy;
  const hasChanges = Boolean(policy && current && (
    current.maxAutomaticRetries !== policy.maxAutomaticRetries
    || JSON.stringify(current.chapterReviewRetryPolicy) !== JSON.stringify(policy.chapterReviewRetryPolicy)
    || JSON.stringify(current.issueActions) !== JSON.stringify(policy.issueActions)
  ));
  const entries = useMemo(() => DIRECTOR_ISSUE_CATALOG.filter((entry) => {
    const selectedAction = current?.issueActions[entry.code] ?? entry.defaultAction;
    return (category === "all" || entry.category === category)
      && (action === "all" || selectedAction === action);
  }), [action, category, current]);

  if (!current) {
    return (
      <Card><CardHeader><CardTitle>{uiI18n.t("issueHandlingRules", {ns: "settingsPages"})}</CardTitle><CardDescription>{isLoading ? uiI18n.t("loading", {ns: "settingsPages"}) : uiI18n.t("unableToLoadRules", {ns: "settingsPages"})}</CardDescription></CardHeader></Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{uiI18n.t("issueHandlingRules", {ns: "settingsPages"})}</CardTitle>
        <CardDescription>{uiI18n.t("chooseAPolicyOrAdjustIndividualIssuesSafetyProtections", {ns: "settingsPages"})}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-3 md:grid-cols-2">
          {DIRECTOR_ISSUE_POLICY_PRESETS.map((preset) => {
            const selected = findDirectorIssuePolicyPreset(current)?.id === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                className={`rounded-xl border p-4 text-left transition-colors ${selected ? "border-primary bg-primary/5" : "border-border hover:bg-muted/40"}`}
                onClick={() => setDraft({ ...preset.policy, issueActions: { ...preset.policy.issueActions } })}
              >
                <div className="text-sm font-semibold">{presentDirectorIssuePreset(preset, "name")}</div>
                <div className="mt-1 text-xs leading-5 text-muted-foreground">{presentDirectorIssuePreset(preset, "description")}</div>
              </button>
            );
          })}
        </div>

        <div className="max-w-sm">
          <label className="space-y-2 text-sm">
            <span className="font-medium">{uiI18n.t("automaticChapterRetries", {ns: "settingsPages"})}</span>
            <select className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={current.maxAutomaticRetries} onChange={(event) => setDraft({ ...current, maxAutomaticRetries: Number(event.target.value) })}>
              <option value={0}>{uiI18n.t("noAutomaticRetries", {ns: "settingsPages"})}</option>
              <option value={1}>{uiI18n.t("atMostOnce", {ns: "settingsPages"})}</option>
            </select>
          </label>
        </div>

        <ChapterReviewRetryFields value={resolveChapterReviewRetryPolicy(current)} onChange={chapterReviewRetryPolicy => setDraft({ ...current, chapterReviewRetryPolicy })} />

        <div className="flex flex-wrap gap-2">
          <select className="h-9 rounded-md border bg-background px-3 text-sm" value={category} onChange={(event) => setCategory(event.target.value as DirectorIssueCategory | "all")}>
            <option value="all">{uiI18n.t("allStages", {ns: "settingsPages"})}</option>
            {Object.entries(CATEGORY_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
          <select className="h-9 rounded-md border bg-background px-3 text-sm" value={action} onChange={(event) => setAction(event.target.value as DirectorIssueAction | "all")}>
            <option value="all">{uiI18n.t("allActions", {ns: "settingsPages"})}</option>
            {DIRECTOR_ISSUE_ACTIONS.map((value) => <option key={value} value={value}>{ACTION_LABELS[value]}</option>)}
          </select>
        </div>

        {hasChanges ? (
          <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm leading-6 text-amber-950" role="status">{uiI18n.t("issueHandlingRulesHaveUnsavedChangesSavingAppliesThem", {ns: "settingsPages"})}</div>
        ) : null}

        <div className="space-y-2">
          {entries.map((entry) => {
            const selected = current.issueActions[entry.code] ?? entry.defaultAction;
            return (
              <div key={entry.code} className="grid gap-2 rounded-md border p-3 md:grid-cols-[minmax(0,1fr)_220px]">
                <div className="min-w-0">
                  <div className="text-sm font-medium">{presentDirectorIssueEntry(entry, "label")}</div>
                  <div className="mt-1 break-all text-xs text-muted-foreground"><UiText namespace="settingsPages" messageKey="default" values={{code: (entry.code), value2: (ACTION_LABELS[entry.defaultAction])}} /></div>
                  {entry.lockedReason ? <div className="mt-1 text-xs text-amber-700"><UiText namespace="settingsPages" messageKey="safetyNotice" values={{lockedReason: (presentDirectorIssueEntry(entry, "lockedReason")), value2: (entry.enforcedAction ? (" " + uiI18n.t("ifTriggeredTheCurrentActionRemains", {ns: "settingsPages", value1: uiTextValue((ACTION_LABELS[entry.enforcedAction]), "template")})) : "")}} /></div> : null}
                </div>
                <select
                  className="h-9 rounded-md border bg-background px-3 text-sm"
                  value={selected}
                  onChange={(event) => setDraft({
                    ...current,
                    issueActions: { ...current.issueActions, [entry.code]: event.target.value as DirectorIssueAction },
                  })}
                >
                  {DIRECTOR_ISSUE_ACTIONS.map((value) => <option key={value} value={value}>{ACTION_LABELS[value]}</option>)}
                </select>
              </div>
            );
          })}
        </div>

        <Button disabled={isSaving} onClick={() => onSave(current)}>
          {isSaving ? uiI18n.t("sharedSavingEllipsis", {ns: "settingsPages"}) : saveButtonLabel}
        </Button>
      </CardContent>
    </Card>
  );
}
