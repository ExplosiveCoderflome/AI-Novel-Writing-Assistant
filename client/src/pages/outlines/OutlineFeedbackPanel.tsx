import { findOutlineNodeTitle, outlineFieldLabels } from "./presentation/index";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { OutlineFeedbackRunView, OutlineFeedbackSettings } from "@ai-novel/shared/types/outlineFeedback";
import {
  adoptOutlineFeedback,
  analyzeOutlineFeedback,
  getOutlineFeedbackStatus,
  rejectOutlineFeedback,
  retryOutlineFeedbackRun,
  updateOutlineFeedbackSettings,
} from "@/api/outlines";
import { getAPIKeySettings } from "@/api/settings";
import { queryKeys } from "@/api/queryKeys";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { featureFlags } from "@/config/featureFlags";
import { useIsMobileViewport } from "@/components/layout/mobile/useIsMobileViewport";
import { createOutlineId } from "./outlineNodes";
import type { OutlineDocument } from "@ai-novel/shared/types/outline";

const RUN_STATUS_LABEL: Record<OutlineFeedbackRunView["status"], string> = {
  get pending() { return uiI18n.t("currentWaiting", {ns: "outlines"}); },
  get running() { return uiI18n.t("currentAnalyzing", {ns: "outlines"}); },
  get completed() { return uiI18n.t("currentCompleted", {ns: "outlines"}); },
  get failed() { return uiI18n.t("currentFailed", {ns: "outlines"}); },
};

const ITEM_STATUS_LABEL = {
  get pending() { return uiI18n.t("currentPending", {ns: "outlines"}); },
  get adopted() { return uiI18n.t("currentAccepted", {ns: "outlines"}); },
  get rejected() { return uiI18n.t("currentRejected", {ns: "outlines"}); },
} as const;

function defaultSettings(settings?: OutlineFeedbackSettings | null): OutlineFeedbackSettings {
  return {
    mode: settings?.mode ?? "chapter",
    everyN: settings?.everyN ?? 5,
    provider: settings?.provider,
    model: settings?.model,
  };
}

export function shouldShowOutlineFeedbackPanel(options: { flagEnabled: boolean; bound: boolean; isMobile: boolean }) {
  return options.flagEnabled && options.bound && !options.isMobile;
}

interface FeedbackProps {
  outlineId: string;
  document: OutlineDocument;
  applyDisabled: boolean;
}

export function OutlineFeedbackPanel({ bound, ...props }: FeedbackProps & { bound: boolean }) {
  useUiTranslation("outlines");
  const isMobile = useIsMobileViewport();
  if (!shouldShowOutlineFeedbackPanel({ flagEnabled: featureFlags.outlineFeedbackEnabled, bound, isMobile })) {
    return null;
  }
  return <OutlineFeedbackPanelBody {...props} />;
}

