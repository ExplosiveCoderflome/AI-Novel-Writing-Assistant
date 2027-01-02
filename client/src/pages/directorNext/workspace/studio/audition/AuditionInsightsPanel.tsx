import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { AuditionBill, AuditionTaskSummary } from "@ai-novel/shared/types/novel/modelAudition";
import { getAuditionInsights } from "@/api/novel/modelAudition";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { presentErrorMessage, useTranslation } from "@/i18n";
import { ModelRecommendations } from "./ModelRecommendations";
import { useSettingsModal } from "@/pages/settings/settingsModalState";

function TaskReport({ row }: { row: AuditionTaskSummary }) {
  const { t, i18n } = useTranslation("directorNext");
  const { cost } = row;
  function formatBill({ currency, micros }: AuditionBill) {
    return (micros / 1_000_000).toLocaleString(i18n.language, {
      style: "currency", currency, currencyDisplay: "code", maximumFractionDigits: 6,
    });
  }
  return (
    <div className="space-y-2 tabular-nums">
      <p className="font-medium">
        {row.valid && row.firstChapter != null && row.lastChapter != null ? t("readerStudio.audition.scope", {
          from: row.firstChapter, to: row.lastChapter, distinct: row.distinct, valid: row.valid,
        }) : t("readerStudio.audition.noVotes")}
      </p>
      {row.models.length > 0 && (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-right text-sm">
              <thead className="text-muted-foreground">
                <tr>
                  <th scope="col" className="text-left font-medium">{t("readerStudio.audition.model")}</th>
                  {(["wins", "ties", "losses", "neither", "used", "undoneCount"] as const).map((key) => (
                    <th key={key} scope="col" className="whitespace-nowrap py-2 pl-3 font-medium">{t(`readerStudio.audition.${key}`)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {row.models.map((model) => (
                  <tr key={JSON.stringify([model.provider, model.model])} className="border-t border-border/60">
                    <th scope="row" className="min-w-36 break-all py-2 text-left font-medium">
                      {model.model}<span className="block text-xs font-normal text-muted-foreground">{model.provider}</span>
                    </th>
                    {(["wins", "ties", "losses", "neither", "adopted", "undone"] as const).map((key) => (
                      <td key={key} className="pl-3">{model[key]}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>{t("readerStudio.audition.usesHint")}</p>
        </>
      )}
      {row.valid > 0 && <p>{t("readerStudio.audition.limitations")}</p>}
      {!!row.unavailable && <p role="status">{t("readerStudio.audition.missingReceipts", { count: row.unavailable })}</p>}
      <p className="text-muted-foreground">{t("readerStudio.audition.excluded", {
        waiting: row.waiting, skipped: row.skipped, amended: row.amended, failed: row.failed,
      })}</p>
      {cost.finished > 0 && (
        <details>
          <summary className="cursor-pointer font-medium">{t("readerStudio.audition.costTitle")}</summary>
          <p>{t("readerStudio.audition.usage", {
            finished: cost.finished, tokens: cost.tokens.toLocaleString(i18n.language), unknown: cost.unknownUsage,
          })}</p>
          <p>{t("readerStudio.audition.editTime", { timed: cost.timed, minutes: cost.minutes, bills: cost.bills })}</p>
          {Object.entries(cost.totals).map(([currency, micros]) => (
            <p key={currency}>{formatBill({ currency: currency as AuditionBill["currency"], micros })}</p>
          ))}
          <p>{cost.perRetained
            ? t("readerStudio.audition.perRetained", { money: formatBill(cost.perRetained) })
            : t("readerStudio.audition.noAverage")}</p>
        </details>
      )}
    </div>
  );
}

export function AuditionInsightsPanel({ novelId }: { novelId: string }) {
  const { t } = useTranslation("directorNext");
  const { openSettings } = useSettingsModal();
  const [open, setOpen] = useState(false);
  const [task, setTask] = useState("");
  const summary = useQuery({
    queryKey: ["model-auditions", novelId, "insights"],
    queryFn: () => getAuditionInsights(novelId), enabled: open, retry: false,
  });
  const { tasks = [], reworked = 0 } = summary.data ?? {};
  const row = tasks.find((item) => item.task === task) ?? tasks[0];
  return (
    <div className="space-y-2">
      <Button size="sm" variant="ghost" className="h-auto px-0 py-1 text-primary" aria-expanded={open} onClick={() => setOpen(!open)}>
        {t(open ? "readerStudio.audition.insightsClose" : "readerStudio.audition.insights")}
      </Button>
      {open && (
        <div className="space-y-3 bg-muted/30 p-3">
          {summary.error ? (
            <div role="alert">{presentErrorMessage(summary.error)}
              <Button size="sm" variant="outline" onClick={() => void summary.refetch()}>{t("readerStudio.audition.reload")}</Button>
            </div>
          ) : summary.isPending ? <p role="status">{t("readerStudio.audition.loading")}</p> : (
            <>
              {tasks.length > 1 && row && (
                <Select aria-label={t("readerStudio.audition.taskLabel")} value={row.task} onValueChange={setTask}
                  options={tasks.map((item) => ({ value: item.task, label: t(`readerStudio.audition.task.${item.task}`) }))} />
              )}
              {tasks.length === 1 && <h4 className="font-semibold">{t(`readerStudio.audition.task.${tasks[0].task}`)}</h4>}
              {row && <TaskReport key={row.task} row={row} />}
              {reworked > 0 && <p className="text-muted-foreground">{t("readerStudio.audition.reworkCount", { count: reworked })}</p>}
              {summary.data?.recommendations && (
                <ModelRecommendations novelId={novelId} plan={summary.data.recommendations} />
              )}
              {!!row?.valid && (
                <Button size="sm" variant="outline" onClick={() => openSettings({ tab: "routing", taskType: "writer" })}>
                  {t("readerStudio.audition.settings")}
                </Button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
