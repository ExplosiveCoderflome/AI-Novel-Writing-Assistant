import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import type { TitleFactorySuggestion } from "@ai-novel/shared/types/title";
import { BookmarkPlus, Check, Copy, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getTitleStyleLabel } from "../titleStudio.shared";

interface TitleSuggestionListProps {
  suggestions: TitleFactorySuggestion[];
  selectedTitle?: string;
  primaryActionLabel?: string;
  primaryActionKind?: "copy" | "custom";
  onPrimaryAction?: (suggestion: TitleFactorySuggestion) => void;
  onCopy?: (suggestion: TitleFactorySuggestion) => void;
  onSave?: (suggestion: TitleFactorySuggestion) => void;
  savingTitle?: string;
  emptyMessage?: string;
  layout?: "list" | "grid";
}

const DIRECTION_PREVIEW_KEYS = [
  "presentation.conflictHook",
  "presentation.suspense",
  "presentation.highConcept",
  "presentation.narrative",
] as const;

export default function TitleSuggestionList({
  suggestions,
  selectedTitle = "",
  primaryActionLabel = uiI18n.t("presentation.copyTitle", { ns: "titles" }),
  primaryActionKind = "copy",
  onPrimaryAction,
  onCopy,
  onSave,
  savingTitle = "",
  emptyMessage = uiI18n.t("presentation.noTitlesGeneratedYet", { ns: "titles" }),
  layout = "list",
}: TitleSuggestionListProps) {
  useUiTranslation("titles");

  if (suggestions.length === 0) {
    if (layout === "grid") {
      return (
        <div className="flex flex-1 flex-col items-center justify-center rounded-lg border border-dashed border-border/80 bg-muted/[0.12] px-6 py-12 text-center">
          <div className="flex h-10 w-10 items-center justify-center rounded-md bg-primary/10 text-primary">
            <Sparkles className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="mt-3.5 text-sm font-semibold text-foreground">
            {uiI18n.t("yourFirstTitleIdeasWillAppearHere", { ns: "titles" })}
          </div>
          <p className="mt-1.5 max-w-md text-sm leading-6 text-muted-foreground">{emptyMessage}</p>
          <div className="mt-5 flex flex-col items-center gap-2">
            <span className="text-xs text-muted-foreground">
              {uiI18n.t("coverageHint", { ns: "titles" })}
            </span>
            <div className="flex flex-wrap justify-center gap-1.5">
              {DIRECTION_PREVIEW_KEYS.map((key) => (
                <span
                  key={key}
                  className="rounded-md bg-background px-2.5 py-1 text-xs font-medium text-muted-foreground ring-1 ring-border/60"
                >
                  {uiI18n.t(key, { ns: "titles" })}
                </span>
              ))}
            </div>
          </div>
        </div>
      );
    }
    return (
      <div className="py-10 text-center text-sm text-muted-foreground">
        {emptyMessage}
      </div>
    );
  }

  return (
    <div className={layout === "grid" ? "grid gap-3 xl:grid-cols-2" : "divide-y divide-border/55"}>
      {suggestions.map((suggestion) => {
        const isSelected = selectedTitle === suggestion.title;
        const showSecondaryCopy = Boolean(onCopy && primaryActionKind !== "copy");
        const metadata = [
          getTitleStyleLabel(suggestion.style),
          suggestion.angle,
          isSelected ? uiI18n.t("presentation.selected", { ns: "titles" }) : null,
        ].filter((item): item is string => Boolean(item));
        const actions = (
          <div className="flex flex-wrap items-center gap-1.5">
            {onPrimaryAction ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="h-8 gap-1.5 bg-primary/10 px-3 text-xs font-medium text-primary hover:bg-primary/15"
                onClick={() => onPrimaryAction(suggestion)}
              >
                {primaryActionKind === "copy" ? <Copy className="h-3.5 w-3.5" aria-hidden="true" /> : null}
                {primaryActionLabel}
              </Button>
            ) : null}
            {showSecondaryCopy ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-8 gap-1.5 px-2.5 text-xs text-muted-foreground hover:text-foreground"
                onClick={() => onCopy?.(suggestion)}
              >
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                {uiI18n.t("copy", { ns: "titles" })}
              </Button>
            ) : null}
            {onSave ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-8 gap-1.5 px-2.5 text-xs text-muted-foreground hover:text-foreground"
                disabled={savingTitle === suggestion.title}
                onClick={() => onSave(suggestion)}
              >
                {savingTitle === suggestion.title ? (
                  <>
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    {uiI18n.t("saving", { ns: "titles" })}
                  </>
                ) : (
                  <>
                    <BookmarkPlus className="h-3.5 w-3.5" aria-hidden="true" />
                    {uiI18n.t("saveToLibrary", { ns: "titles" })}
                  </>
                )}
              </Button>
            ) : null}
          </div>
        );

        if (layout === "grid") {
          return (
            <article
              key={suggestion.title}
              className={`flex flex-col rounded-lg border p-4 transition-colors ${
                isSelected
                  ? "border-primary/40 bg-primary/[0.04] shadow-[inset_3px_0_0_hsl(var(--primary))]"
                  : "border-border/60 bg-card hover:border-border hover:bg-muted/[0.14]"
              }`}
            >
              <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
                <div className="flex flex-wrap gap-x-2 gap-y-1">
                  {metadata.map((item) => <span key={`${suggestion.title}-${item}`}>{item}</span>)}
                </div>
                <span className="shrink-0 rounded-md bg-muted/60 px-2 py-0.5 font-medium tabular-nums text-foreground">
                  <UiText namespace="titles" messageKey="potential2" values={{ clickRate: suggestion.clickRate }} />
                </span>
              </div>
              <h3 className="mt-3 text-lg font-semibold leading-7 tracking-normal text-foreground">
                {suggestion.title}
              </h3>
              {suggestion.reason ? (
                <p className="mt-1.5 line-clamp-3 text-sm leading-6 text-muted-foreground">{suggestion.reason}</p>
              ) : null}
              <div className="mt-auto pt-4">{actions}</div>
            </article>
          );
        }

        return (
          <div
            key={suggestion.title}
            className={`group py-4 transition-colors ${
              isSelected ? "rounded-lg bg-primary/[0.045] px-4" : "px-2 hover:bg-muted/[0.18]"
            }`}
          >
            <div className="grid gap-3 lg:grid-cols-[64px_minmax(0,1fr)_auto] lg:items-start">
              <div className="text-xs leading-5 text-muted-foreground">
                <div className="font-medium text-foreground">{uiI18n.t("estimate", { ns: "titles" })}</div>
                <div className="text-lg font-semibold tabular-nums text-foreground">{suggestion.clickRate}</div>
              </div>

              <div className="min-w-0 space-y-2">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                  {metadata.map((item) => (
                    <span key={`${suggestion.title}-${item}`}>{item}</span>
                  ))}
                </div>
                <div className="text-lg font-semibold tracking-normal text-foreground">{suggestion.title}</div>
                {suggestion.reason ? (
                  <div className="max-w-3xl text-sm leading-6 text-muted-foreground">{suggestion.reason}</div>
                ) : null}
              </div>

              <div className="lg:justify-self-end">{actions}</div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
