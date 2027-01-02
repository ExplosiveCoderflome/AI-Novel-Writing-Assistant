import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  minimumComparisonBriefs, recommendationOutputLimit, type AuditionRecommendations, type AuditionSuggestion,
  type AuditionTarget,
} from "@ai-novel/shared/types/novel/modelAudition";
import { recommendWritingModels } from "@/api/novel/modelAudition";
import { Button } from "@/components/ui/button";
import { presentErrorMessage, useTranslation } from "@/i18n";
import { useSettingsModal } from "@/pages/settings/settingsModalState";

export function modelLabel(target: AuditionTarget) {
  return `${target.provider} / ${target.model}`;
}

function Suggestion({ item }: { item: AuditionSuggestion }) {
  const { t } = useTranslation("directorNext");
  return (
    <div className="space-y-1 break-words">
      <p className="font-medium">{t("readerStudio.audition.recommendation.preferred", { model: modelLabel(item.preferred) })}</p>
      <p>{t("readerStudio.audition.recommendation.alternative", {
        model: modelLabel(item.alternative), limit: item.outputLimit,
      })}</p>
      <details>
        <summary className="cursor-pointer text-primary">
          {t(`readerStudio.audition.recommendation.${item.basis}`)} · {t("readerStudio.audition.recommendation.details")}
        </summary>
        <p>{t("readerStudio.audition.recommendation.votes", {
          distinct: item.distinct, wins: item.wins, losses: item.losses, ties: item.ties, neither: item.neither, mixed: item.mixed,
        })}</p>
        <p>{t("readerStudio.audition.recommendation.edits", {
          retained: item.retained, undone: item.undone, other: item.alternativeRetained, otherUndone: item.alternativeUndone,
        })}</p>
      </details>
    </div>
  );
}

export function ModelRecommendations({ novelId, plan }: { novelId: string; plan: AuditionRecommendations }) {
  const { t } = useTranslation("directorNext");
  const { openSettings } = useSettingsModal();
  const queryClient = useQueryClient();
  const key = ["model-auditions", novelId, "insights"];
  const generate = useMutation({
    mutationFn: () => recommendWritingModels(novelId, { confirmed: true, revision: plan.revision }),
    retry: false,
    onSuccess: async (data) => {
      await queryClient.cancelQueries({ queryKey: key });
      queryClient.setQueryData(key, data);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
  });
  if (!plan.tasks.length) return null;
  const ready = plan.tasks.some((item) => item.state === "ready");
  return (
    <section className="space-y-2 border-t border-border/60 pt-3">
      <h4 className="font-semibold">{t("readerStudio.audition.recommendation.title")}</h4>
      <p className="text-muted-foreground">{t("readerStudio.audition.recommendation.help", { minimum: minimumComparisonBriefs })}</p>
      {plan.stale && <p role="status">{t("readerStudio.audition.recommendation.stale")}</p>}
      <dl className="divide-y divide-border/60">
        {plan.tasks.map(({ task, state, suggestion, distinct }) => (
          <div key={task} className="space-y-1 py-2">
            <dt className="font-semibold">{t(`readerStudio.audition.task.${task}`)}</dt>
            <dd>
              {suggestion ? <Suggestion item={suggestion} /> : state !== "recommended" && (
                <p>{t(`readerStudio.audition.recommendation.${state}`, { distinct })}</p>
              )}
            </dd>
          </div>
        ))}
      </dl>
      {plan.generatedAt && <p className="text-muted-foreground">{t("readerStudio.audition.recommendation.scope")}</p>}
      {ready && (plan.planner ? (
        <>
          <p className="break-words">{t("readerStudio.audition.recommendation.review", { model: modelLabel(plan.planner) })}</p>
          <p className="text-muted-foreground">{t("readerStudio.audition.recommendation.budget", { limit: recommendationOutputLimit })}</p>
          <Button size="sm" disabled={generate.isPending} onClick={() => generate.mutate()}>
            {t(generate.isPending ? "readerStudio.audition.recommendation.pending" : "readerStudio.audition.recommendation.confirm")}
          </Button>
        </>
      ) : (
        <Button size="sm" variant="outline" onClick={() => openSettings({ tab: "routing", taskType: "planner" })}>
          {t("readerStudio.audition.recommendation.configure")}
        </Button>
      ))}
      {generate.error && <p role="alert" className="text-destructive">{presentErrorMessage(generate.error)}</p>}
    </section>
  );
}
