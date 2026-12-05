import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { InvocationHistorySettings } from "@ai-novel/shared/types/llmUsage";
import { apiClient } from "@/api/client";
import { Button } from "@/components/ui/button";

export function InvocationHistorySection() {
  useUiTranslation("settingsPages");
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<InvocationHistorySettings>();
  const queryKey = ["invocation-history-settings"];
  const query = useQuery({ queryKey, queryFn: async () => (await apiClient.get<{ data: InvocationHistorySettings }>("/settings/llm-history")).data.data });
  const save = useMutation({ mutationFn: (value: InvocationHistorySettings) => apiClient.put("/settings/llm-history", value),
    onSuccess: () => { setDraft(undefined); void queryClient.invalidateQueries({ queryKey }); } });
  const value = draft ?? query.data;
  return <section className="space-y-3 border-t border-border/60 pt-5">
    <h2 className="font-semibold">{uiI18n.t("aiPromptAndResponseHistory", {ns: "settingsPages"})}</h2>
    <p className="text-sm text-muted-foreground">{uiI18n.t("saveWritingMessagesAndModelResponsesForTheNovel", {ns: "settingsPages"})}</p>
    {value ? <form className="flex flex-wrap items-end gap-4 text-sm" onSubmit={event => { event.preventDefault(); save.mutate(value); }}>
      <label className="flex items-center gap-2 py-2"><input type="checkbox" checked={value.enabled} onChange={event => setDraft({ ...value, enabled: event.target.checked })} />{uiI18n.t("savePromptsAndResponses", {ns: "settingsPages"})}</label>
      <label className="space-y-1"><span className="block text-xs text-muted-foreground">{uiI18n.t("retentionDays", {ns: "settingsPages"})}</span><input className="w-24 rounded-md border border-input bg-background p-2" type="number" required min={1} max={365} value={value.retentionDays} onChange={event => setDraft({ ...value, retentionDays: event.target.valueAsNumber })} /></label>
      <label className="space-y-1"><span className="block text-xs text-muted-foreground">{uiI18n.t("compressedStorageLimitMb", {ns: "settingsPages"})}</span><input className="w-28 rounded-md border border-input bg-background p-2" type="number" required min={1} max={4096} value={value.maxMb} onChange={event => setDraft({ ...value, maxMb: event.target.valueAsNumber })} /></label>
      <Button type="submit" disabled={save.isPending}>{uiI18n.t("saveHistorySettings", {ns: "settingsPages"})}</Button>
    </form> : query.isPending ? <p className="text-sm">{uiI18n.t("loadingSettings", {ns: "settingsPages"})}</p> : null}
    <p className="text-xs text-muted-foreground">{uiI18n.t("expiredOrOverLimitHistoryIsCleanedEveryMinutes", {ns: "settingsPages"})}</p>
    {save.isSuccess ? <p role="status" className="text-sm">{uiI18n.t("historySettingsSaved", {ns: "settingsPages"})}</p> : null}
    {query.isError || save.isError ? <p role="alert" className="text-sm text-destructive">{uiI18n.t("unableToLoadOrSaveHistorySettingsTryAgain", {ns: "settingsPages"})}</p> : null}
  </section>;
}