function OutlineFeedbackPanelBody({ outlineId, document, applyDisabled }: FeedbackProps) {
  useUiTranslation("outlines");
  const queryClient = useQueryClient();
  const [settingsDraft, setSettingsDraft] = useState<OutlineFeedbackSettings>(defaultSettings());
  const [chapterId, setChapterId] = useState("");
  const [requestKey, setRequestKey] = useState(() => createOutlineId());
  const statusQuery = useQuery({
    queryKey: ["outline-feedback", outlineId],
    queryFn: () => getOutlineFeedbackStatus(outlineId),
    enabled: !!outlineId,
    refetchInterval: (query) => {
      const runs = query.state.data?.runs ?? [];
      return runs.some((run) => run.status === "pending" || run.status === "running") ? 3000 : false;
    },
  });
  const apiKeysQuery = useQuery({
    queryKey: queryKeys.settings.apiKeys,
    queryFn: getAPIKeySettings,
    staleTime: 5 * 60_000,
  });

  const providerConfigs = useMemo(() => apiKeysQuery.data?.data ?? [], [apiKeysQuery.data?.data]);
  const selectableProviders = useMemo(() => {
    const active = providerConfigs.filter((item) => item.isConfigured || item.provider === settingsDraft.provider);
    return active.length > 0 ? active : providerConfigs;
  }, [providerConfigs, settingsDraft.provider]);
  const selectedProviderConfig = useMemo(
    () => providerConfigs.find((item) => item.provider === settingsDraft.provider),
    [providerConfigs, settingsDraft.provider],
  );
  const providerOptions = useMemo(() => {
    const items = [
      { value: "", label: uiI18n.t("feedbackModelFollowDefault", { ns: "outlines" }) },
      ...selectableProviders.map((item) => ({
        value: item.provider,
        label: item.displayName || item.name || item.provider,
      })),
    ];
    if (settingsDraft.provider && !items.some((item) => item.value === settingsDraft.provider)) {
      items.push({ value: settingsDraft.provider, label: settingsDraft.provider });
    }
    return items;
  }, [selectableProviders, settingsDraft.provider]);
  const modelOptions = useMemo(() => {
    if (!settingsDraft.provider) return [];
    const hidden = new Set(selectedProviderConfig?.hiddenModels ?? []);
    const visible = (selectedProviderConfig?.models ?? []).filter((model) => !hidden.has(model) || model === settingsDraft.model);
    if (selectedProviderConfig?.currentModel && !visible.includes(selectedProviderConfig.currentModel)) {
      visible.unshift(selectedProviderConfig.currentModel);
    }
    if (settingsDraft.model && !visible.includes(settingsDraft.model)) {
      visible.unshift(settingsDraft.model);
    }
    return [
      { value: "", label: uiI18n.t("feedbackModelFollowDefault", { ns: "outlines" }) },
      ...visible.map((model) => ({ value: model, label: model })),
    ];
  }, [selectedProviderConfig, settingsDraft.provider, settingsDraft.model]);

  useEffect(() => {
    if (statusQuery.data?.settings) setSettingsDraft(defaultSettings(statusQuery.data.settings));
  }, [statusQuery.data?.settings]);

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["outline-feedback", outlineId] }),
      queryClient.invalidateQueries({ queryKey: ["outline", outlineId] }),
      queryClient.invalidateQueries({ queryKey: ["outline-revisions", outlineId] }),
    ]);
  };

  const saveSettings = useMutation({
    mutationFn: () => updateOutlineFeedbackSettings(outlineId, {
      mode: settingsDraft.mode,
      everyN: settingsDraft.everyN,
      ...(settingsDraft.provider?.trim() ? { provider: settingsDraft.provider.trim() } : {}),
      ...(settingsDraft.provider?.trim() && settingsDraft.model?.trim() ? { model: settingsDraft.model.trim() } : {}),
    }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["outline-feedback", outlineId] });
    },
  });
  const analyze = useMutation({
    mutationFn: () => analyzeOutlineFeedback(outlineId, { chapterId: chapterId.trim(), requestKey }),
    onSuccess: async () => {
      setRequestKey(createOutlineId());
      await queryClient.invalidateQueries({ queryKey: ["outline-feedback", outlineId] });
    },
  });
  const retry = useMutation({
    mutationFn: (runId: string) => retryOutlineFeedbackRun(outlineId, runId),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["outline-feedback", outlineId] });
    },
  });
  const decide = useMutation({
    mutationKey: ["outline-revision-decision", outlineId],
    mutationFn: ({ runId, action, operationIds }: { runId: string; action: "adopt" | "reject"; operationIds: string[] }) =>
      action === "adopt"
        ? adoptOutlineFeedback(outlineId, runId, operationIds)
        : rejectOutlineFeedback(outlineId, runId, operationIds),
    onSuccess: async () => {
      await refresh();
    },
  });

  const runs = statusQuery.data?.runs ?? [];
  const hasActive = useMemo(() => runs.some((run) => run.status === "pending" || run.status === "running"), [runs]);

  return (
    <section id="outline-feedback-panel" aria-label={uiI18n.t("chapterSummaryFeedback", {ns: "outlines"})} className="space-y-4">
      <header className="space-y-1">
        <h2 className="text-base font-semibold">{uiI18n.t("chapterSummaryFeedback", {ns: "outlines"})}</h2>
        <p className="text-xs text-muted-foreground">{uiI18n.t("currentReviewTheOutlineUsingSavedChapterSummariesRead", {ns: "outlines"})}</p>
      </header>

      {statusQuery.isLoading ? <p className="text-sm text-muted-foreground">{uiI18n.t("loadingFeedback", {ns: "outlines"})}</p> : null}
      {statusQuery.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {statusQuery.error instanceof Error ? statusQuery.error.message : uiI18n.t("feedbackStatusLoadFailed", {ns: "outlines"})}
        </p>
      ) : null}

      {statusQuery.isSuccess ? (
        <>
          <form
            className="space-y-3 border-b border-border/50 pb-4"
            onSubmit={(event) => {
              event.preventDefault();
              saveSettings.mutate();
            }}
          >
            <h3 className="text-sm font-medium">{uiI18n.t("triggerSettings", {ns: "outlines"})}</h3>
            <div className="flex flex-wrap items-end gap-3">
              <label className="space-y-1 text-xs">
                <span className="text-muted-foreground">{uiI18n.t("frequency", {ns: "outlines"})}</span>
                <select
                  className="block rounded-md border border-input bg-background px-2 py-1.5 text-sm"
                  value={settingsDraft.mode}
                  onChange={(event) => setSettingsDraft((current) => ({ ...current, mode: event.target.value as OutlineFeedbackSettings["mode"] }))}
                >
                  <option value="chapter">{uiI18n.t("perChapter", {ns: "outlines"})}</option>
                  <option value="every_n">{uiI18n.t("everyNChapters", {ns: "outlines"})}</option>
                  <option value="volume">{uiI18n.t("volumeEndChapter", {ns: "outlines"})}</option>
                  <option value="off">{uiI18n.t("disableAutoAnalysis", {ns: "outlines"})}</option>
                </select>
              </label>
              {settingsDraft.mode === "every_n" ? (
                <label className="space-y-1 text-xs">
                  <span className="text-muted-foreground">N</span>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    className="block w-20 rounded-md border border-input bg-background px-2 py-1.5 text-sm"
                    value={settingsDraft.everyN}
                    onChange={(event) => setSettingsDraft((current) => ({ ...current, everyN: Number(event.target.value) || 1 }))}
                  />
                </label>
              ) : null}
              <div className="space-y-1 text-xs">
                <span className="block text-muted-foreground">{uiI18n.t("feedbackAnalysisProvider", { ns: "outlines" })}</span>
                <Select
                  size="sm"
                  className="min-w-[160px]"
                  aria-label={uiI18n.t("feedbackAnalysisProvider", { ns: "outlines" })}
                  value={settingsDraft.provider ?? ""}
                  options={providerOptions}
                  onValueChange={(nextProvider) => {
                    const matched = providerConfigs.find((item) => item.provider === nextProvider);
                    setSettingsDraft((current) => ({
                      ...current,
                      provider: nextProvider || undefined,
                      model: nextProvider ? (matched?.currentModel || matched?.models?.[0] || undefined) : undefined,
                    }));
                  }}
                />
              </div>
              {settingsDraft.provider ? (
                <div className="space-y-1 text-xs">
                  <span className="block text-muted-foreground">{uiI18n.t("feedbackAnalysisModel", { ns: "outlines" })}</span>
                  <Select
                    size="sm"
                    className="min-w-[190px]"
                    aria-label={uiI18n.t("feedbackAnalysisModel", { ns: "outlines" })}
                    value={settingsDraft.model ?? ""}
                    options={modelOptions}
                    onValueChange={(nextModel) => {
                      setSettingsDraft((current) => ({
                        ...current,
                        model: nextModel || undefined,
                      }));
                    }}
                  />
                </div>
              ) : null}
              <Button type="submit" size="sm" variant="outline" disabled={saveSettings.isPending}>
                {saveSettings.isPending ? uiI18n.t("saving", {ns: "outlines"}) : uiI18n.t("saveSettings", {ns: "outlines"})}
              </Button>
            </div>
            {saveSettings.isError ? (
              <p role="alert" className="text-sm text-destructive">
                {saveSettings.error instanceof Error ? saveSettings.error.message : uiI18n.t("settingsSaveFailed", {ns: "outlines"})}
              </p>
            ) : null}
          </form>

          <form
            className="space-y-3 border-b border-border/50 pb-4"
            onSubmit={(event) => {
              event.preventDefault();
              analyze.mutate();
            }}
          >
            <h3 className="text-sm font-medium">{uiI18n.t("manualAnalysis", {ns: "outlines"})}</h3>
            <div className="flex flex-wrap items-end gap-3">
              <label className="space-y-1 text-xs">
                <span className="text-muted-foreground">{uiI18n.t("currentChapterToAnalyze", {ns: "outlines"})}</span>
                <select className="outline-field" value={chapterId} disabled={analyze.isPending}
                  onChange={event => { setChapterId(event.target.value); setRequestKey(createOutlineId()); analyze.reset(); }}>
                  <option value="">{statusQuery.data.chapters?.length ? uiI18n.t("currentChooseAChapterWithASavedSummary", {ns: "outlines"}) : uiI18n.t("currentSaveAChapterSummaryToEnableAnalysis", {ns: "outlines"})}</option>
                  {statusQuery.data.chapters?.map(chapter => <option value={chapter.id} key={chapter.id}><UiText namespace="outlines" messageKey="currentChapterdd2e9c" values={{order: (chapter.order), title: (chapter.title)}} /></option>)}
                </select>
              </label>
              <Button type="submit" size="sm" disabled={!statusQuery.data.chapters?.some(chapter => chapter.id === chapterId) || analyze.isPending}>
                {analyze.isPending ? uiI18n.t("submitting", {ns: "outlines"}) : uiI18n.t("startAnalysis", {ns: "outlines"})}
              </Button>
            </div>
            {analyze.isError ? (
              <p role="alert" className="text-sm text-destructive">
                {analyze.error instanceof Error ? analyze.error.message : uiI18n.t("analyzeRequestFailed", {ns: "outlines"})}
              </p>
            ) : null}
          </form>

          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-medium">{uiI18n.t("runsAndSuggestions", {ns: "outlines"})}</h3>
              {hasActive ? <p className="text-xs text-muted-foreground">{uiI18n.t("activeAnalysisAutoRefresh", {ns: "outlines"})}</p> : null}
            </div>
            {runs.length === 0 ? (
              <p className="text-sm text-muted-foreground">{uiI18n.t("noFeedbackRuns", {ns: "outlines"})}</p>
            ) : (
              <ul className="space-y-4">
                {runs.map((run) => (
                  <li key={run.id} className="space-y-2 border-t border-border/50 py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm"><UiText namespace="outlines" messageKey="feedbackRunAttemptSummary" values={{chapterOrder: (run.chapterOrder), value2: (RUN_STATUS_LABEL[run.status]), value3: (run.attempt > 1 ? (" " + uiI18n.t("attemptNumber", {ns: "outlines", attempt: uiTextValue((run.attempt), "template")})) : "")}} /></p>
                      {run.status === "failed" || (run.status === "running" && run.attempt >= 1) ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={retry.isPending}
                          onClick={() => retry.mutate(run.id)}
                        >{uiI18n.t("retry", {ns: "outlines"})}</Button>
                      ) : null}
                    </div>
                    {run.error ? <p role="alert" className="text-xs text-destructive">{run.error}</p> : null}
                    {run.items.length ? (
                      <ul className="space-y-3">
                        {run.items.map((item) => (
                          <li key={item.operationId} className="space-y-2 text-sm">
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div>
                                <p className="font-medium">{findOutlineNodeTitle(document, item.nodeId)}</p>
                                <p className="text-xs text-muted-foreground">{ITEM_STATUS_LABEL[item.status]}</p>
                              </div>
                              {item.status === "pending" ? (
                                <div className="flex gap-2">
                                  <Button
                                    type="button"
                                    size="sm"
                                    disabled={applyDisabled || decide.isPending}
                                    onClick={() => decide.mutate({ runId: run.id, action: "adopt", operationIds: [item.operationId] })}
                                  >{uiI18n.t("accept", {ns: "outlines"})}</Button>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    disabled={decide.isPending}
                                    onClick={() => decide.mutate({ runId: run.id, action: "reject", operationIds: [item.operationId] })}
                                  >{uiI18n.t("reject", {ns: "outlines"})}</Button>
                                </div>
                              ) : null}
                            </div>
                            <p className="text-xs text-muted-foreground whitespace-pre-wrap">{item.reason}</p>
                            <dl className="outline-comparison text-xs">
                              {Object.entries(item.fields).map(([field, value]) => (
                                <div key={field}>
                                  <dt className="text-muted-foreground">{outlineFieldLabels[field] ?? field}</dt>
                                  <dd className="mt-1 whitespace-pre-wrap">{value}</dd>
                                </div>
                              ))}
                            </dl>
                          </li>
                        ))}
                      </ul>
                    ) : run.status === "completed" ? (
                      <p className="text-xs text-muted-foreground">{uiI18n.t("noAcceptableSuggestions", {ns: "outlines"})}</p>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
            {decide.isError ? (
              <p role="alert" className="text-sm text-destructive">
                {decide.error instanceof Error ? decide.error.message : uiI18n.t("handleSuggestionFailed", {ns: "outlines"})}
              </p>
            ) : null}
            {retry.isError ? (
              <p role="alert" className="text-sm text-destructive">
                {retry.error instanceof Error ? retry.error.message : uiI18n.t("retryFailed", {ns: "outlines"})}
              </p>
            ) : null}
          </div>
        </>
      ) : null}
    </section>
  );
}
