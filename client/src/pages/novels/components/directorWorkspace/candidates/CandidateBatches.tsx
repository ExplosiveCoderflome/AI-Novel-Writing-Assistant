import {correctionPresetLabel} from "@/lib/directorPresentation";
import type { UiMessage } from "@ai-novel/shared/types/api";
import {formatNumber,localizeMessage} from "@/i18n";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useId, useState, type CSSProperties, type ReactElement } from "react";
import { candidateAnchor } from "../../../autoDirector/candidateReview/candidateScope";
import type { CandidateStoryField } from "@ai-novel/shared/types/director/candidateReview";
import type { TitleFactorySuggestion } from "@ai-novel/shared/types/title";
import { motion, useReducedMotion } from "framer-motion";
import { ArrowRight, Check, ChevronDown, MessageCircle, RefreshCw, Wand2 } from "lucide-react";
import {
  DIRECTOR_CORRECTION_PRESETS,
  type DirectorCandidate,
  type DirectorCandidateBatch,
  type DirectorRunMode,
} from "@ai-novel/shared/types/novelDirector";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { AUTO_DIRECTOR_MOBILE_CLASSES } from "@/mobile/autoDirector";

const openingLabels = { auto_to_ready: "openingAutomatic", stage_review: "openingAssisted" } as const;

interface NovelAutoDirectorCandidateBatchesProps {
  batches: DirectorCandidateBatch[];
  discussionKey?: string;
  titlePatchFeedbacks: Record<string, string>;
  onTitlePatchFeedbackChange: (candidateId: string, value: string) => void;
  isRefiningTitle: boolean;
  isConfirming: boolean;
  isApplying: boolean;
  onApplyCandidateTitleOption: (batchId: string, candidateId: string, option: TitleFactorySuggestion) => void;
  onRefineTitle: (batchId: string, candidate: DirectorCandidate, feedback: string) => void;
  openingMode?: keyof typeof openingLabels;
  onConfirmCandidate: (candidate: DirectorCandidate, batch: DirectorCandidateBatch, mode?: DirectorRunMode) => void | Promise<void>;
}

function buildFallbackTitleOption(candidate: DirectorCandidate): TitleFactorySuggestion {
  return {
    title: candidate.workingTitle,
    clickRate: 60,
    style: "high_concept",
    angle: "当前方案书名",
    reason: "当前沿用导演候选方案的书名。",
  };
}

function resolveCandidateTitleOptions(
  candidate: DirectorCandidate,
  presentation?: { fallbackReason?: UiMessage },
): TitleFactorySuggestion[] {
  if (Array.isArray(candidate.titleOptions) && candidate.titleOptions.length > 0) {
    return candidate.titleOptions;
  }
  if (presentation) presentation.fallbackReason = {
    key: "novelAutoDirectorCandidateBatches:presentation.fallbackTitleReason",
  };
  return [buildFallbackTitleOption(candidate)];
}

interface StoryField {
  row: CandidateStoryField | "plannedDirection" | "platform" | "foundation";
  value?: string | null;
}

const fieldLabels = {
  logline: "fieldLogline", positioning: "fieldPositioning", sellingPoint: "fieldSellingPoint",
  protagonistPath: "fieldProtagonistPath", plannedDirection: "fieldPlannedDirection", coreConflict: "fieldCoreConflict",
  hookStrategy: "fieldHookStrategy", progressionLoop: "fieldProgressionLoop", endingDirection: "fieldEndingDirection",
  whyItFits: "fieldWhyItFits", platform: "fieldPlatform", foundation: "fieldFoundation",
} as const;

// Typeset the saved conflict without rewriting the candidate or clipping a sentence.
const sentenceBreaks = typeof Intl.Segmenter === "function" ? new Intl.Segmenter("zh", { granularity: "sentence" }) : null;
function conflictExcerpt(value?: string) {
  const text = value?.trim() ?? "";
  const first = sentenceBreaks?.segment(text)[Symbol.iterator]().next().value?.segment ?? text;
  return { lead: first.trimEnd(), rest: text.slice(first.length).trimStart() };
}

