import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { ProviderResolutionSummary } from "@ai-novel/shared/types/llmUsage";
import { apiClient } from "@/api/client";
import { ResolutionDetails } from "@/components/liveExecution/usage/ResolutionDetails";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { useTranslation } from "@/i18n";

function publicLabel(value: string) {
  return /^[a-z0-9][a-z0-9_.:/-]{0,159}$/i.test(value) && !value.includes("://") && !/^(sk-|bearer)/i.test(value)
    ? value : undefined;
}

// Never copy request options, a provider form, or an unfiltered server response.
function copyableSummary(summary: ProviderResolutionSummary) {
  const { host, protocol, authMode, reasoningEnabled, reasoningEffort, source, cachedAt, route } = summary.resolutionDiagnostics;
  return JSON.stringify({
    provider: publicLabel(summary.provider), model: publicLabel(summary.model),
    host, protocol, authMode, reasoningEnabled, reasoningEffort, source, cachedAt, route,
    savedMatches: summary.savedMatches,
  }, null, 2);
}

export function ProviderResolution({ provider }: { provider: string }) {
  const { t } = useTranslation("settingsPages");
  const [open, setOpen] = useState(false);
  const query = useQuery({
    queryKey: ["provider-resolution", provider],
    enabled: open,
    retry: false,
    refetchOnWindowFocus: false,
    gcTime: 0,
    queryFn: async () => {
      const response = await apiClient.get<{ data: ProviderResolutionSummary }>(
        `/settings/model-compat/${encodeURIComponent(provider)}/resolution`,
      );
      return response.data.data;
    },
  });
  async function copy(data: ProviderResolutionSummary) {
    try {
      await navigator.clipboard.writeText(copyableSummary(data));
      toast.success(t("modelManagement.resolution.copied"));
    } catch {
      toast.error(t("modelManagement.resolution.copyFailed"));
    }
  }

  const data = query.data;
  return (
    <details className="space-y-2 text-xs" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer py-1 font-medium">{t("modelManagement.resolution.title")}</summary>
      {open ? (
        <>
          <p className="text-muted-foreground">{t("modelManagement.resolution.scope")}</p>
          {query.isFetching ? <p role="status">{t("modelManagement.resolution.loading")}</p>
            : query.isError || !data ? <p role="alert">{t("modelManagement.resolution.unavailable")}</p>
              : (
                <>
                  <p className="break-words font-medium">{data.provider} · {data.model}</p>
                  <ResolutionDetails value={data.resolutionDiagnostics} />
                  <p className={data.savedMatches === false ? "text-destructive" : "text-muted-foreground"}>
                    {t(data.savedMatches === null ? "modelManagement.resolution.noSaved"
                      : data.savedMatches ? "modelManagement.resolution.same" : "modelManagement.resolution.different")}
                  </p>
                </>
              )}
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" disabled={query.isFetching} onClick={() => void query.refetch()}>
              {t("modelManagement.resolution.refresh")}
            </Button>
            {data && !query.isError && !query.isFetching ? (
              <Button type="button" variant="ghost" size="sm" onClick={() => void copy(data)}>
                {t("modelManagement.resolution.copy")}
              </Button>
            ) : null}
          </div>
        </>
      ) : null}
    </details>
  );
}
