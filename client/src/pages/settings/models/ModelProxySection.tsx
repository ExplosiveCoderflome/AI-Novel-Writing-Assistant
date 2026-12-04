import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getModelProxySettings, saveModelProxySettings } from "@/api/settings";
import { queryKeys } from "@/api/queryKeys";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function ModelProxySection() {
  useUiTranslation("settingsPages");
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<string | null>(null);
  const queryKey = queryKeys.settings.modelProxy;
  const settings = useQuery({ queryKey, queryFn: getModelProxySettings });
  const saved = settings.data?.data?.proxyUrl ?? "";
  const proxyUrl = draft ?? saved;
  const save = useMutation({
    mutationFn: saveModelProxySettings,
    onSuccess: (response) => {
      queryClient.setQueryData(queryKey, response);
      setDraft(null);
    },
  });

  return (
    <section className="space-y-3 py-4" aria-labelledby="model-proxy-title">
      <div className="space-y-1">
        <h2 id="model-proxy-title" className="text-base font-medium">{uiI18n.t("modelNetworkProxy", { ns: "settingsPages" })}</h2>
        <p className="text-sm text-muted-foreground">
          {uiI18n.t("routeRemoteModelRequestsThroughALocalProxyEmptyUsesThe", { ns: "settingsPages" })}
        </p>
      </div>
      <form className="space-y-3" onSubmit={(event) => {
        event.preventDefault();
        if (proxyUrl.trim() !== saved) save.mutate(proxyUrl);
      }}>
        <div className="max-w-lg space-y-2">
          <label htmlFor="model-proxy-url" className="text-sm font-medium">{uiI18n.t("proxyAddress", { ns: "settingsPages" })}</label>
          <Input id="model-proxy-url" value={proxyUrl} maxLength={512}
            placeholder="http://127.0.0.1:7897"
            autoComplete="off" spellCheck={false} aria-describedby="model-proxy-hint"
            disabled={!settings.isSuccess || save.isPending} onChange={(event) => {
              save.reset();
              setDraft(event.target.value);
            }}
          />
          <p id="model-proxy-hint" className="text-xs text-muted-foreground">
            {uiI18n.t("supportsHttpHttpsAndSocks5AddressesKeepProviderApi", { ns: "settingsPages" })}
          </p>
        </div>
        <Button type="submit" disabled={!settings.isSuccess || save.isPending || proxyUrl.trim() === saved}>
          {save.isPending
            ? uiI18n.t("savingEllipsis", { ns: "settingsPages" })
            : uiI18n.t("saveProxySettings", { ns: "settingsPages" })}
        </Button>
      </form>
      {settings.isError && <p role="alert" className="text-sm text-destructive">
        {uiI18n.t("unableToLoadProxySettings", { ns: "settingsPages" })}
        <Button variant="ghost" size="sm" onClick={() => void settings.refetch()}>
          {uiI18n.t("retry", { ns: "settingsPages" })}
        </Button>
      </p>}
      {save.isError && <p role="alert" className="text-sm text-destructive">{save.error.message}</p>}
      {save.isSuccess && <p role="status" className="text-sm text-muted-foreground">
        {uiI18n.t("proxySettingsSavedTestFromTheProviderCard", { ns: "settingsPages" })}
      </p>}
    </section>
  );
}