function StoryFields({ fields, id, hidden }: { fields: StoryField[]; id?: string; hidden?: boolean }) {
  useUiTranslation("novelAutoDirectorCandidateBatches");
  return <dl className="candidate-fields" id={id} hidden={hidden}>
    {fields.filter(field => field.value?.trim()).map(field =>
      <div key={field.row} data-field={field.row} style={{ "--candidate-field-row": field.row } as CSSProperties}>
        <dt>{uiI18n.t(fieldLabels[field.row], {ns: "novelAutoDirectorCandidateBatches"})}</dt><dd>{field.value}</dd>
      </div>
    )}
  </dl>;
}

function CandidateStoryNotes({ fields }: { fields: StoryField[] }) {
  useUiTranslation("novelAutoDirectorCandidateBatches");
  const [open, setOpen] = useState(true);
  const id = useId();
  return <section className="candidate-story-notes">
    <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
      {uiI18n.t("fullStoryNotes", {ns: "novelAutoDirectorCandidateBatches"})}<ChevronDown size={15} />
    </button>
    <StoryFields id={id} hidden={!open} fields={fields} />
  </section>;
}

function CandidatePairs({ children }: { children: ReactElement[] }) {
  useUiTranslation("novelAutoDirectorCandidateBatches");
  if (children.length < 2) return children;
  const pairs: ReactElement[] = [];
  for (let index = 0; index < children.length; index += 2) {
    pairs.push(<div className="candidate-comparison" key={children[index].key}>
      {children.slice(index, index + 2)}
    </div>);
  }
  return pairs;
}

function foundationSourceLabel(source: "user_selected" | "ai_recommended" | "market_recommended" | undefined): string {
  if (source === "user_selected") return uiI18n.t("presentation.yourChoice", {ns: "novelAutoDirectorCandidateBatches"});
  if (source === "ai_recommended") return uiI18n.t("presentation.aiSuggestion", {ns: "novelAutoDirectorCandidateBatches"});
  if (source === "market_recommended") return uiI18n.t("presentation.marketRecommendation", {ns: "novelAutoDirectorCandidateBatches"});
  return uiI18n.t("storyFoundation", {ns: "novelAutoDirectorCandidateBatches"});
}

