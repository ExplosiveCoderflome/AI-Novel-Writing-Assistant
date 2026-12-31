import { useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, CheckCircle2, ChevronDown, CircleAlert, Loader2, PlugZap, ShieldCheck } from "lucide-react";
import { LOCAL_AGENT_NAMES, type AgentDiscovery, type AgentSelection } from "@ai-novel/shared/types/localAgents";
import { MAX_MODEL_TOKEN_LIMIT } from "@ai-novel/shared/types/llm";
import { disableAgent, saveAgent, testAgent } from "@/api/localAgents";
import { queryKeys } from "@/api/queryKeys";
import SearchableSelect from "@/components/common/SearchableSelect";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { presentErrorMessage, useTranslation } from "@/i18n";
import { useLLMStore } from "@/store/llmStore";
import { cn } from "@/lib/utils";
import type { DiscoveredAgent } from "./ModelSources";
import WorkBuddySetup from "./WorkBuddySetup";

type Change = { action: "disable" } | { action: "add" | "use"; selection: AgentSelection };
const effortKeys = ["none", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
function knownEffort(value: string): value is typeof effortKeys[number] {
  return effortKeys.some(key => key === value);
}

export default function AgentForm({ agent, refreshing, embedded, onWritingChange }: {
  agent: DiscoveredAgent;
  refreshing: boolean;
  embedded: boolean;
  onWritingChange: (value: boolean) => void;
}) {
  const { t } = useTranslation("settingsPages");
  const query = useQueryClient();
  const id = useId();
  const { provider, models, saved } = agent;
  const isOpenCode = provider === "local-opencode";
  const active = useLLMStore(state => state.provider === provider ? state.model : undefined);
  const initial = active || saved?.model || agent.defaultModel || models[0]?.id || "";
  const [model, setModel] = useState(initial);
  const [vendor, setVendor] = useState("");
  const [effort, setEffort] = useState(saved?.model === initial ? saved.effort ?? "" : "");
  const [windowInput, setWindowInput] = useState<string>();
  const [confirm, setConfirm] = useState(false);
  const [updated, setUpdated] = useState(false);
  const [cancelled, setCancelled] = useState(false);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const current = models.find(item => item.id === model);
  const vendors = isOpenCode ? [...new Set(models.map(item => item.id.split("/")[0]))].sort() : [];
  const choices = vendor ? models.filter(item => item.id.startsWith(vendor + "/")) : models;
  const efforts = current?.efforts ?? [];
  const missingLevel = Boolean(effort && !efforts.includes(effort));
  const ready = agent.state === "ready";
  const check = useMutation({
    mutationFn: (input: AgentSelection) => {
      controller.current = new AbortController();
      return testAgent(input, controller.current.signal);
    },
    retry: false,
  });
  const change = useMutation({
    mutationFn: async (request: Change) => {
      if (request.action === "disable") {
        await disableAgent(provider);
        return null;
      }
      return saveAgent({ ...request.selection, useForWriting: request.action === "use" });
    },
    retry: false,
    onSuccess: async (result, request) => {
      setConfirm(false);
      setCancelled(false);
      setUpdated(Boolean(saved));
      const selection = request.action === "disable" ? undefined : request.selection;
      query.setQueryData<AgentDiscovery>(queryKeys.settings.localAgents, previous => previous && ({
        ...previous, agents: previous.agents.map(entry => entry.provider === provider
          ? { ...entry, saved: selection, models: entry.models.map(item =>
            item.id === selection?.model ? { ...item, contextWindow: selection.contextWindow } : item) } : entry),
      }));
      if (result?.activeSelection) {
        query.setQueryData(queryKeys.settings.llmSelection, { success: true, data: result.activeSelection });
        useLLMStore.getState().setSelection(result.activeSelection);
      }
      await Promise.all([queryKeys.settings.apiKeys, queryKeys.llm.providers, queryKeys.settings.quickSetup,
        queryKeys.settings.modelRoutes, queryKeys.settings.modelRouteConnectivity, queryKeys.onboarding.firstNovel,
      ].map(queryKey => query.invalidateQueries({ queryKey })));
    },
  });
  const busy = check.isPending || change.isPending;
  useEffect(() => {
    onWritingChange(busy);
    return () => onWritingChange(false);
  }, [busy, onWritingChange]);
  const locked = busy || refreshing;
  const tested = check.data && check.variables.model === model && check.variables.effort === (effort || undefined)
    ? check.data : undefined;
  const context = windowInput ?? String(tested?.contextWindow ?? current?.contextWindow ?? "");
  const validContext = !context || (Number.isSafeInteger(Number(context)) && Number(context) > 0 && Number(context) <= MAX_MODEL_TOKEN_LIMIT);
  const input = { provider, model, effort: effort || undefined, contextWindow: context ? Number(context) : undefined };
  const canSave = !!current && !locked && validContext && !missingLevel;
  const reset = () => {
    check.reset();
    change.reset();
    setCancelled(false);
    setConfirm(false);
  };
  const pick = (value: string) => {
    setModel(value);
    setEffort(saved?.model === value ? saved.effort ?? "" : "");
    setWindowInput(undefined);
    reset();
  };
  const success = change.variables?.action === "disable" ? t("localAgents.disabled")
    : change.variables?.action === "use" ? change.data?.initialized
      ? t("localAgents.applied", { count: change.data.initialized }) : t("localAgents.active")
      : updated ? t("localAgents.updated") : t("localAgents.added");
  const error = change.error ?? (cancelled ? null : check.error);
  const issue = agent.state === "missing" ? "install" : agent.state === "login" ? "signIn"
    : agent.state === "empty" ? "noModels" : "check";

  return (
    <div className="min-w-0 space-y-4 px-1 py-5 sm:px-3">
      {provider === "local-workbuddy" && <WorkBuddySetup state={agent.state} />}
      {!ready && provider !== "local-workbuddy" && <p className="text-sm text-muted-foreground">
        {t(`localAgents.${issue}`, { agent: LOCAL_AGENT_NAMES[provider] })}
      </p>}
      {ready && <>
        <div className="flex min-w-0 flex-wrap items-start gap-3">
          {vendors.length > 1 && <div className="min-w-0 flex-[1_1_9rem] space-y-1.5">
            <label htmlFor={id + "-vendor"} className="text-sm font-medium">{t("localAgents.vendor")}</label>
            <Select id={id + "-vendor"} size="lg" value={vendor} disabled={locked}
              onValueChange={value => {
                setVendor(value);
                if (value && !model.startsWith(value + "/")) pick(models.find(item => item.id.startsWith(value + "/"))?.id ?? "");
              }}
              options={[{ value: "", label: t("localAgents.all") }, ...vendors.map(value => ({ value, label: value }))]} />
          </div>}
          <div className="min-w-0 flex-[3_1_16rem] space-y-1.5">
            <label htmlFor={id + "-model"} className="text-sm font-medium">{t("localAgents.model")}</label>
            <SearchableSelect id={id + "-model"} value={current?.id} disabled={locked}
              options={choices.map(item => {
                const name = !isOpenCode && item.name !== item.id ? item.name + " · " + item.id : item.id;
                if (provider !== "local-workbuddy") return { value: item.id, label: name, keywords: [item.name] };
                const rate = item.creditMultiplier;
                const cost = rate == null ? t("localAgents.workBuddy.unknownRate")
                  : rate === 0 ? t("localAgents.workBuddy.zeroRate")
                  : t("localAgents.workBuddy.rate", { rate });
                return { value: item.id, label: cost + " · " + name, keywords: [item.name, cost] };
              })}
              onValueChange={pick} searchPlaceholder={t("localAgents.search")} placeholder={t("selectModel")}
              emptyText={t("localAgents.noMatches")} triggerClassName="text-base sm:text-sm" />
          </div>
          {(efforts.length > 0 || missingLevel) && <div className="min-w-0 flex-[1_1_10rem] space-y-1.5">
            <label htmlFor={id + "-effort"} className="text-sm font-medium">{t("localAgents.effort")}</label>
            <Select id={id + "-effort"} size="lg" disabled={locked} value={effort}
              placeholder={t("localAgents.auto")} onValueChange={level => { setEffort(level); reset(); }}
              options={[{ value: "", label: t("localAgents.auto") }, ...efforts.map(level =>
                ({ value: level, label: knownEffort(level) ? t(`localAgents.${level}`) : level }))]} />
          </div>}
        </div>
        {current?.detailsUnavailable ? <p role="status" className="text-sm text-warning">
          {t("localAgents.missingDetails")}
        </p> : (!current || missingLevel) && <p role="alert" className="text-sm text-warning">
          {current ? t("localAgents.missingEffort") : t("localAgents.missingModel")}
        </p>}
        <details className="group text-sm">
          <summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 rounded text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
            <ChevronDown className="size-4 group-open:rotate-180" aria-hidden />{t("localAgents.more")}
            {context && validContext && <span className="ml-1 text-xs tabular-nums">{context}</span>}
          </summary>
          <div className="mt-3 space-y-2 rounded-lg bg-muted/50 p-3">
            <label className="block font-medium" htmlFor={id + "-context"}>{t("localAgents.windowLabel")}</label>
            <Input id={id + "-context"} type="number" min={1} max={MAX_MODEL_TOKEN_LIMIT} value={context}
              disabled={locked || !current} onChange={event => { setWindowInput(event.target.value); change.reset(); }}
              aria-invalid={!validContext} placeholder={t("localAgents.detect")} className="max-w-sm text-base sm:text-sm" />
            {context && <p className="text-xs leading-5 text-muted-foreground">{t("localAgents.contextHint")}</p>}
            <p className="text-xs leading-5 text-muted-foreground">{t("localAgents.notes")}</p>
          </div>
        </details>
        {!context && current && <p className="text-xs leading-5 text-muted-foreground">
          {t("localAgents.detect")} · {t("localAgents.contextHint")}
        </p>}
        {!validContext && <p role="alert" className="text-sm text-destructive">{t("localAgents.windowInvalid")}</p>}
        <p className="flex items-start gap-2 text-xs leading-5 text-muted-foreground">
          <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden />{t("localAgents.privacy")}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {check.isPending ? <Button variant="outline" size="sm" onClick={() => {
            setCancelled(true);
            controller.current?.abort();
          }}><Loader2 className="size-4 motion-safe:animate-spin" aria-hidden />{t("localAgents.cancel")}</Button>
            : <Button variant="outline" size="sm" disabled={!canSave}
              onClick={() => { reset(); check.mutate(input); }}><PlugZap className="size-4" aria-hidden />{t("localAgents.test")}</Button>}
          <Button variant="secondary" size="sm" disabled={!canSave}
            onClick={() => change.mutate({ action: "add", selection: input })}>{saved ? t("localAgents.update") : t("localAgents.add")}</Button>
          <Button size="sm" disabled={!canSave} onClick={() => change.mutate({ action: "use", selection: input })}>
            {change.isPending ? <Loader2 className="size-4 motion-safe:animate-spin" aria-hidden /> : null}
            {change.isPending ? t("localAgents.saving") : t("localAgents.use")}
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs leading-5 text-muted-foreground">
          <span>{t("localAgents.scope")}</span>
          {!embedded && <Link className="inline-flex items-center gap-1 text-primary hover:underline" to="/settings/model-routes">
            {t("localAgents.routes")}<ArrowUpRight className="size-3.5" aria-hidden />
          </Link>}
        </div>
      </>}
      <div aria-live="polite" className="space-y-2 text-sm empty:hidden">
        {check.isPending && <p className="text-muted-foreground">{t("localAgents.testing")}</p>}
        {cancelled && !busy && <p className="text-muted-foreground">{t("localAgents.cancelled")}</p>}
        {ready && tested && <p className={cn("flex items-center gap-2", tested.structured ? "text-success" : "text-warning")}>
          {tested.structured ? <CheckCircle2 className="size-4" aria-hidden /> : <CircleAlert className="size-4 shrink-0" aria-hidden />}
          {tested.structured ? t("localAgents.passed", { seconds: (tested.elapsedMs / 1000).toFixed(1) }) : t("localAgents.partial")}
        </p>}
        {error && <p role="alert" className="break-words text-destructive">{presentErrorMessage(error)}</p>}
        {change.isSuccess && <p className="text-success">{success}</p>}
      </div>
      {saved && (confirm ? <div className="flex flex-wrap items-center gap-2 rounded-lg bg-muted p-3">
        <span className="min-w-0 flex-1 basis-60 text-sm">{t("localAgents.disableWarning")}</span>
        <Button size="sm" variant="ghost" disabled={locked} onClick={() => setConfirm(false)}>{t("localAgents.back")}</Button>
        <Button size="sm" variant="destructive" disabled={locked} onClick={() => change.mutate({ action: "disable" })}>
          {t("localAgents.confirmDisable")}
        </Button>
      </div> : <Button variant="ghost" size="sm" className="text-muted-foreground hover:text-destructive" disabled={locked}
        onClick={() => setConfirm(true)}>{t("localAgents.disable")}</Button>)}
    </div>
  );
}
