import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { OpeningRetryOption, OpeningRetrySource } from "@ai-novel/shared/types/director/openingRetry";
import { getDirectorOpeningRetry, retryOriginalDirectorOpening } from "@/api/novelDirector";
import { queryKeys } from "@/api/queryKeys";
import { getLLMSelectionSetting } from "@/api/settings";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { useTranslation } from "@/i18n";
import { useDemoSession } from "@/components/layout/demo/DemoRuntime";
import { isDirectorBudgetExhausted, useDirectorBudgetRecovery } from "@/hooks/useDirectorBudgetRecovery";

const labels = {
  original: "retryOpeningOriginal",
  current: "retryOpeningCurrent",
  route: "retryOpeningRoute",
} as const;

export function OpeningRetryPanel({ taskId, lastError }: { taskId: string; lastError?: string | null }) {
  const { t } = useTranslation("novelSetup");
  const { t: progress } = useTranslation("novelAutoDirectorProgressPanel");
  const demo = useDemoSession();
  const client = useQueryClient();
  // Observe the selector's saved value. Its local store changes before the server accepts the selection.
  const selection = useQuery({
    queryKey: queryKeys.settings.llmSelection, queryFn: getLLMSelectionSetting, enabled: false,
  }).data?.data;
  const query = useQuery({
    queryKey: ["opening-retry", taskId, selection?.provider, selection?.model, selection?.temperature],
    queryFn: () => getDirectorOpeningRetry(taskId),
    retry: false,
    staleTime: 0,
    refetchOnMount: "always",
  });
  const preview = query.data;
  const retry = useMutation({
    mutationFn: async (option: OpeningRetryOption) => {
      if (!preview || option.unavailable) throw new Error(t("retryOpeningFailed"));
      const { source, provider, model, temperature } = option;
      return retryOriginalDirectorOpening(taskId, {
        failedCommandId: preview.failedCommandId, source, provider, model, temperature,
      });
    },
    retry: false,
    onSuccess: async () => {
      toast.success(t("retryOpeningAccepted"));
      await Promise.all([
        client.invalidateQueries({ queryKey: ["tasks"] }),
        client.invalidateQueries({ queryKey: ["auto-director-follow-ups"] }),
      ]);
    },
    onError: () => { void query.refetch(); },
  });
  const options = preview?.options ?? [];
  const preferred: OpeningRetrySource | undefined = (["original", "route", "current"] as const)
    .find(source => options.some(option => option.source === source && !option.unavailable));
  const original = options.find(option => option.source === "original" && !option.unavailable);
  const showBudgetRecovery = Boolean(original && !demo && isDirectorBudgetExhausted(lastError));
  const budget = useDirectorBudgetRecovery({
    enabled: showBudgetRecovery,
    provider: original?.provider ?? null,
    onRetry: () => { if (original) retry.mutate(original); },
  });
  const busy = retry.isPending || budget.isPending || query.fetchStatus !== "idle";
  return (
    <section className="min-w-0 space-y-2" aria-label={t("retryOpeningTitle")} aria-busy={busy}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-medium">{t("retryOpeningTitle")}</h3>
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => {
          retry.reset();
          void query.refetch();
        }}>{t("retryOpeningRefresh")}</Button>
      </div>
      {retry.isError ? <p role="alert" className="text-sm text-destructive">{retry.error.message}</p> : null}
      {query.isPending ? <p role="status">{t("retryOpeningLoading")}</p> : query.isError || !preview ? (
        <p role="alert" className="text-sm text-destructive">{query.error?.message || t("retryOpeningFailed")}</p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">{t(preferred ? "retryOpeningHint" : "retryOpeningSetup")}</p>
          <ul className="divide-y divide-border">
            {options.map(option => (
              <li key={option.source} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div className="min-w-0 flex-1 basis-44 text-sm [overflow-wrap:anywhere]">
                  <span className="font-medium">{option.providerName || option.provider}</span>
                  {option.providerName !== option.provider ? <span className="ml-1 text-muted-foreground">({option.provider})</span> : null}
                  <div>{option.model}</div>
                  {option.unavailable ? (
                    <p className="text-warning">{t(option.unavailable === "disabled" ? "retryOpeningDisabled" : "retryOpeningMissing")}</p>
                  ) : null}
                </div>
                <Button type="button" size="sm" variant={preferred === option.source ? "default" : "outline"}
                  disabled={!!option.unavailable || busy || retry.isSuccess}
                  onClick={() => retry.mutate(option)}>
                  {retry.isPending && retry.variables.source === option.source ? t("retryOpeningSending") : t(labels[option.source])}
                </Button>
                {showBudgetRecovery && option === original ? (
                  <div className="flex w-full flex-wrap gap-2">
                    <Button type="button" size="sm" variant="outline" disabled={busy || retry.isSuccess}
                      onClick={() => budget.recover("disable_thinking")}>{progress("disableDeepThinkingAndRetry")}</Button>
                    {budget.canRaiseBudget ? (
                      <Button type="button" size="sm" variant="outline" disabled={busy || retry.isSuccess}
                        onClick={() => budget.recover("raise_budget")}>{progress("increaseTheOutputLimitAndRetry")}</Button>
                    ) : null}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
