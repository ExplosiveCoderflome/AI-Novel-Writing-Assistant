import { WritingLanguageField } from "@/components/creation/WritingLanguageField";
import type { WritingLanguage } from "@ai-novel/shared/types/novel";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type {
  DirectorIdeaConstellationOption,
  DirectorIdeaConstellationSelection,
  DirectorIdeaInspiration,
} from "@ai-novel/shared/types/novelDirector";
import type { NovelResourceRecommendationSource } from "@ai-novel/shared/types/novelResourceRecommendation";
import { motion, useReducedMotion } from "framer-motion";
import { ArrowRight, Layers3, MessageSquareText, Route, Sparkles, X } from "lucide-react";
import { Link } from "react-router-dom";
import { flattenGenreTreeOptions, type GenreTreeNode } from "@/api/genre";
import { flattenStoryModeTreeOptions, type StoryModeTreeNode } from "@/api/storyMode";
import { Button } from "@/components/ui/button";
import { useCreationSetup } from "@/components/onboarding/CreationSetupContext";
import NovelAutoDirectorIdeaInspirationPanel from "../components/NovelAutoDirectorIdeaInspirationPanel";
import OnboardingTip from "@/components/onboarding/OnboardingTip";
import StoryModeProfileDetails from "@/components/storyModes/StoryModeProfileDetails";
import CreationFoundationPickerDialog from "./CreationFoundationPickerDialog";
import StoryConstellationDialog from "./ideaConstellation/StoryConstellationDialog";
import type { FoundationConstellationOption } from "./ideaConstellation/ideaConstellationState";

interface StageIdeaProps {
  referenceContext?: ReactNode;
  writingLanguage: WritingLanguage;
  onWritingLanguageChange: (value: WritingLanguage) => void;
  idea: string;
  onIdeaChange: (value: string) => void;
  ideaInspirations: DirectorIdeaInspiration[];
  isGeneratingIdeaInspirations: boolean;
  onGenerateIdeaInspirations: () => void;
  ideaConstellationOptions: DirectorIdeaConstellationOption[];
  isGeneratingIdeaConstellationOptions: boolean;
  isComposingIdeaConstellation: boolean;
  onGenerateIdeaConstellationOptions: () => void;
  onComposeIdeaConstellation: (selected: DirectorIdeaConstellationSelection[]) => Promise<string>;
  onContinue: () => void;
  onQuickGenerate: () => void;
  generationDisabledReasons: string[];
  needsCarryoverAdoption?: boolean;
  onRetryVersions?: () => void;
  canContinue: boolean;
  isGenerating: boolean;
  genreTree: GenreTreeNode[];
  storyModeTree: StoryModeTreeNode[];
  selectedGenreId: string;
  selectedGenreLabel: string;
  selectedGenreSource?: NovelResourceRecommendationSource;
  selectedStoryModeId: string;
  selectedStoryModeLabel: string;
  selectedStoryModeSource?: NovelResourceRecommendationSource;
  genreLoading: boolean;
  genreError: boolean;
  storyModeLoading: boolean;
  storyModeError: boolean;
  isUpdatingFoundation: boolean;
  onRetryGenres: () => void;
  onRetryStoryModes: () => void;
  onFoundationChange: (patch: Partial<{
    genreId: string;
    primaryStoryModeId: string;
  }>) => Promise<boolean>;
}

function sourceLabel(source: NovelResourceRecommendationSource | undefined): string | null {
  if (source === "user_selected") return uiI18n.t("presentation.yourChoice", {ns: "novelSetup"});
  if (source === "ai_recommended") return uiI18n.t("presentation.aiMatch", {ns: "novelSetup"});
  if (source === "market_recommended") return uiI18n.t("presentation.radarRecommendation", {ns: "novelSetup"});
  return null;
}

