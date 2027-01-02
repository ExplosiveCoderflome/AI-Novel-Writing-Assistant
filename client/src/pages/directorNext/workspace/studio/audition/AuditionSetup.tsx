import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { auditionLimits, type AuditionStart, type AuditionView, type ChallengeStart } from "@ai-novel/shared/types/novel/modelAudition";
import { getAuditionInsights } from "@/api/novel/modelAudition";
import { modelLabel } from "./ModelRecommendations";
import { getAPIKeySettings } from "@/api/settings";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { useTranslation } from "@/i18n";
import { getProviderSelectionModels, isRunnableProviderConfig } from "@/lib/llmSelection";

export function AuditionSetup({ novelId, view, busy, start }: {
  novelId: string;
  view: AuditionView;
  busy: boolean;
  start: (command: AuditionStart | ChallengeStart) => void;
}) {
  const { t } = useTranslation("directorNext");
  const single = !!view.challengeOf;
  const configs = useQuery({
    queryKey: ["audition-models", view.id],
    queryFn: async () => {
      const result = await getAPIKeySettings();
      if (!result.success || !result.data) throw new Error(result.error);
      return result.data.filter(isRunnableProviderConfig).flatMap((config) =>
        getProviderSelectionModels(config).map((model) => ({
          value: JSON.stringify([config.provider, model]),
          label: `${config.displayName || config.name} · ${model}`,
          target: { provider: config.provider, model },
        })),
      );
    },
  });
  const insights = useQuery({
    queryKey: ["model-auditions", novelId, "insights"],
    queryFn: () => getAuditionInsights(novelId),
    enabled: !single && !view.reworked, retry: false,
  });
  const suggestion = !single && !view.reworked && insights.isSuccess && !insights.isFetching
    ? insights.data.recommendations?.tasks.find((row) => row.task === (view.source.task ?? "scene"))?.suggestion
    : undefined;
  const [first, setFirst] = useState("");
  const [second, setSecond] = useState("");
  const [judge, setJudge] = useState("");
  const [limit, setLimit] = useState<AuditionStart["outputLimit"]>(1024);
  const models = configs.data ?? [];
  const preferred = models.find((item) => item.target.provider === suggestion?.preferred.provider
    && item.target.model === suggestion?.preferred.model);
  const alternative = models.find((item) => item.target.provider === suggestion?.alternative.provider
    && item.target.model === suggestion?.alternative.model);
  const selected = single && !first && models.length === 1 ? models[0].value : first;
  const a = models.find((item) => item.value === selected);
  const b = models.find((item) => item.value === second);
  const reader = models.find((item) => item.value === judge);
  const count = single ? 1 : reader ? 4 : 2;
  if (configs.isError) {
    return <Button variant="outline" size="sm" onClick={() => void configs.refetch()}>{t("readerStudio.audition.reload")}</Button>;
  }
  if (configs.isPending) return <p role="status">{t("readerStudio.audition.loading")}</p>;
  if (single && !models.length) return <p>{t("readerStudio.audition.challenge.noModel")}</p>;
  if (!single && models.length < 2) {
    if (view.revisit && models.length === 1) return null;
    return <p>{t(models.length ? "readerStudio.audition.noModels" : "readerStudio.audition.challenge.noModel")}</p>;
  }

  const picker = (label: string, value: string, set: (value: string) => void, optional = false) => (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span className="font-medium">{label}</span>
      <Select aria-label={label} value={value} onValueChange={set}
        placeholder={t("readerStudio.audition.choose")} disabled={busy}
        options={optional ? [{ value: "", label: t("readerStudio.audition.noReader") }, ...models] : models}
      />
    </div>
  );
  return (
    <div className="space-y-3">
      {suggestion && preferred && alternative && (
        <div className="space-y-2 bg-muted/30 p-3">
          <p className="break-words">{t("readerStudio.audition.recommendation.pair", {
            first: modelLabel(preferred.target), second: modelLabel(alternative.target),
          })}</p>
          {first === preferred.value && second === alternative.value && limit === suggestion.outputLimit ? (
            <p role="status">{t("readerStudio.audition.recommendation.filled")}</p>
          ) : (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => {
              setFirst(preferred.value);
              setSecond(alternative.value);
              setLimit(suggestion.outputLimit);
            }}>
              {t("readerStudio.audition.recommendation.fill", { limit: suggestion.outputLimit })}
            </Button>
          )}
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        {picker(t(single ? "readerStudio.audition.challenge.writer" : "readerStudio.audition.first"), selected, setFirst)}
        {!single && picker(t("readerStudio.audition.second"), second, setSecond)}
        {!single && picker(t("readerStudio.audition.reader"), judge, setJudge, true)}
        <div className="flex flex-col gap-1.5">
          <span className="font-medium">{t("readerStudio.audition.limit")}</span>
          <Select aria-label={t("readerStudio.audition.limit")} value={String(limit)} disabled={busy}
            options={auditionLimits.map((n) => ({ value: String(n), label: String(n) }))}
            onValueChange={(value) => setLimit(auditionLimits.find((n) => String(n) === value) ?? 1024)}
          />
        </div>
      </div>
      {first && first === second && <p role="alert" className="text-destructive">{t("readerStudio.audition.distinct")}</p>}
      <p className="text-muted-foreground">{t(single ? "readerStudio.audition.challenge.disclosure" : "readerStudio.audition.disclosure")}</p>
      {reader && <p>{t("readerStudio.audition.readerDisclosure")}</p>}
      <p className="tabular-nums">{t("readerStudio.audition.budget", { requests: count, maximum: count * limit })}</p>
      <Button size="sm" disabled={busy || !a || (!single && (!b || first === second || (!!judge && !reader)))}
        onClick={() => {
          if (!a) return;
          if (single) {
            start({ action: "solve", id: view.id, version: view.version, confirmed: true, outputLimit: limit, target: a.target });
            return;
          }
          if (!b || first === second) return;
          start({
            action: "start", id: view.id, version: view.version, confirmed: true, outputLimit: limit,
            targets: [a.target, b.target], reader: reader?.target,
          });
        }}
      >{t(single ? "readerStudio.audition.challenge.start" : "readerStudio.audition.start")}</Button>
    </div>
  );
}
