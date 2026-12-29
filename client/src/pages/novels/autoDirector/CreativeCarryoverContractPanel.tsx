import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, presentErrorMessage, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import type { ReactNode } from "react";
import { Check, ChevronDown, LoaderCircle, MessageSquare } from "lucide-react";
import { Link } from "react-router-dom";
import type { BookAnalysisSectionKey } from "@ai-novel/shared/types/bookAnalysis";
import type {
  CreativeCarryoverClosenessMode,
  CreativeCarryoverContract,
} from "@ai-novel/shared/types/creativeCarryoverContract";
import { Button } from "@/components/ui/button";
import { useCarryoverSupplement } from "./useCarryoverSupplement";

export type CreativeCarryoverPanelState =
  | { kind: "idle" }
  | { kind: "loading" }
  | {
    kind: "insufficient";
    bookAnalysisId: string;
    analysisTitle: string;
    missingSectionKeys?: BookAnalysisSectionKey[];
    missingSectionTitles: string[];
    sourceVersionReadable?: boolean;
  }
  | { kind: "error"; error?: Error; message?: string; hasPrevious: boolean }
  | { kind: "ready"; contract: CreativeCarryoverContract; coverageWarning?: string | null };

interface CreativeCarryoverContractPanelProps {
  mode: "continuation" | "adaptation";
  modeLabel: string;
  referenceTitle: string;
  bookAnalysisId: string;
  closenessMode: CreativeCarryoverClosenessMode;
  onClosenessModeChange?: (mode: CreativeCarryoverClosenessMode) => void;
  state: CreativeCarryoverPanelState;
  previousContract?: CreativeCarryoverContract | null;
  onRegenerate: () => void;
  isGenerating: boolean;
  isAdopting: boolean;
}

function TraitList({ items }: { items: string[] }) {
  useUiTranslation("novelSetup");
  return (
    <ul className="space-y-3 text-sm leading-7 text-foreground">
      {items.map((item, index) => (
        <li key={index} className="flex gap-3">
          <span className="mt-3 h-1 w-1 shrink-0 rounded-full bg-muted-foreground/50" aria-hidden="true" />
          <span className="min-w-0 break-words">{item}</span>
        </li>
      ))}
    </ul>
  );
}

function PlanDetails({ title, hint, children }: {
  title: string;
  hint: string;
  children: ReactNode;
}) {
  useUiTranslation("novelSetup");
  return (
    <details className="group border-t border-border/60 py-4">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <span className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="text-sm font-medium text-foreground">{title}</span>
          <span className="text-xs text-muted-foreground">{hint}</span>
        </span>
        <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none" aria-hidden="true" />
      </summary>
      <div className="pt-4">{children}</div>
    </details>
  );
}

