import { actionFeedback, authorFeedback, useFeedbackState } from "../../../i18n/index.ts";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import {useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {DEFAULT_DIRECTOR_CHAPTER_TOKEN_LIMIT, directorChapterTokenLimitSchema, MAX_DIRECTOR_CHAPTER_TOKEN_LIMIT} from "@ai-novel/shared/types/director/chapterBudget";
import {getDirectorChapterBudgetSettings, saveDirectorChapterBudgetSettings} from "@/api/settings";
import {queryKeys} from "@/api/queryKeys";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";

export function ChapterBudgetSettingsSection() {
  useUiTranslation("settingsPages");
  const queries = useQueryClient();
  const [draft, setDraft] = useState<string | null>(null);
  const [feedback, setFeedback] = useFeedbackState();
  const query = useQuery({queryKey: queryKeys.settings.directorChapterBudget, queryFn: getDirectorChapterBudgetSettings});
  const value = draft ?? String(query.data?.data?.tokenLimit ?? DEFAULT_DIRECTOR_CHAPTER_TOKEN_LIMIT);
  const valid = value.trim() !== "" && directorChapterTokenLimitSchema.safeParse(Number(value)).success;
  const save = useMutation({mutationFn: () => saveDirectorChapterBudgetSettings({tokenLimit: Number(value)}),
    onSuccess: async response => {
      queries.setQueryData(queryKeys.settings.directorChapterBudget, response);
      setDraft(null);
      setFeedback(actionFeedback(response, authorFeedback("budgetSaved")));
      await queries.invalidateQueries({queryKey: queryKeys.settings.directorChapterBudget});
    }, onError: error => setFeedback(error instanceof Error ? error : authorFeedback("saveFailed"))});
  return <section className="space-y-3 py-4" aria-labelledby="chapter-budget-settings-title">
    <div className="space-y-1">
      <h2 id="chapter-budget-settings-title" className="text-base font-medium">{uiI18n.t("aiUsageLimitPerChapter", {ns: "settingsPages"})}</h2>
      <p className="text-sm text-muted-foreground">{uiI18n.t("setCumulativeAiUsagePerChapterForNewTasks", {ns: "settingsPages"})}</p>
    </div>
    <label className="block max-w-xs space-y-2 text-sm">{uiI18n.t("defaultLimitTokens", {ns: "settingsPages"})}<Input type="number" min={16001} max={MAX_DIRECTOR_CHAPTER_TOKEN_LIMIT} step={1} value={value}
        disabled={query.isLoading || save.isPending} aria-invalid={!valid}
        onChange={event => {setDraft(event.target.value); setFeedback("");}}/>
    </label>
    <p className="text-xs leading-5 text-muted-foreground">{uiI18n.t("defaultRangeCountsUncachedInputAndOutputTokensAcross", {ns: "settingsPages"})}</p>
    {!valid ? <p className="text-xs text-destructive">{uiI18n.t("enterAnIntegerBetweenAnd", {ns: "settingsPages"})}</p> : null}
    {query.isError ? <p role="alert" className="text-xs text-destructive">{uiI18n.t("unableToLoadSettingsTryAgain", {ns: "settingsPages"})}<Button size="sm" variant="ghost" onClick={() => void query.refetch()}>{uiI18n.t("reload", {ns: "settingsPages"})}</Button></p> : null}
    <Button disabled={query.isLoading || query.isError || save.isPending || !valid} onClick={() => save.mutate()}>{save.isPending ? uiI18n.t("sharedSavingEllipsis", {ns: "settingsPages"}) : uiI18n.t("saveButton", {ns: "settingsPages"})}</Button>
    {feedback ? <p role="status" className="text-sm text-muted-foreground">{feedback}</p> : null}
  </section>;
}
