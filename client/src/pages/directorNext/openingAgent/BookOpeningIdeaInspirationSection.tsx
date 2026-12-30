import type { DirectorIdeaInspiration } from "@ai-novel/shared/types/novelDirector";
import { ArrowRight, PenLine, RefreshCw, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";

interface BookOpeningIdeaInspirationSectionProps {
  starterSparks: string[];
  ideas: DirectorIdeaInspiration[];
  isGenerating: boolean;
  error: string | null;
  contextSummary?: string;
  disabled: boolean;
  onGenerate: () => void;
  onSelectAndSend: (text: string) => void;
  onFillDraft: (text: string) => void;
}

export function BookOpeningIdeaInspirationSection({
  starterSparks,
  ideas,
  isGenerating,
  error,
  contextSummary,
  disabled,
  onGenerate,
  onSelectAndSend,
  onFillDraft,
}: BookOpeningIdeaInspirationSectionProps) {
  useUiTranslation("directorNext");

  const hasIdeas = ideas.length > 0;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs font-medium text-muted-foreground">
          {hasIdeas
            ? uiI18n.t("bookOpeningIdeaInspireHeading", { ns: "directorNext" })
            : uiI18n.t("bookOpeningSparkHeading", { ns: "directorNext" })}
        </div>
        <Button
          type="button"
          size="sm"
          variant={hasIdeas ? "ghost" : "outline"}
          disabled={isGenerating || disabled}
          onClick={onGenerate}
          className="h-8 gap-1.5 text-xs"
        >
          {isGenerating ? (
            <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : hasIdeas ? (
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <Sparkles className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
          )}
          <span>
            {isGenerating
              ? uiI18n.t("bookOpeningIdeaInspireLoading", { ns: "directorNext" })
              : hasIdeas
                ? uiI18n.t("bookOpeningIdeaInspireRefresh", { ns: "directorNext" })
                : uiI18n.t("bookOpeningIdeaInspireCta", { ns: "directorNext" })}
          </span>
        </Button>
      </div>

      {contextSummary ? (
        <div className="text-xs text-muted-foreground">
          {uiI18n.t("bookOpeningIdeaInspireContextBadge", {
            ns: "directorNext",
            summary: contextSummary,
          })}
        </div>
      ) : null}

      {error ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/35 bg-destructive/5 px-3.5 py-2.5 text-xs text-destructive">
          <span>{error}</span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={isGenerating || disabled}
            onClick={onGenerate}
            className="h-7 text-xs"
          >
            {uiI18n.t("bookOpeningIdeaInspireRetry", { ns: "directorNext" })}
          </Button>
        </div>
      ) : null}

      {isGenerating && !hasIdeas ? (
        <div className="space-y-2.5" aria-busy="true">
          {Array.from({ length: 5 }).map((_, index) => (
            <div
              key={index}
              className="rounded-xl border border-border/60 bg-card/70 p-3.5 animate-pulse"
            >
              <div className="flex items-center gap-2">
                <div className="h-4 w-20 rounded-full bg-muted" />
                <div className="h-3 w-28 rounded bg-muted/70" />
              </div>
              <div className="mt-2.5 space-y-1.5">
                <div className="h-3.5 w-full rounded bg-muted" />
                <div className="h-3.5 w-4/5 rounded bg-muted/80" />
              </div>
            </div>
          ))}
        </div>
      ) : hasIdeas ? (
        <div className="space-y-2.5">
          {ideas.map((idea) => (
            <div
              key={`${idea.angle}-${idea.text}`}
              className="group rounded-xl border border-border/75 bg-card/85 transition hover:border-primary/45 hover:bg-card"
            >
              <button
                type="button"
                disabled={disabled}
                onClick={() => onSelectAndSend(idea.text)}
                className="block w-full px-4 pt-3.5 pb-2.5 text-left disabled:opacity-50"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
                    {idea.angle}
                  </span>
                  {idea.tags.length > 0 ? (
                    <span className="truncate text-xs text-muted-foreground">
                      {idea.tags.join(" · ")}
                    </span>
                  ) : null}
                </div>
                <p className="mt-2 text-sm leading-6 text-foreground">
                  {idea.text}
                </p>
              </button>
              <div className="flex items-center justify-end gap-2 border-t border-border/45 px-3 py-1.5">
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onFillDraft(idea.text)}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground transition hover:bg-muted/60 hover:text-foreground disabled:opacity-50"
                >
                  <PenLine className="h-3 w-3" aria-hidden="true" />
                  <span>{uiI18n.t("bookOpeningIdeaInspireFillDraft", { ns: "directorNext" })}</span>
                </button>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onSelectAndSend(idea.text)}
                  className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium text-primary transition hover:bg-primary/10 disabled:opacity-50"
                >
                  <span>{uiI18n.t("bookOpeningIdeaInspireSendDirect", { ns: "directorNext" })}</span>
                  <ArrowRight className="h-3 w-3" aria-hidden="true" />
                </button>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="grid gap-2">
          {starterSparks.map(spark => (
            <div
              key={spark}
              className="group flex flex-col rounded-lg border border-border/60 bg-card/70 transition-colors hover:border-primary/40 hover:bg-card"
            >
              <button
                type="button"
                disabled={disabled}
                onClick={() => onFillDraft(spark)}
                className="block w-full px-4 pt-3 pb-2 text-left text-sm leading-6 text-foreground disabled:opacity-50"
              >
                {spark}
              </button>
              <div className="flex items-center justify-end gap-2 px-3 pb-2">
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onFillDraft(spark)}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground disabled:opacity-50"
                >
                  <PenLine className="h-3 w-3" aria-hidden="true" />
                  <span>{uiI18n.t("bookOpeningSparkFillHint", { ns: "directorNext" })}</span>
                </button>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onSelectAndSend(spark)}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium text-primary transition-colors hover:bg-primary/10 disabled:opacity-50"
                >
                  <span>{uiI18n.t("bookOpeningIdeaInspireSendDirect", { ns: "directorNext" })}</span>
                  <ArrowRight className="h-3 w-3" aria-hidden="true" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