export default function CreativeCarryoverContractPanel({
  mode,
  modeLabel,
  referenceTitle,
  bookAnalysisId,
  closenessMode,
  onClosenessModeChange,
  state,
  previousContract,
  onRegenerate,
  isGenerating,
  isAdopting,
}: CreativeCarryoverContractPanelProps) {
  useUiTranslation("novelSetup");
  const supplement = useCarryoverSupplement(bookAnalysisId, onRegenerate);
  const contract = state.kind === "ready" ? state.contract
    : state.kind === "error" ? previousContract : null;
  const errorMessage = state.kind === "error"
    ? (state.error ? presentErrorMessage(state.error) : state.message ?? "")
    : "";
  const title = referenceTitle || contract?.documentTitle || uiI18n.t("presentation.referenceWork", {ns: "novelSetup"});
  const busy = isGenerating || isAdopting || supplement.isSupplementing;
  const canSupplementInPlace = state.kind === "insufficient"
    && (state.missingSectionKeys?.length ?? 0) > 0
    && state.sourceVersionReadable !== false;

  return (
    <section className="space-y-5" aria-label={uiI18n.t("creationCarryoverPlan", {ns: "novelSetup"})} aria-busy={busy}>
      <div>
        <div className="min-w-0 space-y-2">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="rounded bg-primary/10 px-2 py-1 font-medium text-primary">{modeLabel}</span>
          </div>
          <h2 className="break-words text-xl font-semibold leading-8 text-foreground">{title}</h2>
          <p className="max-w-2xl text-sm leading-6 text-muted-foreground">{uiI18n.t("firstThreeChaptersHint", {ns: "novelSetup"})}</p>
        </div>
        {mode === "adaptation" ? (
          <div className="mt-4 flex flex-col gap-3 rounded-xl bg-muted/35 p-3.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1.5">
              <div className="text-xs font-medium text-foreground">
                {uiI18n.t("referenceClosenessLabel", { ns: "novelSetup" })}
              </div>
              <div className="flex flex-wrap gap-2">
                {(["same_genre_skeleton", "structure_only"] as const).map((option) => {
                  const selected = closenessMode === option;
                  return (
                    <button
                      key={option}
                      type="button"
                      disabled={busy}
                      onClick={() => onClosenessModeChange?.(option)}
                      className={selected
                        ? "rounded-lg border border-primary bg-primary/10 px-3 py-1.5 text-left text-xs font-medium text-primary transition"
                        : "rounded-lg bg-background/80 px-3 py-1.5 text-left text-xs text-muted-foreground transition hover:bg-background hover:text-foreground disabled:opacity-50"}
                    >
                      <div>{uiI18n.t(`referenceCloseness_${option}`, { ns: "novelSetup" })}</div>
                      <div className="mt-0.5 text-[11px] font-normal text-muted-foreground">
                        {uiI18n.t(`referenceClosenessDesc_${option}`, { ns: "novelSetup" })}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
            {bookAnalysisId ? (
              <Button asChild size="sm" variant="ghost" className="self-start text-xs text-primary sm:self-center">
                <Link to={`/novels/opening-chat?referenceBookAnalysisId=${encodeURIComponent(bookAnalysisId)}&closeness=${closenessMode}`}>
                  <MessageSquare className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                  {uiI18n.t("referenceSwitchToChatGuide", { ns: "novelSetup" })}
                </Link>
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>

      <div role="status" aria-live="polite" className="text-sm leading-6 text-muted-foreground">
        {isGenerating || state.kind === "loading" ? (
          <span className="inline-flex items-center gap-2">
            <LoaderCircle className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
            {contract ? uiI18n.t("generatingNewPlan", {ns: "novelSetup"}) : uiI18n.t("organizingPlanFromAnalysis", {ns: "novelSetup"})}
          </span>
        ) : isAdopting ? uiI18n.t("savingAdoptedPlan", {ns: "novelSetup"}) : contract?.adopted ? (
          <span className="inline-flex items-center gap-2 text-success">
            <Check className="h-4 w-4" aria-hidden="true" />
            {uiI18n.t("adoptedContinueSetup", {ns: "novelSetup"})}</span>
        ) : contract ? uiI18n.t("planReadyToAdopt", {ns: "novelSetup"}) : null}
      </div>

      {state.kind === "insufficient" ? (
        <div className="space-y-3 rounded-lg bg-warning/10 px-4 py-3 text-sm leading-6">
          <p className="font-medium text-foreground"><UiText namespace="novelSetup" messageKey="bookAnalysisMissing" values={{value1: (state.missingSectionTitles.join("、"))}} /></p>
          <p className="text-muted-foreground"><UiText namespace="novelSetup" messageKey="completeTheseFindingsSoAiCanPrepareAReliable" values={{title: (title)}} /></p>
          {supplement.isSupplementing ? (
            <div className="space-y-1 text-xs text-muted-foreground">
              <p className="inline-flex items-center gap-2 text-foreground">
                <LoaderCircle className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                <UiText namespace="novelSetup" messageKey="supplementProgressHint" values={{percent: supplement.progress}} />
              </p>
              {supplement.currentLabel ? (
                <p><UiText namespace="novelSetup" messageKey="supplementCurrentItem" values={{label: supplement.currentLabel}} /></p>
              ) : null}
            </div>
          ) : null}
          {supplement.error ? (
            <p role="alert" className="text-xs text-destructive">{supplement.error}</p>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            {canSupplementInPlace ? (
              <Button
                type="button"
                size="sm"
                disabled={busy}
                onClick={() => void supplement.startSupplement(state.bookAnalysisId, state.missingSectionKeys ?? [])}
              >
                {supplement.isSupplementing
                  ? uiI18n.t("supplementingMissingSections", { ns: "novelSetup" })
                  : uiI18n.t("supplementMissingSectionsNow", { ns: "novelSetup" })}
              </Button>
            ) : null}
            <Button type="button" size="sm" variant={canSupplementInPlace ? "ghost" : "secondary"} asChild>
              <Link to={`/book-analysis?analysisId=${encodeURIComponent(state.bookAnalysisId)}`}>
                {canSupplementInPlace
                  ? uiI18n.t("openBookAnalysisPage", { ns: "novelSetup" })
                  : uiI18n.t("completeTheBookAnalysis", { ns: "novelSetup" })}
              </Link>
            </Button>
          </div>
        </div>
      ) : null}

      {state.kind === "ready" && state.coverageWarning ? (
        <div className="flex flex-col gap-2 rounded-lg bg-warning/10 px-4 py-3 text-xs leading-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="font-medium text-foreground">{uiI18n.t("coverageWarningTitle", { ns: "novelSetup" })}</p>
            <p className="mt-0.5 text-muted-foreground">{state.coverageWarning}</p>
          </div>
          {bookAnalysisId ? (
            <Button type="button" size="sm" variant="ghost" className="self-start sm:shrink-0" asChild>
              <Link to={`/book-analysis?analysisId=${encodeURIComponent(bookAnalysisId)}`}>
                {uiI18n.t("createTargetedBookAnalysis", { ns: "novelSetup" })}
              </Link>
            </Button>
          ) : null}
        </div>
      ) : null}

      {state.kind === "error" ? (
        <div role="alert" className="flex flex-col gap-3 rounded-lg bg-warning/10 px-4 py-3 text-sm leading-6 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="font-medium text-foreground">{errorMessage}</p>
            <p className="text-muted-foreground">
              {contract ? uiI18n.t("useTheSavedPlanBelowOrTryGeneratingAgain", {ns: "novelSetup"}) : uiI18n.t("yourReferenceWorkIsRetainedTryGeneratingThePlan", {ns: "novelSetup"})}
            </p>
          </div>
          <Button type="button" size="sm" variant="secondary" className="self-start sm:shrink-0" onClick={onRegenerate} disabled={busy}>
            {isGenerating ? uiI18n.t("retrying", {ns: "novelSetup"}) : uiI18n.t("retryGeneration", {ns: "novelSetup"})}
          </Button>
        </div>
      ) : null}

      {contract ? (
        <div>
          <div className="grid gap-8 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] lg:gap-10">
            <div className="min-w-0">
              <h3 className="text-base font-semibold text-foreground">{uiI18n.t("planForTheFirstThreeChapters", {ns: "novelSetup"})}</h3>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">{uiI18n.t("openingDirectionAdoptItToLetAiContinuePlanning", {ns: "novelSetup"})}</p>
              <ol className="mt-4 divide-y divide-border/60">
                {contract.openingChapters.slice().sort((a, b) => a.chapterNumber - b.chapterNumber).map((item) => (
                  <li key={item.chapterNumber} className="grid grid-cols-[2.5rem_minmax(0,1fr)] gap-3 py-4 first:pt-0">
                    <span className="pt-0.5 text-xl font-medium tabular-nums text-primary" aria-label={uiI18n.t("chapter", {ns: "novelSetup", chapterNumber: uiTextValue((item.chapterNumber), "template")})}>
                      {String(item.chapterNumber).padStart(2, "0")}
                    </span>
                    <p className="break-words text-sm leading-7 text-foreground">{item.direction}</p>
                  </li>
                ))}
              </ol>
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-semibold text-foreground">{uiI18n.t("creativeDirectionForThisNovel", {ns: "novelSetup"})}</h3>
              <p className="mb-4 mt-1 text-xs leading-5 text-muted-foreground">{uiI18n.t("applyTheReferenceWorkSStrengthsToYourStory", {ns: "novelSetup"})}</p>
              <TraitList items={contract.bookRealization.slice(0, 3)} />
              {contract.bookRealization.length > 3 ? (
                <div className="mt-4">
<PlanDetails title={uiI18n.t("viewOtherCreativeDirections", {ns: "novelSetup"})} hint={uiI18n.t("presentation.additionalItems", {ns: "novelSetup", quantity: contract.bookRealization.length - 3})}>
                    <TraitList items={contract.bookRealization.slice(3)} />
                  </PlanDetails>
                </div>
              ) : null}
              <div className="mt-4">
<PlanDetails title={uiI18n.t("whatDefinesTheOriginalWork", {ns: "novelSetup"})} hint={uiI18n.t("presentation.referenceTraits", {ns: "novelSetup", quantity: contract.sourceTraits.length})}>
                  <TraitList items={contract.sourceTraits} />
                </PlanDetails>
              </div>
            </div>
          </div>

          {contract.mode === "continuation" && contract.continuationFocus ? (
<PlanDetails title={uiI18n.t("whatTheContinuationNeedsToCarryForward", {ns: "novelSetup"})} hint={uiI18n.t("presentation.continuationScope", {ns: "novelSetup", states: contract.continuationFocus.finalCharacterStates.length, threads: contract.continuationFocus.unfinishedThreads.length})}>
              <div className="grid gap-6 md:grid-cols-2">
                <div>
                  <h3 className="mb-3 text-sm font-medium text-foreground">{uiI18n.t("characterStatesAtTheOriginalEnding", {ns: "novelSetup"})}</h3>
                  <TraitList items={contract.continuationFocus.finalCharacterStates} />
                </div>
                <div>
                  <h3 className="mb-3 text-sm font-medium text-foreground">{uiI18n.t("unfinishedStorylines", {ns: "novelSetup"})}</h3>
                  <TraitList items={contract.continuationFocus.unfinishedThreads} />
                </div>
              </div>
            </PlanDetails>
          ) : null}
          {contract.mode === "adaptation" && contract.adaptationFocus ? (
            <PlanDetails title={uiI18n.t("howToTurnItIntoAnIndependentNovel", {ns: "novelSetup"})} hint={uiI18n.t("presentation.hooksConflictsAndPayoffPacing", {ns: "novelSetup"})}>
              {contract.adaptationFocus.targetGenreCue ? (
                <div className="mb-3 text-xs text-muted-foreground">
                  <span className="font-medium text-foreground">{uiI18n.t("referenceTargetGenreCue", { ns: "novelSetup" })}</span>
                  <span>{contract.adaptationFocus.targetGenreCue}</span>
                </div>
              ) : null}
              <p className="mb-5 max-w-3xl text-sm leading-7 text-foreground">{contract.adaptationFocus.conversionPlan}</p>
              {contract.adaptationFocus.mainlineSkeleton?.length ? (
                <div className="mb-5">
                  <h3 className="mb-2.5 text-sm font-medium text-foreground">{uiI18n.t("referenceMainlineSkeleton", { ns: "novelSetup" })}</h3>
                  <TraitList items={contract.adaptationFocus.mainlineSkeleton} />
                </div>
              ) : null}
              <div className="grid gap-6 md:grid-cols-3">
                <div>
                  <h3 className="mb-3 text-sm font-medium text-foreground">{uiI18n.t("hooksThatDrawReadersIn", {ns: "novelSetup"})}</h3>
                  <TraitList items={contract.adaptationFocus.hooks} />
                </div>
                <div>
                  <h3 className="mb-3 text-sm font-medium text-foreground">{uiI18n.t("conflictsThatSustainTheStory", {ns: "novelSetup"})}</h3>
                  <TraitList items={contract.adaptationFocus.conflictLoops} />
                </div>
                <div>
                  <h3 className="mb-3 text-sm font-medium text-foreground">{uiI18n.t("payoffsAndRewardPacing", {ns: "novelSetup"})}</h3>
                  <TraitList items={contract.adaptationFocus.payoffRhythm} />
                </div>
              </div>
            </PlanDetails>
          ) : null}
          <p className="pt-2 text-xs leading-5 text-muted-foreground"><UiText namespace="novelSetup" messageKey="sourceVersionV" values={{documentVersionNumber: (contract.documentVersionNumber), title: (title)}} /></p>
        </div>
      ) : null}
    </section>
  );
}
