import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue, formatNumber, createUiMessageError } from "@/i18n";
import {useState} from "react";
import {useMutation, useQueryClient} from "@tanstack/react-query";
import {Link} from "react-router-dom";
import type {DirectorChapterBudgetView} from "@ai-novel/shared/types/director/chapterBudget";
import {createDirectorCommandKey, submitDirectorCommand} from "@/api/directorNext";
import {queryKeys} from "@/api/queryKeys";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";

const stages = {get draft() { return uiI18n.t("navigationDrafting", {ns:"directorNext"}); }, get review() { return uiI18n.t("navigationChapterReview", {ns:"directorNext"}); }, get repair() { return uiI18n.t("navigationRevision", {ns:"directorNext"}); }, get artifact_sync() { return uiI18n.t("navigationMaterialSync", {ns:"directorNext"}); }};
const format = formatNumber;

export default function ChapterBudgetRecovery({budget, runId, novelId, expectedVersion, disabled = false}: {
  budget: DirectorChapterBudgetView; runId: string; novelId: string; expectedVersion: number; disabled?: boolean;
}) {
  useUiTranslation("directorNext");
  const [limit, setLimit] = useState(String(budget.recommendedLimit));
  const [commandKey, setCommandKey] = useState(createDirectorCommandKey);
  const [applyToRemaining, setApplyToRemaining] = useState(false);
  const [deferred, setDeferred] = useState(false);
  const queries = useQueryClient();
  const minimum = Math.max(budget.tokenLimit, budget.usedTokens + budget.reserveTokens, applyToRemaining ? 16000 : 0) + 1;
  const valid = limit.trim() !== "" && Number.isSafeInteger(Number(limit)) && Number(limit) >= minimum && Number(limit) <= 10_000_000;
  const updateLimit = (value: string) => {setLimit(value); setCommandKey(createDirectorCommandKey());};
  const mutation = useMutation({mutationFn: () => {
    if (!valid) throw createUiMessageError({key:"directorNext:navigationTheNewChapterLimitMustBeAtLeast",params:{minimum},fallback:`本章新上限至少为 ${format(minimum)} Tokens。`});
    return submitDirectorCommand({type: "resume", runId, expectedVersion, idempotencyKey: commandKey,
       chapterBudget: {jobId: budget.jobId, chapterId: budget.chapterId, metric: budget.metric, tokenLimit: Number(limit), applyToRemaining}});
  }, onSuccess: async () => {
    await Promise.all([
      queries.invalidateQueries({queryKey: queryKeys.directorNext.summary(novelId)}),
      queries.invalidateQueries({queryKey: queryKeys.directorNext.detail(novelId)}),
      queries.invalidateQueries({queryKey: queryKeys.directorNext.runs(false)}),
      queries.invalidateQueries({queryKey: queryKeys.directorNext.runs(true)}),
    ]);
  }});
  const busy = disabled || mutation.isPending || mutation.isSuccess;
  if (deferred) return <section id="director-chapter-budget" className="space-y-3 py-4" role="status">
    <p className="text-xs leading-5 text-muted-foreground"><UiText namespace="directorNext" messageKey="chapterPausedProgressSaved" values={{chapterOrder: (budget.chapterOrder)}} /></p>
    <Button size="sm" variant="ghost" disabled={disabled} onClick={() => setDeferred(false)}>{uiI18n.t("adjustBudget", {ns: "directorNext"})}</Button>
  </section>;
  return <section id="director-chapter-budget" aria-labelledby="chapter-budget-title" className="scroll-mt-4 space-y-3 border-t border-border/60 py-4">
    <h3 id="chapter-budget-title" className="text-sm font-semibold"><UiText namespace="directorNext" messageKey="chapterUsageAndLimit" values={{chapterOrder: (budget.chapterOrder)}} /></h3>
    <p role="status" className="text-xs leading-5 text-muted-foreground"><UiText namespace="directorNext" messageKey="navigationALimitOfTokensIsRecommendedForThis" values={{value1: (budget.usedTokens >= budget.tokenLimit
      ? uiI18n.t("chapterUsageLimitReached", {ns: "directorNext"}) : uiI18n.t("chapterRemainingInsufficient", {ns: "directorNext"})), value2: (format(budget.recommendedLimit))}} /></p>
    <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
      <dt className="text-muted-foreground">{uiI18n.t("chapterUsedLabel", {ns: "directorNext"})}</dt><dd>{format(budget.usedTokens)} {budget.metric === "uncached_tokens_v1" ? uiI18n.t("effectiveTokens", {ns: "directorNext"}) : "Tokens"}</dd>
      <dt className="text-muted-foreground">{uiI18n.t("chapterLimitLabel", {ns: "directorNext"})}</dt><dd>{format(budget.tokenLimit)} Tokens</dd>
      <dt className="text-muted-foreground"><UiText namespace="directorNext" messageKey="budgetStageReserve" values={{value1: (budget.stage ? stages[budget.stage] : uiI18n.t("nextStepLabel", {ns: "directorNext"}))}} /></dt><dd>{format(budget.reserveTokens)} Tokens</dd>
    </dl>
    {budget.automaticTopUpTokens ? <p className="text-xs text-muted-foreground"><UiText namespace="directorNext" messageKey="navigationThisChapterReceivedAnAutomaticIncreaseOfTokens" values={{value1: (format(budget.automaticTopUpTokens))}} /></p> : null}
    {budget.metric === "uncached_tokens_v1" ? <div className="space-y-1 text-xs leading-5 text-muted-foreground">
      <p>{uiI18n.t("effectiveUsageExplanation", {ns: "directorNext"})}</p>
      <p><UiText namespace="directorNext" messageKey="usageBreakdown" values={{value1: (format(budget.promptTokens ?? 0)), value2: (format(budget.cacheHitTokens ?? 0)), value3: (format(budget.completionTokens ?? 0))}} /></p>
      {budget.unclassifiedTokens ? <p><UiText namespace="directorNext" messageKey="unclassifiedTokensNote" values={{value1: (format(budget.unclassifiedTokens))}} /></p> : null}
      <p><UiText namespace="directorNext" messageKey="rawCumulativeNote" values={{value1: (format(budget.rawTokens))}} /></p>
    </div> : <p className="text-xs leading-5 text-muted-foreground">{uiI18n.t("rawMetricNote", {ns: "directorNext"})}</p>}
    <label className="block space-y-2 text-xs">{uiI18n.t("newChapterLimit", {ns: "directorNext"})}<Input type="number" min={minimum} max={10_000_000} step={1} value={limit} disabled={busy}
        aria-invalid={!valid} onChange={event => updateLimit(event.target.value)}/>
    </label>
    <div className="flex flex-wrap items-center gap-2">
      <Button size="sm" variant="ghost" disabled={busy} onClick={() => updateLimit(String(budget.recommendedLimit))}><UiText namespace="directorNext" messageKey="useSuggestedLimit" values={{value1: (format(budget.recommendedLimit))}} /></Button>
      <Button asChild size="sm" variant="ghost"><Link to={`/novels/${encodeURIComponent(novelId)}/ai-usage`}>{uiI18n.t("viewCallDetails", {ns: "directorNext"})}</Link></Button>
    </div>
    {!valid ? <p className="text-xs text-destructive"><UiText namespace="directorNext" messageKey="invalidLimitRange" values={{value1: (format(minimum))}} /></p> : null}
    <label className="flex items-start gap-2 text-xs leading-5"><input type="checkbox" className="mt-1" checked={applyToRemaining} disabled={busy}
      onChange={event => {setApplyToRemaining(event.target.checked); setCommandKey(createDirectorCommandKey());}}/>{uiI18n.t("applyToRemainingChapters", {ns: "directorNext"})}</label>
    <p className="text-xs leading-5 text-muted-foreground"><UiText namespace="directorNext" messageKey="budgetResumeScope" values={{value1: (applyToRemaining
      ? uiI18n.t("applyToRemainingExplanation", {ns: "directorNext"})
      : uiI18n.t("applyToThisChapterOnly", {ns: "directorNext"}))}} /></p>
    <Button className="w-full" disabled={busy || !valid} onClick={() => mutation.mutate()}>{mutation.isPending ? uiI18n.t("submitting", {ns: "directorNext"}) : mutation.isSuccess ? uiI18n.t("submittedResuming", {ns: "directorNext"}) : uiI18n.t("addBudgetAndContinue", {ns: "directorNext"})}</Button>
    <Button className="w-full" variant="ghost" disabled={busy} onClick={() => setDeferred(true)}>{uiI18n.t("keepPaused", {ns: "directorNext"})}</Button>
    {mutation.isError ? <p role="alert" className="text-xs text-destructive">{mutation.error.message}</p> : null}
  </section>;
}