export default function NovelAutoDirectorCandidateBatches(props: NovelAutoDirectorCandidateBatchesProps) {
  useUiTranslation("novelAutoDirectorCandidateBatches");
  const {
    batches,
    discussionKey,
    titlePatchFeedbacks,
    onTitlePatchFeedbackChange,
    isRefiningTitle,
    isConfirming,
    isApplying,
    onApplyCandidateTitleOption,
    onRefineTitle,
    openingMode,
    onConfirmCandidate,
  } = props;
  const reducedMotion = useReducedMotion();
  const alternativeMode = openingMode === "stage_review" ? "auto_to_ready" : "stage_review";

  if (batches.length === 0) {
    return (
      <div className={`py-10 text-center text-sm text-muted-foreground ${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}`}>{uiI18n.t("giveAiAStoryIdeaToGenerateTheFirst", {ns: "novelAutoDirectorCandidateBatches"})}</div>
    );
  }

  return (
    <div className="candidate-batches space-y-8">
      {batches.map((batch, batchIndex) => (
        <motion.section
          key={batch.id}
          initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: reducedMotion ? 0 : 0.18, delay: reducedMotion ? 0 : batchIndex * 0.04 }}
          className="min-w-0"
        >
          <header className="candidate-round">
            <h3 id={candidateAnchor(batch.id, "")} tabIndex={-1}><UiText namespace="novelAutoDirectorCandidateBatches" messageKey="roundDirections" values={{roundLabel: (batch.roundLabel), length: (batch.candidates.length)}} /></h3>
            {batch.refinementSummary?.trim() && <p>{batch.refinementSummary}</p>}
            {batch.presets.length > 0 && <p>{batch.presets.map(preset => {
              const meta=DIRECTOR_CORRECTION_PRESETS.find(item => item.value === preset);
              return meta ? correctionPresetLabel(meta) : null;
            }).filter(Boolean).join(" · ")}</p>}
            {batch.candidates.length > 1 && <nav aria-label={uiI18n.t("roundDirectory", {ns: "novelAutoDirectorCandidateBatches", roundLabel: uiTextValue((batch.roundLabel), "template")})}>
              {batch.candidates.map((candidate, index) => {
                const anchor = candidateAnchor(batch.id, candidate.id);
                return <button key={candidate.id} type="button" onClick={() => {
                  document.getElementById(anchor + "-title")?.focus();
                }}>{index + 1}. {candidate.workingTitle}</button>;
              })}
            </nav>}
          </header>

          <CandidatePairs>{batch.candidates.map((candidate, candidateIndex) => {
            const anchor = candidateAnchor(batch.id, candidate.id);
            const titlePresentation: {fallbackReason?:UiMessage} = {};
            const titleOptions = resolveCandidateTitleOptions(candidate,titlePresentation);
            const conflict = conflictExcerpt(candidate.coreConflict);
            const lead = conflict.lead || candidate.logline;
            const platform = candidate.recommendedWritingPlatform === "qidian_male" ? uiI18n.t("platformQidian", {ns: "novelAutoDirectorCandidateBatches"})
              : candidate.recommendedWritingPlatform === "jinjiang_female" ? uiI18n.t("platformJinjiang", {ns: "novelAutoDirectorCandidateBatches"})
              : candidate.recommendedWritingPlatform === "fanqie_free" ? uiI18n.t("platformFanqie", {ns: "novelAutoDirectorCandidateBatches"}) : "";
            return (
              <article key={candidate.id} id={anchor} className="candidate-manuscript" aria-labelledby={anchor + "-title"}>
                <header>
                  <div className="candidate-byline">
                    <span className="candidate-number"><UiText namespace="novelAutoDirectorCandidateBatches" messageKey="directionValue1Number" values={{value1: (candidateIndex + 1)}} /></span>
                    {discussionKey === anchor && <span className="candidate-discussing"><MessageCircle size={14} />{uiI18n.t("currentlyDiscussing", {ns: "novelAutoDirectorCandidateBatches"})}</span>}
                    <span className="candidate-length"><UiText namespace="novelAutoDirectorCandidateBatches" messageKey="estimatedChaptersTargetchaptercountNumber" values={{targetChapterCount: (candidate.targetChapterCount)}} /></span>
                  </div>
                  <h4 className="candidate-book-title" id={anchor + "-title"} tabIndex={-1}>{candidate.workingTitle}</h4>
                  {lead && <dl className="candidate-lead">
                    <dt>{conflict.lead ? uiI18n.t("conflictLead", {ns: "novelAutoDirectorCandidateBatches"}) : uiI18n.t("fieldLogline", {ns: "novelAutoDirectorCandidateBatches"})}</dt>
                    <dd>{lead}</dd>
                  </dl>}
                  {candidate.toneKeywords.length > 0 && <ul className="candidate-keywords" aria-label={uiI18n.t("storyKeywords", {ns: "novelAutoDirectorCandidateBatches"})}>
                    {candidate.toneKeywords.map((keyword, index) => <li key={index}>{keyword}</li>)}
                  </ul>}
                </header>
                <StoryFields fields={[
                  { row: "hookStrategy", value: candidate.hookStrategy },
                  { row: "progressionLoop", value: candidate.progressionLoop },
                ]} />

                <CandidateStoryNotes fields={[
                  { row: "plannedDirection", value: candidate.plannedDirection },
                  { row: "logline", value: conflict.lead ? candidate.logline : undefined },
                  { row: "coreConflict", value: conflict.rest },
                  { row: "sellingPoint", value: candidate.sellingPoint },
                  { row: "protagonistPath", value: candidate.protagonistPath },
                  { row: "positioning", value: candidate.positioning },
                  { row: "endingDirection", value: candidate.endingDirection },
                  { row: "whyItFits", value: candidate.whyItFits },
                  { row: "platform", value: [platform, candidate.writingPlatformReason].filter(Boolean).join(" · ") },
                  { row: "foundation", value: candidate.productionFoundation && [
                    `${candidate.productionFoundation.genre.path}（${foundationSourceLabel(candidate.productionFoundation.genre.source)}）`,
                    `${candidate.productionFoundation.primaryStoryMode.path}（${foundationSourceLabel(candidate.productionFoundation.primaryStoryMode.source)}）`,
                    candidate.productionFoundation.secondaryStoryMode &&
                      `${candidate.productionFoundation.secondaryStoryMode.path}（${foundationSourceLabel(candidate.productionFoundation.secondaryStoryMode.source)}）`,
                  ].filter(Boolean).join(" · ") },
                ]} />

                <details className="candidate-title-options group mt-4">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-sm font-medium text-foreground">
                    {uiI18n.t("adjustTitle", {ns: "novelAutoDirectorCandidateBatches"})}<ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition group-open:rotate-180" />
                  </summary>
                  <div className="mt-4 space-y-5">
                    <div>
                      <div className="text-xs font-medium text-muted-foreground">{uiI18n.t("titleOptions", {ns: "novelAutoDirectorCandidateBatches"})}</div>
                      <div className="mt-2 divide-y divide-border/45">
                        {titleOptions.map((option) => {
                          const active = option.title === candidate.workingTitle;
                          return (
                            <button
                              key={`${candidate.id}-${option.title}`}
                              type="button"
                              className={cn(
                                "flex w-full min-w-0 items-start justify-between gap-3 py-2 text-left text-sm transition",
                                active ? "text-primary" : "text-foreground hover:text-primary",
                              )}
                              onClick={() => onApplyCandidateTitleOption(batch.id, candidate.id, option)}
                            >
                              <span className="block min-w-0">
                                <span className="flex min-w-0 items-center gap-2">
                                  {active ? <Check className="h-3.5 w-3.5 shrink-0" /> : null}
                                  <span className={`break-words font-medium [overflow-wrap:anywhere] ${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}`}>
                                    {option.title}
                                  </span>
                                </span>
                                <span className={`mt-1 block line-clamp-2 text-xs leading-5 text-muted-foreground ${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}`}>
                                  {localizeMessage(titlePresentation.fallbackReason, option.reason?.trim() || option.angle || uiI18n.t("useThisTitleForTheDirection", {ns: "novelAutoDirectorCandidateBatches"}))}
                                </span>
                              </span>
                              <span className={cn("shrink-0 text-xs tabular-nums", active ? "text-primary" : "text-muted-foreground")}>
                                {formatNumber(option.clickRate)}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="max-w-xl">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                          <RefreshCw className="h-4 w-4 text-muted-foreground" />
                          {uiI18n.t("regenerateTitleOptions", {ns: "novelAutoDirectorCandidateBatches"})}</div>
                        <Input
                          className="mt-2 bg-background"
                          value={titlePatchFeedbacks[candidate.id] ?? ""}
                          onChange={(event) => onTitlePatchFeedbackChange(candidate.id, event.target.value)}
                          placeholder={uiI18n.t("forExampleACoolUrbanToneWithoutATraditional", {ns: "novelAutoDirectorCandidateBatches"})}
                        />
                        <div className="mt-2">
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            className={AUTO_DIRECTOR_MOBILE_CLASSES.fullWidthAction}
                            disabled={isApplying || isRefiningTitle || !titlePatchFeedbacks[candidate.id]?.trim()}
                            onClick={() => onRefineTitle(batch.id, candidate, titlePatchFeedbacks[candidate.id] ?? "")}
                          >
                            <Wand2 className="h-4 w-4" />
                            {isRefiningTitle ? uiI18n.t("regenerating", {ns: "novelAutoDirectorCandidateBatches"}) : uiI18n.t("regenerateTitlesWithAi", {ns: "novelAutoDirectorCandidateBatches"})}
                          </Button>
                        </div>
                      </div>

                    </div>
                  </div>
                </details>
                <footer className="candidate-decision">
                  {batch.candidates.length > 1 && <button type="button" className="text-sm text-muted-foreground hover:text-foreground"
                    onClick={() => document.getElementById(candidateAnchor(batch.id, ""))?.focus()}>{uiI18n.t("backToRound", {ns: "novelAutoDirectorCandidateBatches"})}</button>}
                  {openingMode && <Button type="button" size="sm" variant="secondary" disabled={isConfirming || isApplying}
                    onClick={() => void onConfirmCandidate(candidate, batch, alternativeMode)}>
                    {uiI18n.t(openingLabels[alternativeMode], {ns: "novelAutoDirectorCandidateBatches"})}
                  </Button>}
                  <Button type="button" size="sm" disabled={isConfirming || isApplying}
                    onClick={() => void onConfirmCandidate(candidate, batch, openingMode)}>
                    {isConfirming ? uiI18n.t("creatingProposal", {ns: "novelAutoDirectorCandidateBatches"}) : openingMode ? uiI18n.t(openingLabels[openingMode], {ns: "novelAutoDirectorCandidateBatches"}) : uiI18n.t("chooseThisDirection", {ns: "novelAutoDirectorCandidateBatches"})}<ArrowRight size={15} />
                  </Button>
                </footer>
              </article>
            );
          })}</CandidatePairs>
        </motion.section>
      ))}
    </div>
  );
}
