import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ShieldCheck, Sparkles, Trash2 } from "lucide-react";
import UiText from "@/components/i18n/LocalizedText";
import { feedbackFromResponse, i18n as uiI18n, presentErrorMessage, presentUiFeedback, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import type { NovelHumanStyleFeedbackSummary, StyleContrastPair } from "@ai-novel/shared/types/styleEngine";
import { createPersonalAuthorPreference } from "@/api/authorMemory";
import { queryKeys } from "@/api/queryKeys";
import { createAntiAiRuleFromFeedback } from "@/api/styleEngine";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";

function buildSanitizedMemoryFromFeedback(pair: StyleContrastPair): { title: string; ruleStatement: string } {
  const note = pair.note?.trim() ?? "";
  const preferred = pair.preferred.trim();
  const titleSource = note || preferred;
  const title = titleSource.length <= 24 ? titleSource : `${titleSource.slice(0, 23).trim()}…`;
  const ruleStatement = note && !preferred.includes(note)
    ? `${note}：${preferred}`
    : preferred;
  return { title, ruleStatement };
}

export function BookFeedbackRulesDrawer({
  novelId,
  summary,
  removingPattern,
  onRemove,
}: {
  novelId?: string;
  summary: NovelHumanStyleFeedbackSummary;
  removingPattern: string | null;
  onRemove: (aiPattern: string) => void;
}) {
  useUiTranslation("directorNext");
  const queryClient = useQueryClient();
  const [promotedAntiAiPatterns, setPromotedAntiAiPatterns] = useState<string[]>([]);
  const [savedMemoryPatterns, setSavedMemoryPatterns] = useState<string[]>([]);

  const promoteAntiAiMutation = useMutation({
    mutationFn: (pair: StyleContrastPair) => createAntiAiRuleFromFeedback({
      aiPattern: pair.aiPattern,
      preferred: pair.preferred,
      note: pair.note ?? undefined,
      globalBaselineEnabled: true,
    }),
    onSuccess: async (response, pair) => {
      if (!response.success) {
        throw new Error(response.error || uiI18n.t("readerStudio.preferences.antiAiRuleFailed", { ns: "directorNext" }));
      }
      setPromotedAntiAiPatterns((prev) => Array.from(new Set([...prev, pair.aiPattern])));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.styleEngine.antiAiRules }),
        queryClient.invalidateQueries({ queryKey: ["style-engine", "anti-ai-rules", "effective"] }),
      ]);
      toast.success(presentUiFeedback(feedbackFromResponse(response, { key: "directorNext:readerStudio.preferences.antiAiRuleAdded" })));
    },
    onError: (error) => {
      toast.error(error instanceof Error ? presentErrorMessage(error) : uiI18n.t("readerStudio.preferences.antiAiRuleFailed", { ns: "directorNext" }));
    },
  });

  const saveMemoryMutation = useMutation({
    mutationFn: (pair: StyleContrastPair) => {
      const { title, ruleStatement } = buildSanitizedMemoryFromFeedback(pair);
      return createPersonalAuthorPreference({
        dimension: "language",
        memoryKind: "craft",
        title,
        ruleStatement,
        source: "promoted_from_novel",
        sourceNovelId: novelId ?? null,
        sourceNovelTitle: summary.profileName ?? null,
      });
    },
    onSuccess: async (response, pair) => {
      if (!response.success) {
        throw new Error(response.error || uiI18n.t("readerStudio.preferences.runError", { ns: "directorNext" }));
      }
      setSavedMemoryPatterns((prev) => Array.from(new Set([...prev, pair.aiPattern])));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.authorMemory }),
        ...(novelId ? [queryClient.invalidateQueries({ queryKey: ["novel-v1-preferences", novelId] })] : []),
      ]);
      toast.success(uiI18n.t("readerStudio.preferences.promotedToPersonalToast", { ns: "directorNext" }));
    },
    onError: (error) => {
      toast.error(error instanceof Error ? presentErrorMessage(error) : uiI18n.t("readerStudio.preferences.runError", { ns: "directorNext" }));
    },
  });

  if (summary.contrastPairs.length === 0) {
    return null;
  }

  return (
    <section
      aria-label={uiI18n.t("proseWritingExamplesToAvoidInThisBook", {ns: "directorNext"})}
      className="space-y-2.5 rounded-lg bg-muted/30 px-4 py-3 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium text-foreground"><UiText namespace="directorNext" messageKey="proseSavedExpressionComparisons" values={{value1: (summary.profileName ? `${summary.profileName} · ` : ""), length: (summary.contrastPairs.length)}} /></span>
        <span className="text-muted-foreground">{uiI18n.t("proseFutureWritingAndFocusedRevisionsWillUseThese", {ns: "directorNext"})}</span>
      </div>
      <div className="divide-y divide-border/50">
        {summary.contrastPairs.map((pair) => {
          const addedAntiAi = promotedAntiAiPatterns.includes(pair.aiPattern);
          const savedMemory = savedMemoryPatterns.includes(pair.aiPattern);
          return (
            <div key={pair.aiPattern} className="space-y-2 py-2.5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 space-y-0.5 leading-5">
                  <p className="text-muted-foreground">
                    <span className="font-medium text-foreground/80">{uiI18n.t("proseAvoid", {ns: "directorNext"})}</span>
                    {pair.aiPattern}
                  </p>
                  <p className="text-foreground">
                    <span className="font-medium text-primary/90">{uiI18n.t("prosePrefer", {ns: "directorNext"})}</span>
                    {pair.preferred}
                  </p>
                  {pair.note ? <p className="text-muted-foreground"><UiText namespace="directorNext" messageKey="proseReason" values={{note: (pair.note)}} /></p> : null}
                </div>
                {summary.isBookOwned ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={removingPattern === pair.aiPattern}
                    aria-label={uiI18n.t("proseRemoveExample", {ns: "directorNext", aiPattern: uiTextValue((pair.aiPattern), "template")})}
                    onClick={() => onRemove(pair.aiPattern)}
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-6 gap-1 px-2 text-[11px] text-muted-foreground hover:text-foreground"
                  disabled={promoteAntiAiMutation.isPending || addedAntiAi}
                  onClick={() => promoteAntiAiMutation.mutate(pair)}
                >
                  <ShieldCheck className="size-3" aria-hidden="true" />
                  <span>
                    {addedAntiAi
                      ? uiI18n.t("readerStudio.preferences.addedToAntiAiRulesLabel", { ns: "directorNext" })
                      : uiI18n.t("readerStudio.preferences.addToAntiAiRulesAction", { ns: "directorNext" })}
                  </span>
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-6 gap-1 px-2 text-[11px] text-muted-foreground hover:text-foreground"
                  disabled={saveMemoryMutation.isPending || savedMemory}
                  onClick={() => saveMemoryMutation.mutate(pair)}
                >
                  <Sparkles className="size-3" aria-hidden="true" />
                  <span>
                    {savedMemory
                      ? uiI18n.t("readerStudio.preferences.savedToMyMemoryLabel", { ns: "directorNext" })
                      : uiI18n.t("readerStudio.preferences.saveToMyMemoryAction", { ns: "directorNext" })}
                  </span>
                </Button>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
