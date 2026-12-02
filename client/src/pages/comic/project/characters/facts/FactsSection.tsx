import { formatNumber } from "@/i18n";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BookMarked, Trash2 } from "lucide-react";
import { deleteComicFact, listComicFacts, type ComicFact } from "@/api/comic";
import { toast } from "@/components/ui/toast";

const FACT_CATEGORY_BADGE: Record<
  string,
  { label: string; className: string }
> = {
  completed: { get label(){return uiI18n.t("presentation.occurred", {ns: "comicCharacters"});}, className: "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-700 dark:bg-sky-900/20 dark:text-sky-300" },
  revealed: { get label(){return uiI18n.t("presentation.firstAppearance", {ns: "comicCharacters"});}, className: "border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-700 dark:bg-violet-900/20 dark:text-violet-300" },
  state_changed: { get label(){return uiI18n.t("presentation.stateChange", {ns: "comicCharacters"});}, className: "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-700 dark:bg-amber-900/20 dark:text-amber-300" },
};

export function FactsSection({ projectId }: { projectId: string }) {
  useUiTranslation("comicCharacters");
  const queryClient = useQueryClient();

  const { data: facts = [], isLoading } = useQuery({
    queryKey: ["comic", "facts", projectId],
    queryFn: () => listComicFacts(projectId),
  });

  const deleteMut = useMutation({
    mutationFn: (factId: string) => deleteComicFact(factId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["comic", "facts", projectId] });
    },
    onError: (e) => toast.error(String(e)),
  });

  const grouped = facts.reduce<Record<number, ComicFact[]>>((acc, fact) => {
    if (!acc[fact.episodeOrder]) acc[fact.episodeOrder] = [];
    acc[fact.episodeOrder].push(fact);
    return acc;
  }, {});
  const sortedOrders = Object.keys(grouped).map(Number).sort((a, b) => a - b);

  return (
    <div className="border-t px-4 py-4">
      <div className="mb-3 flex items-center gap-2">
        <BookMarked className="h-4 w-4 text-muted-foreground" />
        <p className="text-sm font-medium">{uiI18n.t("crossEpisodeFacts", {ns: "comicCharacters"})}</p>
        <span className="rounded border bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">{formatNumber(facts.length)}</span>
      </div>
      <p className="mb-3 text-xs text-muted-foreground">{uiI18n.t("factsAreExtractedAfterGeneratingPanelScriptsToKeep", {ns: "comicCharacters"})}</p>

      {isLoading && <div className="text-xs text-muted-foreground">{uiI18n.t("loading", {ns: "comicCharacters"})}</div>}

      {!isLoading && facts.length === 0 && (
        <div className="rounded-md border border-dashed bg-muted/30 px-3 py-4 text-center text-xs text-muted-foreground">{uiI18n.t("noFactsYetGenerateAPanelScriptForAt", {ns: "comicCharacters"})}</div>
      )}

      <div className="space-y-3">
        {sortedOrders.map((order) => (
          <div key={order}>
            <div className="mb-1.5 text-[11px] font-semibold text-muted-foreground"><UiText namespace="comicCharacters" messageKey="episode" values={{order: formatNumber(order)}} /></div>
            <div className="space-y-1">
              {grouped[order].map((fact) => {
                const badge = FACT_CATEGORY_BADGE[fact.category] ?? {
                  label: fact.category,
                  className: "border-border bg-muted text-muted-foreground",
                };
                return (
                  <div
                    key={fact.id}
                    className="flex items-start gap-2 rounded-md border bg-background px-2.5 py-1.5 text-xs"
                  >
                    <span className={`mt-0.5 shrink-0 rounded border px-1.5 py-0.5 text-[10px] leading-none ${badge.className}`}>
                      {badge.label}
                    </span>
                    <span className="flex-1 leading-relaxed text-muted-foreground">{fact.text}</span>
                    <button
                      type="button"
                      title={uiI18n.t("deleteThisEntry", {ns: "comicCharacters"})}
                      disabled={deleteMut.isPending}
                      className="ml-1 mt-0.5 shrink-0 rounded p-0.5 text-muted-foreground/40 hover:bg-destructive/10 hover:text-destructive"
                      onClick={() => deleteMut.mutate(fact.id)}
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
