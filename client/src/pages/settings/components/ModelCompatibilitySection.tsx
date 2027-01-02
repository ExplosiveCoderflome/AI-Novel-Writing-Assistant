import { ProviderResolution } from "./ProviderResolution";
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MAX_MODEL_TOKEN_LIMIT } from "@ai-novel/shared/types/llm";
import type { ModelCapacitySummary } from "@ai-novel/shared/types/novel/executionPlan";
import { authorFeedback, useFeedbackState } from "../../../i18n/index.ts";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import type { APIKeyStatus } from "@/api/settings";
import { apiClient } from "@/api/client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";

interface CapabilityResult {
  model?: string;
  profile: {
    structuredModes: string[];
    failedModes: string[];
    thinkingToggle: { supported: boolean; control: string; effort: boolean };
    source: string;
    probedAt?: string;
    maxContext?: number;
    maxOutputTokens?: number;
  };
  capacity?: ModelCapacitySummary;
  status: { state: string; checkedAt?: string; message?: string };
  autoProbe: boolean;
}

export default function ModelCompatibilitySection({ provider }: { provider: APIKeyStatus }) {
  const { t } = useUiTranslation("settingsPages");
  const queryClient = useQueryClient();
  const [error, setError] = useFeedbackState();
  const [statusNote, setStatusNote] = useState("");
  const [mode, setMode] = useState("");
  const [control, setControl] = useState("");
  const availableModels = useMemo(() => {
    const merged = [provider.currentModel, ...(provider.models ?? [])]
      .map((item) => item?.trim())
      .filter((item): item is string => Boolean(item));
    return [...new Set(merged)];
  }, [provider.currentModel, provider.models]);

  const [selectedModel, setSelectedModel] = useState<string>(provider.currentModel || availableModels[0] || "");

  useEffect(() => {
    if (!selectedModel || (availableModels.length > 0 && !availableModels.includes(selectedModel))) {
      setSelectedModel(provider.currentModel || availableModels[0] || "");
    }
  }, [availableModels, provider.currentModel, selectedModel]);

  const targetModel = selectedModel || provider.currentModel;
  const [contextInput, setContextInput] = useState<string | null>(null);
  const [outputInput, setOutputInput] = useState<string | null>(null);

  useEffect(() => {
    setContextInput(null);
    setOutputInput(null);
    setMode("");
    setControl("");
    setStatusNote("");
    setError("");
  }, [targetModel, provider.provider, provider.requestProtocol, setError]);

  const key = ["model-compat", provider.provider, targetModel, provider.currentBaseURL, provider.requestProtocol];
  const baseUrl = `/settings/model-compat/${provider.provider}`;
  const getUrl = targetModel ? `${baseUrl}?model=${encodeURIComponent(targetModel)}` : baseUrl;

  const query = useQuery({
    queryKey: key,
    queryFn: async () => (await apiClient.get<{ data: CapabilityResult }>(getUrl)).data.data,
    enabled: provider.isConfigured && Boolean(targetModel),
    refetchInterval: (q) => q.state.data?.status.state === "running" ? 1500 : false,
  });

  const data = query.data;
  const contextField = data?.capacity?.contextWindow ?? {
    value: data?.profile.maxContext ?? null,
    source: data?.profile.maxContext != null ? ("user_override" as const) : ("unknown" as const),
    userOverride: data?.profile.maxContext ?? null,
    recommended: null,
  };
  const outputField = data?.capacity?.maxOutputTokens ?? {
    value: data?.profile.maxOutputTokens ?? null,
    source: data?.profile.maxOutputTokens != null ? ("user_override" as const) : ("unknown" as const),
    userOverride: data?.profile.maxOutputTokens ?? null,
    recommended: null,
  };

  const probe = useMutation({
    mutationFn: () => apiClient.post(baseUrl + "/probe", {
      model: targetModel,
      baseURL: provider.currentBaseURL,
      allowNetwork: true,
    }),
    onSuccess: () => {
      setError("");
      void queryClient.invalidateQueries({ queryKey: key });
    },
    onError: () => setError(authorFeedback("probeStart")),
  });

  const consent = useMutation({
    mutationFn: (autoProbe: boolean) => apiClient.put(baseUrl, { model: targetModel, autoProbe }),
    onSuccess: () => {
      setError("");
      void queryClient.invalidateQueries({ queryKey: key });
    },
    onError: () => setError(authorFeedback("probeSave")),
  });

  const override = useMutation({
    mutationFn: () => {
      const profile = query.data!.profile;
      const selectedMode = mode || profile.structuredModes[0];
      const selectedControl = control || profile.thinkingToggle.control;
      const ordered = ["json_schema", "json_object", "tool_calling", "prompt_only"];
      return apiClient.put(baseUrl, {
        model: targetModel,
        override: {
          ...profile,
          source: "user_override",
          failedModes: [],
          structuredModes: ordered.slice(ordered.indexOf(selectedMode)),
          thinkingToggle: {
            ...profile.thinkingToggle,
            supported: selectedControl !== "none",
            control: selectedControl,
          },
        },
      });
    },
    onSuccess: () => {
      setError("");
      void queryClient.invalidateQueries({ queryKey: key });
    },
    onError: () => setError(authorFeedback("capabilitySave")),
  });

  const saveCapacityField = useMutation({
    mutationFn: async (patch: { maxContext?: number | null; maxOutputTokens?: number | null }) => {
      await apiClient.put(baseUrl, {
        model: targetModel,
        capacityOverride: patch,
      });
      return patch;
    },
    onSuccess: (patch) => {
      setError("");
      if (patch.maxContext !== undefined) setContextInput(null);
      if (patch.maxOutputTokens !== undefined) setOutputInput(null);
      const isReset = patch.maxContext === null || patch.maxOutputTokens === null;
      setStatusNote(
        t(
          isReset ? "modelManagement.capacityConfig.restoredFeedback" : "modelManagement.capacityConfig.savedFeedback",
          { model: targetModel },
        ),
      );
      void queryClient.invalidateQueries({ queryKey: key });
    },
    onError: () => setError(authorFeedback("limitSave")),
  });

  const restore = useMutation({
    mutationFn: () => apiClient.put(baseUrl, { model: targetModel, override: null }),
    onSuccess: async () => {
      setError("");
      setMode("");
      setControl("");
      await queryClient.invalidateQueries({ queryKey: key });
    },
    onError: () => setError(authorFeedback("capabilitySave")),
  });

  const labels: Record<string, string> = {
    json_schema: uiI18n.t("outputModeJsonSchema", { ns: "settingsPages" }),
    json_object: uiI18n.t("outputModeJsonObject", { ns: "settingsPages" }),
    tool_calling: uiI18n.t("outputModeToolCalling", { ns: "settingsPages" }),
    prompt_only: uiI18n.t("outputModePromptOnly", { ns: "settingsPages" }),
  };

  const parsePositiveIntOrError = (raw: string): number | null => {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_MODEL_TOKEN_LIMIT) {
      setError(t("modelManagement.capacityConfig.invalidNumber"));
      return Number.NaN;
    }
    return parsed;
  };

  const handleSaveContext = () => {
    const raw = contextInput ?? (contextField.userOverride != null ? String(contextField.userOverride) : contextField.value != null ? String(contextField.value) : "");
    const parsed = parsePositiveIntOrError(raw);
    if (Number.isNaN(parsed)) return;
    saveCapacityField.mutate({ maxContext: parsed });
  };

  const handleSaveOutput = () => {
    const raw = outputInput ?? (outputField.userOverride != null ? String(outputField.userOverride) : outputField.value != null ? String(outputField.value) : "");
    const parsed = parsePositiveIntOrError(raw);
    if (Number.isNaN(parsed)) return;
    saveCapacityField.mutate({ maxOutputTokens: parsed });
  };

  const displayedContextValue = contextInput ?? (contextField.value != null ? String(contextField.value) : "");
  const displayedOutputValue = outputInput ?? (outputField.value != null ? String(outputField.value) : "");

  return (
    <section className="space-y-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="font-medium">{uiI18n.t("modelCompatibility", { ns: "settingsPages" })}</div>
        {data?.profile.source === "user_override" ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={restore.isPending || override.isPending || saveCapacityField.isPending}
            onClick={() => restore.mutate()}
          >
            {uiI18n.t("restoreDetectedCapabilities", { ns: "settingsPages" })}
          </Button>
        ) : null}
      </div>

      {provider.isConfigured || provider.currentAuthMode === "none" ? (
        <ProviderResolution
          key={[provider.provider, provider.currentAuthMode, provider.reasoningEnabled, provider.reasoningEffort].join(":")}
          provider={provider.provider}
        />
      ) : null}

      {availableModels.length > 0 ? (
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-muted-foreground">
              {t("modelManagement.capacityConfig.targetModelLabel")}
            </span>
            <div className="min-w-[14rem] max-w-full flex-1">
              <Select
                size="sm"
                value={targetModel}
                onValueChange={(nextModel) => setSelectedModel(nextModel)}
                options={availableModels.map((item) => ({ value: item, label: item }))}
                aria-label={t("modelManagement.capacityConfig.targetModelLabel")}
              />
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            {t("modelManagement.capacityConfig.targetModelHint")}
          </p>
        </div>
      ) : null}

      {data ? (
        <div className="space-y-3 rounded-xl bg-muted/30 p-4">
          <div className="text-xs font-medium text-foreground">
            {t("modelManagement.capacityConfig.title")}
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <label className="text-xs text-muted-foreground">
                  {t("modelManagement.capacityConfig.contextWindowLabel")}
                </label>
                <Badge variant={contextField.source === "user_override" ? "default" : "secondary"} className="text-[11px]">
                  {t(`modelManagement.capacityConfig.sources.${contextField.source}`)}
                </Badge>
              </div>
              <div className="flex items-center gap-2">
                <Input
                  type="number"
                  min={1}
                  max={MAX_MODEL_TOKEN_LIMIT}
                  step={1}
                  className="h-8 min-w-0 flex-1 text-xs tabular-nums"
                  placeholder={t("modelManagement.capacityConfig.contextPlaceholder")}
                  value={displayedContextValue}
                  onChange={(event) => setContextInput(event.target.value)}
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={saveCapacityField.isPending}
                  onClick={handleSaveContext}
                >
                  {t("modelManagement.capacityConfig.saveField")}
                </Button>
                {contextField.userOverride != null ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={saveCapacityField.isPending}
                    onClick={() => saveCapacityField.mutate({ maxContext: null })}
                  >
                    {t("modelManagement.capacityConfig.restoreFieldDefault")}
                  </Button>
                ) : null}
              </div>
              <p className="text-xs text-muted-foreground">
                {contextField.recommended != null
                  ? t("modelManagement.capacityConfig.recommendedHint", { value: contextField.recommended })
                  : t("modelManagement.capacityConfig.noRecommendedHint")}
              </p>
            </div>

            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <label className="text-xs text-muted-foreground">
                  {t("modelManagement.capacityConfig.maxOutputTokensLabel")}
                </label>
                <Badge variant={outputField.source === "user_override" ? "default" : "secondary"} className="text-[11px]">
                  {t(`modelManagement.capacityConfig.sources.${outputField.source}`)}
                </Badge>
              </div>
              <div className="flex items-center gap-2">
                <Input
                  type="number"
                  min={1}
                  max={MAX_MODEL_TOKEN_LIMIT}
                  step={1}
                  className="h-8 min-w-0 flex-1 text-xs tabular-nums"
                  placeholder={t("modelManagement.capacityConfig.outputPlaceholder")}
                  value={displayedOutputValue}
                  onChange={(event) => setOutputInput(event.target.value)}
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={saveCapacityField.isPending}
                  onClick={handleSaveOutput}
                >
                  {t("modelManagement.capacityConfig.saveField")}
                </Button>
                {outputField.userOverride != null ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={saveCapacityField.isPending}
                    onClick={() => saveCapacityField.mutate({ maxOutputTokens: null })}
                  >
                    {t("modelManagement.capacityConfig.restoreFieldDefault")}
                  </Button>
                ) : null}
              </div>
              <p className="text-xs text-muted-foreground">
                {outputField.recommended != null
                  ? t("modelManagement.capacityConfig.recommendedHint", { value: outputField.recommended })
                  : t("modelManagement.capacityConfig.noRecommendedHint")}
              </p>
            </div>
          </div>

          <p className="text-xs text-muted-foreground">
            {t("modelManagement.capacityConfig.budgetIsolationNote")}
          </p>

          {statusNote ? (
            <p role="status" className="text-xs text-success">
              {statusNote}
            </p>
          ) : null}
        </div>
      ) : null}

      <p className="text-xs text-muted-foreground">
        {uiI18n.t("probingSendsAFewPaidRequestsToIdentifySupported", { ns: "settingsPages" })}
      </p>
      <label className="flex items-center gap-2">
        <Switch
          checked={data?.autoProbe ?? false}
          disabled={!data || consent.isPending}
          onCheckedChange={(value) => consent.mutate(value)}
        />
        {uiI18n.t("probeAutomaticallyWhenSavingOrSwitchingModels", { ns: "settingsPages" })}
      </label>
      <Button
        size="sm"
        variant="outline"
        disabled={!provider.isConfigured || !targetModel || probe.isPending || data?.status.state === "running"}
        onClick={() => probe.mutate()}
      >
        {data?.status.state === "running"
          ? uiI18n.t("probing", { ns: "settingsPages" })
          : uiI18n.t("probeAgain", { ns: "settingsPages" })}
      </Button>

      {data ? (
        <div className="space-y-1 text-xs text-muted-foreground" role="status">
          <div>
            {data.status.message ?? uiI18n.t("youCanProbeModelCompatibilityManually", { ns: "settingsPages" })}{" "}
            {data.status.checkedAt ? new Date(data.status.checkedAt).toLocaleString(uiI18n.resolvedLanguage) : ""}
          </div>
          <div>
            <UiText
              namespace="settingsPages"
              messageKey="outputMode"
              values={{
                value1: data.profile.structuredModes
                  .filter((item) => !data.profile.failedModes.includes(item))
                  .map((item) => labels[item])
                  .join(" → "),
              }}
            />
          </div>
          <div>
            <UiText
              namespace="settingsPages"
              messageKey="disableReasoning"
              values={{
                value1: data.profile.thinkingToggle.supported
                  ? uiI18n.t("supported", { ns: "settingsPages" })
                  : uiI18n.t("supportNotConfirmed", { ns: "settingsPages" }),
                value2: data.profile.probedAt
                  ? " " + uiI18n.t("lastResult", {
                      ns: "settingsPages",
                      value1: uiTextValue(new Date(data.profile.probedAt).toLocaleString(uiI18n.resolvedLanguage), "template"),
                    })
                  : " " + uiI18n.t("usingDefaultCapabilities", { ns: "settingsPages" }),
              }}
            />
          </div>
        </div>
      ) : null}

      {provider.kind === "custom" && data ? (
        <details className="text-xs">
          <summary className="cursor-pointer">
            {uiI18n.t("overrideCustomServiceCapabilities", { ns: "settingsPages" })}
          </summary>
          <div className="mt-2 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-muted-foreground">{uiI18n.t("preferredOutputMode", { ns: "settingsPages" })}</span>
              <div className="min-w-[11rem]">
                <Select
                  size="sm"
                  value={mode || data.profile.structuredModes[0]}
                  onValueChange={(value) => setMode(value)}
                  options={Object.entries(labels).map(([value, label]) => ({ value, label }))}
                />
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-muted-foreground">
                {uiI18n.t("reasoningControlParameter", { ns: "settingsPages" })}
              </span>
              <div className="min-w-[11rem]">
                <Select
                  size="sm"
                  value={control || data.profile.thinkingToggle.control}
                  onValueChange={(value) => setControl(value)}
                  options={["none", "thinking", "thinking_boolean", "enable_thinking", "reasoning_effort"].map((value) => ({
                    value,
                    label: value === "none" ? uiI18n.t("unspecified", { ns: "settingsPages" }) : value,
                  }))}
                />
              </div>
            </div>
            <Button size="sm" variant="outline" disabled={override.isPending} onClick={() => override.mutate()}>
              {uiI18n.t("saveCapabilityOverrides", { ns: "settingsPages" })}
            </Button>
            <p className="text-muted-foreground">
              {uiI18n.t("capabilityOverridesTakePrecedenceOverProbeResultsUseThem", { ns: "settingsPages" })}
            </p>
          </div>
        </details>
      ) : null}

      {query.isError || error ? (
        <p role="alert" className="text-xs text-destructive">
          {error || uiI18n.t("unableToLoadCompatibilityInformation", { ns: "settingsPages" })}
        </p>
      ) : null}
    </section>
  );
}
