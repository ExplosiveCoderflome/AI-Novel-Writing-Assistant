import { useEffect, useId, useState, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Briefcase, Check, ChevronDown, Cloud, CodeXml, Laptop, Loader2, RefreshCw, SquareTerminal } from "lucide-react";
import { LOCAL_AGENT_NAMES, isLocalAgent, type AgentDiscovery, type LocalAgentId } from "@ai-novel/shared/types/localAgents";
import { discoverAgents } from "@/api/localAgents";
import { queryKeys } from "@/api/queryKeys";
import { Button } from "@/components/ui/button";
import { useTranslation } from "@/i18n";
import { useLLMStore } from "@/store/llmStore";
import { cn } from "@/lib/utils";
import AgentForm from "./AgentForm";

export default function ModelSources({ children, embedded }: { children: ReactNode; embedded: boolean }) {
  const { t } = useTranslation("settingsPages");
  const location = useLocation();
  const provider = useLLMStore(state => state.provider);
  const [local, setLocal] = useState(() => location.hash !== "#settings-provider-section" &&
    (location.hash === "#local-agents" || !provider || provider === "ollama" || isLocalAgent(provider)));
  useEffect(() => {
    if (location.hash === "#local-agents") setLocal(true);
    if (location.hash === "#settings-provider-section") setLocal(false);
  }, [location.hash]);
  return (
    <div className="min-w-0 space-y-5">
      <div role="group" aria-label={t("localAgents.sources")}
        className="inline-flex max-w-full flex-wrap gap-1 rounded-lg bg-muted p-1">
        {([true, false] as const).map(isAgent => {
          const Icon = isAgent ? Laptop : Cloud;
          return <Button key={String(isAgent)} type="button" variant="ghost" size="sm" aria-pressed={local === isAgent}
            className={cn("h-8 gap-2 px-3 text-muted-foreground", local === isAgent && "bg-background text-foreground hover:bg-background")}
            onClick={() => setLocal(isAgent)}>
            <Icon className="size-4" aria-hidden />
            {isAgent ? t("localAgents.title") : t("localAgents.api")}
          </Button>;
        })}
      </div>
      {local ? <AgentPanel embedded={embedded} /> : children}
    </div>
  );
}

function AgentPanel({ embedded }: { embedded: boolean }) {
  const { t } = useTranslation("settingsPages");
  const client = useQueryClient();
  const provider = useLLMStore(state => state.provider);
  const activeModel = useLLMStore(state => state.model);
  const [chosen, choose] = useState<LocalAgentId | null>();
  const id = useId();
  const scan = useQuery({
    queryKey: queryKeys.settings.localAgents, queryFn: ({ signal }) => discoverAgents(signal),
    staleTime: 60_000, refetchOnWindowFocus: false, retry: false,
  });
  const agents = scan.data?.agents ?? [];
  const selected = chosen === null ? null : chosen ?? agents.find(agent => provider === agent.provider)?.provider
    ?? agents.find(agent => agent.state === "ready")?.provider ?? agents[0]?.provider;
  const [writing, setWriting] = useState(false);
  const busy = scan.isFetching || writing;
  const refresh = async () => {
    const result = await scan.refetch();
    if (result.isSuccess) {
      await Promise.all([queryKeys.settings.apiKeys, queryKeys.llm.providers].map(queryKey =>
        client.invalidateQueries({ queryKey })));
    }
  };

  return (
    <section id={embedded ? undefined : "local-agents"} aria-busy={scan.isFetching} className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-base font-semibold">{t("localAgents.heading")}</h2>
          <p className="text-sm text-muted-foreground">{t("localAgents.description")}</p>
        </div>
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={refresh} title={t("localAgents.scanHint")}>
          <RefreshCw className={cn("size-4", scan.isFetching && "motion-safe:animate-spin")} aria-hidden />{t("localAgents.refresh")}
        </Button>
      </div>
      {scan.isLoading && <p className="flex items-center gap-2 py-6 text-sm text-muted-foreground" role="status">
        <Loader2 className="size-4 motion-safe:animate-spin" aria-hidden />{t("localAgents.scanning")}
      </p>}
      {scan.isError && <p role="alert" className="text-sm text-destructive">{t("localAgents.scanFailed")}</p>}
      {scan.data && !scan.data.available && <p role="status" className="rounded-lg bg-muted p-4 text-sm">{t("localAgents.localOnly")}</p>}
      <div className="min-w-0 divide-y divide-border">
        {agents.map(agent => {
          const active = selected === agent.provider;
          const current = provider === agent.provider && !!agent.saved && !!activeModel;
          const status = agent.state === "ready" ? t("localAgents.ready", { count: agent.models.length })
            : t(`localAgents.${agent.state}`);
          const Icon = agent.provider === "local-codex" ? SquareTerminal : agent.provider === "local-workbuddy" ? Briefcase : CodeXml;
          const ready = agent.state === "ready";
          const target = id + agent.provider;
          return <div key={agent.provider} className="py-1">
            <button type="button" className={cn(
              "group flex w-full min-w-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-lg p-3 text-left outline-none transition-colors hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring",
              active && "bg-primary/5 text-foreground hover:bg-primary/10",
            )} aria-expanded={active} aria-controls={target} disabled={busy} onClick={() => choose(active ? null : agent.provider)}>
              <span className={cn("grid size-10 shrink-0 place-items-center rounded-xl bg-muted text-muted-foreground",
                active && "bg-primary text-primary-foreground")}><Icon className="size-5" aria-hidden /></span>
              <span className="min-w-0 flex-1 basis-36">
                <span className="flex flex-wrap items-baseline gap-x-2">
                  <span className="text-sm font-semibold">{LOCAL_AGENT_NAMES[agent.provider]}</span>
                  {agent.version && <span className="font-mono text-xs text-muted-foreground">v{agent.version}</span>}
                </span>
                {agent.saved && <span className="mt-0.5 block truncate text-xs text-muted-foreground" title={current ? activeModel : agent.saved.model}>{current ? activeModel : agent.saved.model}</span>}
              </span>
              {agent.saved && <span className="flex items-center gap-1 text-xs font-medium text-primary">
                <Check className="size-3.5" aria-hidden />{current ? t("localAgents.selected") : t("localAgents.enabled")}
              </span>}
              <span className={cn("flex items-center gap-2 text-xs text-muted-foreground", ready && "text-success",
                !ready && agent.state !== "missing" && "text-warning")}>
                <span className="size-1.5 rounded-full bg-current" aria-hidden />
                {status}
              </span>
              <ChevronDown className={cn("size-4 text-muted-foreground transition-transform", active && "rotate-180")} aria-hidden />
            </button>
            <div id={target} hidden={!active}>
              {active && <AgentForm key={agent.provider + agent.state} agent={agent} refreshing={scan.isFetching || scan.isError}
                onWritingChange={setWriting} embedded={embedded} />}
            </div>
          </div>;
        })}
      </div>
    </section>
  );
}

export type DiscoveredAgent = AgentDiscovery["agents"][number];
