import { authorFeedback, useFeedbackState } from "../../../i18n/index.ts";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { APIKeyStatus } from "@/api/settings";
import { apiClient } from "@/api/client";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";

interface CapabilityResult {
  profile: { structuredModes: string[]; failedModes: string[]; thinkingToggle: { supported: boolean; control: string; effort: boolean }; source: string; probedAt?: string; maxOutputTokens?: number };
  status: { state: string; checkedAt?: string; message?: string };
  autoProbe: boolean;
}
export default function ModelCompatibilitySection({ provider }: { provider: APIKeyStatus }) {
  useUiTranslation("settingsPages");
  const queryClient = useQueryClient();
  const [error, setError] = useFeedbackState();
  const [mode, setMode] = useState("");
  const [control, setControl] = useState("");
  const [outputLimit, setOutputLimit] = useState<string | null>(null);
  const key = ["model-compat", provider.provider, provider.currentModel, provider.currentBaseURL, provider.requestProtocol];
  const url = `/settings/model-compat/${provider.provider}`;
  const query = useQuery({ queryKey: key, queryFn: async () => (await apiClient.get<{ data: CapabilityResult }>(url)).data.data,
    enabled: provider.isConfigured, refetchInterval: (query) => query.state.data?.status.state === "running" ? 1500 : false });
  const probe = useMutation({ mutationFn: () => apiClient.post(url + "/probe", { model: provider.currentModel, baseURL: provider.currentBaseURL, allowNetwork: true }),
    onSuccess: () => { setError(""); void queryClient.invalidateQueries({ queryKey: key }); }, onError: () => setError(authorFeedback("probeStart")) });
  const consent = useMutation({ mutationFn: (autoProbe: boolean) => apiClient.put(url, { autoProbe }),
    onSuccess: () => { setError(""); void queryClient.invalidateQueries({ queryKey: key }); }, onError: () => setError(authorFeedback("probeSave")) });
  const override = useMutation({ mutationFn: () => {
    const profile = query.data!.profile;
    const selectedMode = mode || profile.structuredModes[0];
    const selectedControl = control || profile.thinkingToggle.control;
    const ordered = ["json_schema", "json_object", "tool_calling", "prompt_only"];
    return apiClient.put(url, { override: { ...profile, source: "user_override", failedModes: [],
      structuredModes: ordered.slice(ordered.indexOf(selectedMode)),
      thinkingToggle: { ...profile.thinkingToggle, supported: selectedControl !== "none", control: selectedControl } } });
  }, onSuccess: () => { setError(""); void queryClient.invalidateQueries({ queryKey: key }); }, onError: () => setError(authorFeedback("capabilitySave")) });
  const data = query.data;
  const saveOutputLimit = useMutation({ mutationFn: () => apiClient.put(url, {
    override: { ...data!.profile, source: "user_override", maxOutputTokens: (outputLimit ?? data!.profile.maxOutputTokens ?? "") === "" ? undefined : Number(outputLimit ?? data!.profile.maxOutputTokens) },
  }), onSuccess: () => { setError(""); setOutputLimit(null); void queryClient.invalidateQueries({ queryKey: key }); },
    onError: () => setError(authorFeedback("limitSave")) });
  const restore = useMutation({
    mutationFn: () => apiClient.put(url, { override: null }),
    onSuccess: async () => {
      setError("");
      setMode("");
      setControl("");
      setOutputLimit(null);
      await queryClient.invalidateQueries({ queryKey: key });
    },
    onError: () => setError(authorFeedback("capabilitySave")),
  });
  const labels: Record<string, string> = {
    json_schema: uiI18n.t("outputModeJsonSchema", {ns: "settingsPages"}),
    json_object: uiI18n.t("outputModeJsonObject", {ns: "settingsPages"}),
    tool_calling: uiI18n.t("outputModeToolCalling", {ns: "settingsPages"}),
    prompt_only: uiI18n.t("outputModePromptOnly", {ns: "settingsPages"}),
  };
  return <section className="space-y-2 border-t pt-3 text-sm">
    <div className="font-medium">{uiI18n.t("modelCompatibility", {ns: "settingsPages"})}</div>
    {data?.profile.source === "user_override" && <Button type="button" size="sm" variant="outline"
      disabled={restore.isPending || override.isPending || saveOutputLimit.isPending} onClick={() => restore.mutate()}>
      {uiI18n.t("restoreDetectedCapabilities", { ns: "settingsPages" })}
    </Button>}
    {data ? <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); saveOutputLimit.mutate(); }}>
      <label className="flex flex-wrap items-center gap-2">{uiI18n.t("currentModelOutputLimitTokens", {ns: "settingsPages"})}<Input type="number" min={1} max={1048576} step={1} className="w-40" placeholder={uiI18n.t("useTaskBudget", {ns: "settingsPages"})}
          value={outputLimit ?? data.profile.maxOutputTokens ?? ""} onChange={(event) => setOutputLimit(event.target.value)} />
      </label>
      <p className="text-xs text-muted-foreground"><UiText namespace="settingsPages" messageKey="setTheOutputLimitPerCallForIncludingManuscript" values={{currentModel: (provider.currentModel)}} /></p>
      <Button size="sm" variant="outline" type="submit" disabled={saveOutputLimit.isPending}>{uiI18n.t("saveOutputLimit", {ns: "settingsPages"})}</Button>
    </form> : null}
    <p className="text-xs text-muted-foreground">{uiI18n.t("probingSendsAFewPaidRequestsToIdentifySupported", {ns: "settingsPages"})}</p>
    <label className="flex items-center gap-2"><Switch checked={data?.autoProbe ?? false} disabled={!data || consent.isPending} onCheckedChange={(value) => consent.mutate(value)} />{uiI18n.t("probeAutomaticallyWhenSavingOrSwitchingModels", {ns: "settingsPages"})}</label>
    <Button size="sm" variant="outline" disabled={!provider.isConfigured || probe.isPending || data?.status.state === "running"} onClick={() => probe.mutate()}>{data?.status.state === "running" ? uiI18n.t("probing", {ns: "settingsPages"}) : uiI18n.t("probeAgain", {ns: "settingsPages"})}</Button>
    {data ? <div className="space-y-1 text-xs text-muted-foreground" role="status">
      <div>{data.status.message ?? uiI18n.t("youCanProbeModelCompatibilityManually", {ns: "settingsPages"})} {data.status.checkedAt ? new Date(data.status.checkedAt).toLocaleString(uiI18n.resolvedLanguage) : ""}</div>
      <div><UiText namespace="settingsPages" messageKey="outputMode" values={{value1: (data.profile.structuredModes.filter((mode) => !data.profile.failedModes.includes(mode)).map((mode) => labels[mode]).join(" → "))}} /></div>
      <div><UiText namespace="settingsPages" messageKey="disableReasoning" values={{value1: (data.profile.thinkingToggle.supported ? uiI18n.t("supported", {ns: "settingsPages"}) : uiI18n.t("supportNotConfirmed", {ns: "settingsPages"})), value2: (data.profile.probedAt ? (" " + uiI18n.t("lastResult", {ns: "settingsPages", value1: uiTextValue((new Date(data.profile.probedAt).toLocaleString(uiI18n.resolvedLanguage)), "template")})) : (" " + uiI18n.t("usingDefaultCapabilities", {ns: "settingsPages"})))}} /></div>
    </div> : null}
    {provider.kind === "custom" && data ? <details className="text-xs">
      <summary className="cursor-pointer">{uiI18n.t("overrideCustomServiceCapabilities", {ns: "settingsPages"})}</summary>
      <div className="mt-2 space-y-2">
        <label className="flex items-center gap-2">{uiI18n.t("preferredOutputMode", {ns: "settingsPages"})}<select className="rounded border bg-background p-1" value={mode || data.profile.structuredModes[0]} onChange={(event) => setMode(event.target.value)}>{Object.entries(labels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <label className="flex items-center gap-2">{uiI18n.t("reasoningControlParameter", {ns: "settingsPages"})}<select className="rounded border bg-background p-1" value={control || data.profile.thinkingToggle.control} onChange={(event) => setControl(event.target.value)}>{["none", "thinking", "thinking_boolean", "enable_thinking", "reasoning_effort"].map((value) => <option key={value} value={value}>{value === "none" ? uiI18n.t("unspecified", {ns: "settingsPages"}) : value}</option>)}</select></label>
        <Button size="sm" variant="outline" disabled={override.isPending} onClick={() => override.mutate()}>{uiI18n.t("saveCapabilityOverrides", {ns: "settingsPages"})}</Button>
        <p className="text-muted-foreground">{uiI18n.t("capabilityOverridesTakePrecedenceOverProbeResultsUseThem", {ns: "settingsPages"})}</p>
      </div>
    </details> : null}
    {query.isError || error ? <p role="alert" className="text-xs text-destructive">{error || uiI18n.t("unableToLoadCompatibilityInformation", {ns: "settingsPages"})}</p> : null}
  </section>;
}