function buildFoundationCloudOptions(
  options: Array<{ id: string; name: string; level: number; description?: string | null }>,
  selectedId: string,
  fallbackHint: string,
): FoundationConstellationOption[] {
  const nestedOptions = options.filter((option) => option.level > 0);
  const preferred = nestedOptions.length >= 3 ? nestedOptions : options;
  const selected = options.find((option) => option.id === selectedId);
  const available = selected && !preferred.some((option) => option.id === selected.id)
    ? [...preferred, selected]
    : preferred;
  return available.map((option) => ({
    id: option.id,
    label: option.name,
    hint: option.description?.trim() || fallbackHint,
  }));
}

export default function StageIdea({
  referenceContext,
  writingLanguage,
  onWritingLanguageChange,
  idea,
  onIdeaChange,
  ideaInspirations,
  isGeneratingIdeaInspirations,
  onGenerateIdeaInspirations,
  ideaConstellationOptions,
  isGeneratingIdeaConstellationOptions,
  isComposingIdeaConstellation,
  onGenerateIdeaConstellationOptions,
  onComposeIdeaConstellation,
  onContinue,
  onQuickGenerate,
  generationDisabledReasons,
  needsCarryoverAdoption = false,
  onRetryVersions,
  canContinue,
  isGenerating,
  genreTree,
  storyModeTree,
  selectedGenreId,
  selectedGenreLabel,
  selectedGenreSource,
  selectedStoryModeId,
  selectedStoryModeLabel,
  selectedStoryModeSource,
  genreLoading,
  genreError,
  storyModeLoading,
  storyModeError,
  isUpdatingFoundation,
  onRetryGenres,
  onRetryStoryModes,
  onFoundationChange,
}: StageIdeaProps) {
  useUiTranslation("novelSetup");
  const reducedMotion = useReducedMotion();
  const { requireCreationSetup } = useCreationSetup();
  const [showInspirations, setShowInspirations] = useState(false);
  const [constellationDialogOpen, setConstellationDialogOpen] = useState(false);
  const [genreDialogOpen, setGenreDialogOpen] = useState(false);
  const [storyModeDialogOpen, setStoryModeDialogOpen] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const typingTimersRef = useRef<number[]>([]);
  const constellationGenreOptions = useMemo(
    () => buildFoundationCloudOptions(
      flattenGenreTreeOptions(genreTree),
      selectedGenreId,
      uiI18n.t("presentation.thisGenreGuidesTheWorldCharactersAndMainConflicts", {ns: "novelSetup"}),
    ),
    [genreTree, selectedGenreId, uiI18n.resolvedLanguage],
  );
  const constellationStoryModeOptions = useMemo(
    () => buildFoundationCloudOptions(
      flattenStoryModeTreeOptions(storyModeTree),
      selectedStoryModeId,
      uiI18n.t("presentation.thisProgressionModeShapesHowTheStoryKeepsReaders", {ns: "novelSetup"}),
    ),
    [selectedStoryModeId, storyModeTree, uiI18n.resolvedLanguage],
  );

  useEffect(() => () => {
    typingTimersRef.current.forEach((timer) => window.clearTimeout(timer));
  }, []);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) {
      return;
    }
    textarea.style.height = "auto";
    textarea.style.height = `${Math.max(156, textarea.scrollHeight)}px`;
  }, [idea]);

  const fillIdea = (text: string) => {
    typingTimersRef.current.forEach((timer) => window.clearTimeout(timer));
    typingTimersRef.current = [];
    setShowInspirations(false);
    if (reducedMotion) {
      onIdeaChange(text);
      return;
    }
    onIdeaChange("");
    const steps = 12;
    for (let step = 1; step <= steps; step += 1) {
      const timer = window.setTimeout(() => {
        const end = Math.ceil((text.length * step) / steps);
        onIdeaChange(text.slice(0, end));
      }, step * 18);
      typingTimersRef.current.push(timer);
    }
  };

  const useIdeaInspiration = (text: string) => {
    if (idea.trim()) {
      const confirmed = window.confirm(uiI18n.t("presentation.replaceTheExistingStartingIdeaWithThisInspiration", {ns: "novelSetup"}));
      if (!confirmed) return;
    }
    fillIdea(text);
  };

  const useConstellationIdea = (text: string) => {
    fillIdea(text);
    window.requestAnimationFrame(() => textareaRef.current?.focus());
  };

  const handleOpenConstellation = () => {
    if (ideaConstellationOptions.length === 0 && !isGeneratingIdeaConstellationOptions) {
      if (!requireCreationSetup()) return;
      onGenerateIdeaConstellationOptions();
    }
    setConstellationDialogOpen(true);
  };

  const handleShowInspirations = () => {
    if (ideaInspirations.length === 0 && !isGeneratingIdeaInspirations) {
      if (!requireCreationSetup()) return;
      onGenerateIdeaInspirations();
    }
    setShowInspirations(true);
  };

  const visibleGuidanceReasons = generationDisabledReasons.filter(
    (reason) => !(reason === "请返回第 1 步填写单书构想。" && !idea.trim()),
  );

  return (
    <section className="mx-auto flex w-full max-w-4xl flex-1 flex-col items-center justify-center px-1 py-4 sm:py-6">
      <motion.div
        initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: reducedMotion ? 0 : 0.2 }}
        className="w-full text-center"
      >
        <h1 className="text-3xl font-semibold tracking-normal text-foreground sm:text-[32px]">{uiI18n.t("startYourNovelWithOneSentence", {ns: "novelSetup"})}</h1>
        <p className="mt-2.5 text-sm leading-6 text-muted-foreground sm:text-base">{uiI18n.t("describeTheStoryYouWantToReadAiWill", {ns: "novelSetup"})}</p>
      </motion.div>

      <div className="mt-5 w-full empty:hidden">
        <OnboardingTip
          storageKey="auto-director-idea"
          title={uiI18n.t("yourIdeaCanBeASingleSentence", {ns: "novelSetup"})}
          description={uiI18n.t("describeAProtagonistSituationOrConflictLetAiChoose", {ns: "novelSetup"})}
          next={uiI18n.t("presentation.aiGeneratesTwoDistinctNovelDirections", {ns: "novelSetup"})}
        />
      </div>

      {referenceContext ? <div className="mt-5 w-full text-left">{referenceContext}</div> : null}

      <motion.div
        initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: reducedMotion ? 0 : 0.22, delay: reducedMotion ? 0 : 0.08 }}
        className="mt-7 w-full rounded-2xl border border-border/80 bg-card p-4 shadow-[0_8px_28px_rgba(15,23,42,0.04)] transition focus-within:border-primary/45 focus-within:ring-2 focus-within:ring-primary/15 sm:p-5"
      >
        <textarea
          ref={textareaRef}
          className="min-h-[156px] w-full resize-none bg-transparent px-1 py-1 text-base leading-7 text-foreground outline-none placeholder:text-muted-foreground/60 sm:text-lg sm:leading-8"
          value={idea}
          onChange={(event) => onIdeaChange(event.target.value)}
          placeholder={uiI18n.t("eGAnOrdinaryCollegeStudentStumblesIntoA", {ns: "novelSetup"})}
        />
        <div className="px-1 pb-3 text-left text-xs text-muted-foreground">{uiI18n.t("yourDraftIsSavedOnThisDeviceSoYou", {ns: "novelSetup"})}</div>
        <div className="border-t border-border/60 pt-3">
          <div className="mb-2 text-xs font-medium text-muted-foreground">{uiI18n.t("creativePreferencesOptional", {ns: "novelSetup"})}</div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <div className="flex min-w-0 flex-1 items-center rounded-md bg-background/65 ring-1 ring-border/70">
              <button
                type="button"
                className="flex min-w-0 flex-1 items-center gap-2 px-3 py-2 text-left text-sm transition hover:bg-muted/45 disabled:opacity-50"
                onClick={() => setGenreDialogOpen(true)}
                disabled={isGenerating || isUpdatingFoundation}
              >
                <Layers3 className="h-4 w-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">
                  {selectedGenreLabel || uiI18n.t("genreChosenByAi", {ns: "novelSetup"})}
                </span>
                {sourceLabel(selectedGenreSource) ? (
                  <span className="shrink-0 text-[11px] text-muted-foreground">{sourceLabel(selectedGenreSource)}</span>
                ) : null}
              </button>
              {selectedGenreId ? (
                <button
                  type="button"
                  className="mr-1 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition hover:bg-muted hover:text-foreground"
                  aria-label={uiI18n.t("clearGenre", {ns: "novelSetup"})}
                  disabled={isGenerating || isUpdatingFoundation}
                  onClick={() => void onFoundationChange({ genreId: "" })}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              ) : null}
            </div>

            <div className="flex min-w-0 flex-1 items-center rounded-md bg-background/65 ring-1 ring-border/70">
              <button
                type="button"
                className="flex min-w-0 flex-1 items-center gap-2 px-3 py-2 text-left text-sm transition hover:bg-muted/45 disabled:opacity-50"
                onClick={() => setStoryModeDialogOpen(true)}
                disabled={isGenerating || isUpdatingFoundation}
              >
                <Route className="h-4 w-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">
                  {selectedStoryModeLabel || uiI18n.t("progressionModeChosenByAi", {ns: "novelSetup"})}
                </span>
                {sourceLabel(selectedStoryModeSource) ? (
                  <span className="shrink-0 text-[11px] text-muted-foreground">{sourceLabel(selectedStoryModeSource)}</span>
                ) : null}
              </button>
              {selectedStoryModeId ? (
                <button
                  type="button"
                  className="mr-1 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition hover:bg-muted hover:text-foreground"
                  aria-label={uiI18n.t("clearProgressionMode", {ns: "novelSetup"})}
                  disabled={isGenerating || isUpdatingFoundation}
                  onClick={() => void onFoundationChange({ primaryStoryModeId: "" })}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              ) : null}
            </div>

            <WritingLanguageField
              variant="pill"
              value={writingLanguage}
              onChange={onWritingLanguageChange}
            />
          </div>
          {(genreError || storyModeError) ? (
            <div className="mt-2 text-xs text-muted-foreground">{uiI18n.t("someOptionsCouldNotBeLoadedLetAiChoose", {ns: "novelSetup"})}</div>
          ) : null}
        </div>
        <div className="flex flex-col gap-3 pt-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              asChild
              size="sm"
              variant="outline"
            >
              <Link to="/novels/opening-chat">
                <MessageSquareText className="h-4 w-4" />
                {uiI18n.t("openConversationalBookGuide", {ns: "novelSetup"})}
              </Link>
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={handleOpenConstellation}
              disabled={isGenerating || isComposingIdeaConstellation}
            >
              <Sparkles className="h-4 w-4" />
              {uiI18n.t("openStoryConstellation", {ns: "novelSetup"})}</Button>
            <button
              type="button"
              className="px-1.5 py-1 text-sm text-muted-foreground transition hover:text-foreground disabled:opacity-50"
              onClick={handleShowInspirations}
              disabled={isGeneratingIdeaInspirations}
            >
              {isGeneratingIdeaInspirations ? uiI18n.t("preparingIdeas", {ns: "novelSetup"}) : uiI18n.t("suggestAFewIdeas", {ns: "novelSetup"})}
            </button>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
            <button
              type="button"
              className="px-1.5 py-1 text-sm text-muted-foreground transition hover:text-foreground disabled:opacity-50"
              onClick={onQuickGenerate}
              disabled={generationDisabledReasons.length > 0 && !(needsCarryoverAdoption && generationDisabledReasons.length === 1)}
              aria-describedby={visibleGuidanceReasons.length ? "quick-generation-guidance" : undefined}
            >
              {isGenerating
                ? uiI18n.t("generatingStatus_51d362", { ns: "novelSetup" })
                : needsCarryoverAdoption && generationDisabledReasons.length === 1
                  ? uiI18n.t("reviewAndAdoptCreationPlan", { ns: "novelSetup" })
                  : uiI18n.t("generateDirectionsWithDefaultSettings", { ns: "novelSetup" })}
            </button>
            <Button type="button" onClick={onContinue} disabled={!canContinue}>
              {uiI18n.t("refineTheSetup", {ns: "novelSetup"})}<ArrowRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
        {visibleGuidanceReasons.length > 0 && (
          <div id="quick-generation-guidance" role="status" className="mt-3 space-y-1 text-sm leading-6 text-muted-foreground">
            {visibleGuidanceReasons.map((reason) => <p key={reason}>{reason}</p>)}
            {onRetryVersions && <Button type="button" variant="outline" size="sm" onClick={onRetryVersions}>{uiI18n.t("retryDirectorVersion", {ns: "novelSetup"})}</Button>}
          </div>
        )}
      </motion.div>

      {showInspirations && (ideaInspirations.length > 0 || isGeneratingIdeaInspirations) ? (
        <motion.div
          initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: reducedMotion ? 0 : 0.18 }}
          className="w-full"
        >
          <NovelAutoDirectorIdeaInspirationPanel
            ideas={ideaInspirations}
            isGenerating={isGeneratingIdeaInspirations}
            onGenerate={onGenerateIdeaInspirations}
            onUseIdea={useIdeaInspiration}
          />
        </motion.div>
      ) : null}

      <StoryConstellationDialog
        open={constellationDialogOpen}
        onOpenChange={setConstellationDialogOpen}
        options={ideaConstellationOptions}
        genreOptions={constellationGenreOptions}
        storyModeOptions={constellationStoryModeOptions}
        selectedGenreId={selectedGenreId}
        selectedStoryModeId={selectedStoryModeId}
        isUpdatingFoundation={isUpdatingFoundation}
        isGenerating={isGeneratingIdeaConstellationOptions}
        isComposing={isComposingIdeaConstellation}
        onGenerate={onGenerateIdeaConstellationOptions}
        onSelectGenre={(genreId) => onFoundationChange({ genreId })}
        onSelectStoryMode={(primaryStoryModeId) => onFoundationChange({ primaryStoryModeId })}
        onCompose={onComposeIdeaConstellation}
        onUseIdea={useConstellationIdea}
      />

      <CreationFoundationPickerDialog
        open={genreDialogOpen}
        onOpenChange={setGenreDialogOpen}
        title={uiI18n.t("chooseAGenre", {ns: "novelSetup"})}
        description={uiI18n.t("thisGuidesTheCreativeDirectionWorldCharactersAndPlot", {ns: "novelSetup"})}
        treeTitle={uiI18n.t("presentation.genreCatalog", {ns: "novelSetup"})}
        nodes={genreTree}
        selectedId={selectedGenreId}
        autoLabel={uiI18n.t("presentation.letAiChooseAGenre", {ns: "novelSetup"})}
        emptyLabel={uiI18n.t("presentation.theGenreLibraryIsEmptyLetAiChooseTo", {ns: "novelSetup"})}
        loading={genreLoading}
        error={genreError}
        applying={isUpdatingFoundation}
        onRetry={onRetryGenres}
        onApply={(genreId) => onFoundationChange({ genreId })}
      />

      <CreationFoundationPickerDialog
        open={storyModeDialogOpen}
        onOpenChange={setStoryModeDialogOpen}
        title={uiI18n.t("chooseTheMainProgressionMode", {ns: "novelSetup"})}
        description={uiI18n.t("chooseWhatKeepsTheStoryMovingAndEngagingAi", {ns: "novelSetup"})}
        treeTitle={uiI18n.t("presentation.progressionModeCatalog", {ns: "novelSetup"})}
        nodes={storyModeTree}
        selectedId={selectedStoryModeId}
        autoLabel={uiI18n.t("presentation.letAiChooseAProgressionMode", {ns: "novelSetup"})}
        emptyLabel={uiI18n.t("presentation.theProgressionModeLibraryIsEmptyLetAiChoose", {ns: "novelSetup"})}
        loading={storyModeLoading}
        error={storyModeError}
        applying={isUpdatingFoundation}
        onRetry={onRetryStoryModes}
        onApply={(primaryStoryModeId) => onFoundationChange({ primaryStoryModeId })}
        renderDetails={(node) => <StoryModeProfileDetails node={node} eyebrow={uiI18n.t("presentation.currentSelection", {ns: "novelSetup"})} />}
      />
    </section>
  );
}
