import { WritingLanguageField } from "@/components/creation/WritingLanguageField";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useEffect, useState, type ReactNode } from "react";
import type { BookAnalysisSectionKey } from "@ai-novel/shared/types/bookAnalysis";
import { NOVEL_TITLE_MAX_LENGTH } from "@ai-novel/shared/types/novel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  AI_FREEDOM_OPTIONS,
  BASIC_INFO_FIELD_HINTS,
  DEFAULT_ESTIMATED_CHAPTER_COUNT,
  EMOTION_OPTIONS,
  PACE_OPTIONS,
  POV_OPTIONS,
  PROJECT_MODE_OPTIONS,
  PROJECT_STATUS_OPTIONS,
  PROMPT_CONSTRAINT_MODE_OPTIONS,
  PUBLICATION_STATUS_OPTIONS,
  WRITING_MODE_OPTIONS,
  WRITING_PLATFORM_OPTIONS,
  type NovelBasicFormState,
} from "../novelBasicInfo.shared";
import {
  FieldLabel,
  SectionBlock,
  SelectionCard,
  findOptionSummary,
} from "./basicInfoForm/BasicInfoFormPrimitives";
import BookPositioningStudio from "./basicInfoForm/BookPositioningStudio";
import CollapsibleSummary from "./CollapsibleSummary";
import { ContinuationSourceSection } from "./basicInfoForm/ContinuationSourceSection";
import SelectControl from "@/components/common/SelectControl";

interface WorldOption {
  id: string;
  name: string;
}

interface GenreOption {
  id: string;
  label: string;
  path: string;
}

interface StoryModeOption {
  id: string;
  name: string;
  label: string;
  path: string;
  description?: string | null;
  profile: {
    coreDrive: string;
    readerReward: string;
  };
}

interface NovelBasicInfoFormProps {
  basicForm: NovelBasicFormState;
  initialTitle?: string;
  genreOptions: GenreOption[];
  storyModeOptions: StoryModeOption[];
  worldOptions: WorldOption[];
  sourceNovelOptions: Array<{ id: string; title: string }>;
  sourceKnowledgeOptions: Array<{ id: string; title: string }>;
  sourceNovelBookAnalysisOptions: Array<{
    id: string;
    title: string;
    documentTitle: string;
    documentVersionNumber: number;
  }>;
  isLoadingSourceNovelBookAnalyses: boolean;
  availableBookAnalysisSections: Array<{ key: BookAnalysisSectionKey; title: string }>;
  onFormChange: (patch: Partial<NovelBasicFormState>) => void;
  onSubmit: () => void;
  isSubmitting: boolean;
  submitLabel: string;
  showPublicationStatus?: boolean;
  titleQuickFill?: ReactNode;
  framingQuickFill?: ReactNode;
  projectQuickStart?: ReactNode;
  resourceRecommendation?: ReactNode;
  coverSection?: ReactNode;
}

export default function NovelBasicInfoForm(props: NovelBasicInfoFormProps) {
  useUiTranslation("novelBasicInfoForm");
  const {
    basicForm,
    initialTitle,
    genreOptions,
    storyModeOptions,
    worldOptions,
    sourceNovelOptions,
    sourceKnowledgeOptions,
    sourceNovelBookAnalysisOptions,
    isLoadingSourceNovelBookAnalyses,
    availableBookAnalysisSections,
    onFormChange,
    onSubmit,
    isSubmitting,
    submitLabel,
    showPublicationStatus = true,
    titleQuickFill,
    framingQuickFill,
    projectQuickStart,
    resourceRecommendation,
    coverSection,
  } = props;

  const [lengthCleared, setLengthCleared] = useState(false);
  useEffect(() => setLengthCleared(false), [basicForm.defaultChapterLength]);
  const invalidCount = !Number.isInteger(basicForm.estimatedChapterCount);
  const invalidScore = basicForm.resourceReadyScore != null && !Number.isInteger(basicForm.resourceReadyScore);
  const invalidLength = lengthCleared || !Number.isInteger(basicForm.defaultChapterLength)
    || basicForm.defaultChapterLength < 500 || basicForm.defaultChapterLength > 10000;
  const invalidPenName = basicForm.penName.trim().length > 40;
  const isUnchangedLegacyTitle = typeof initialTitle === "string"
    && basicForm.title.trim() === initialTitle.trim()
    && basicForm.title.trim().length > NOVEL_TITLE_MAX_LENGTH;
  const invalidTitle = !isUnchangedLegacyTitle && basicForm.title.trim().length > NOVEL_TITLE_MAX_LENGTH;
  const continuationSourceMissing = basicForm.writingMode === "continuation"
    && (
      (basicForm.continuationSourceType === "novel" && !basicForm.sourceNovelId)
      || (basicForm.continuationSourceType === "knowledge_document" && !basicForm.sourceKnowledgeDocumentId)
    );

  const continuationAnalysisSectionMissing = basicForm.writingMode === "continuation"
    && Boolean(basicForm.continuationBookAnalysisId)
    && basicForm.continuationBookAnalysisSections.length === 0;

  const hasSelectedContinuationSource = basicForm.continuationSourceType === "novel"
    ? Boolean(basicForm.sourceNovelId)
    : Boolean(basicForm.sourceKnowledgeDocumentId);
  const primaryStoryMode = storyModeOptions.find((item) => item.id === basicForm.primaryStoryModeId);
  const secondaryStoryMode = storyModeOptions.find((item) => item.id === basicForm.secondaryStoryModeId);

  return (
    <div className="space-y-4">
      <section className="space-y-5">
        <WritingLanguageField value={basicForm.writingLanguage} onChange={writingLanguage => onFormChange({ writingLanguage })} />
        <BookPositioningStudio
          basicForm={basicForm}
          onFormChange={onFormChange}
          titleQuickFill={titleQuickFill}
          framingQuickFill={framingQuickFill}
          projectQuickStart={projectQuickStart}
        />

        <div className="space-y-2">
          <FieldLabel hint={BASIC_INFO_FIELD_HINTS.writingMode}>{uiI18n.t("writingMode", {ns: "novelBasicInfoForm"})}</FieldLabel>
          <div className="grid gap-3 md:grid-cols-2">
            {WRITING_MODE_OPTIONS.map((option) => (
              <SelectionCard
                key={option.value}
                option={option}
                selected={basicForm.writingMode === option.value}
                onSelect={(value) => onFormChange({ writingMode: value })}
              />
            ))}
          </div>
        </div>

        <div className="space-y-1 pt-1 text-sm leading-6 text-muted-foreground">
          <div className="font-medium text-foreground">{uiI18n.t("genreVersusProgressionMode", {ns: "novelBasicInfoForm"})}</div>
          <div>{uiI18n.t("genreDefinesTheKindOfStorySuchAsCultivation", {ns: "novelBasicInfoForm"})}</div>
        </div>

        {resourceRecommendation}

        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          <div className="space-y-2">
            <FieldLabel htmlFor="basic-genre" hint={BASIC_INFO_FIELD_HINTS.genreId}>{uiI18n.t("genreFoundation", {ns: "novelBasicInfoForm"})}</FieldLabel>
            <SelectControl
              id="basic-genre"
              className="w-full rounded-md border bg-background p-2 text-sm"
              value={basicForm.genreId}
              onChange={(event) => onFormChange({ genreId: event.target.value })}
            >
              <option value="">{uiI18n.t("letAiRecommendAGenre", {ns: "novelBasicInfoForm"})}</option>
              {genreOptions.map((genre) => (
                <option key={genre.id} value={genre.id}>
                  {genre.path}
                </option>
              ))}
            </SelectControl>
          </div>

          <div className="space-y-2">
            <FieldLabel htmlFor="basic-default-length" hint={BASIC_INFO_FIELD_HINTS.defaultChapterLength}>{uiI18n.t("defaultChapterLength", {ns: "novelBasicInfoForm"})}</FieldLabel>
            <Input
              id="basic-default-length"
              type="number"
              min={500}
              max={10000}
              value={lengthCleared ? "" : basicForm.defaultChapterLength}
              aria-invalid={invalidLength}
              aria-describedby={invalidLength ? "chapter-length-error" : undefined}
              onChange={(event) => {
                const length = event.target.valueAsNumber;
                setLengthCleared(!Number.isFinite(length));
                if (Number.isFinite(length)) onFormChange({ defaultChapterLength: length });
              }}
            />
            {invalidLength && <p id="chapter-length-error" role="alert" className="text-sm text-destructive">
              {uiI18n.t("chapterLengthRange", {ns: "novelBasicInfoForm"})}
            </p>}
            <div className="text-xs text-muted-foreground">{uiI18n.t("startWithCharactersAndAdjustIndividualChaptersLater", {ns: "novelBasicInfoForm"})}</div>
          </div>

          <div className="space-y-2">
            <FieldLabel htmlFor="basic-estimated-chapters" hint={BASIC_INFO_FIELD_HINTS.estimatedChapterCount}>{uiI18n.t("estimatedChapterCount", {ns: "novelBasicInfoForm"})}</FieldLabel>
            <Input
              id="basic-estimated-chapters"
              aria-invalid={invalidCount}
              aria-describedby={invalidCount ? "estimated-chapters-error" : undefined}
              type="number"
              min={1}
              max={2000}
              value={basicForm.estimatedChapterCount}
              onChange={(event) => onFormChange({
                estimatedChapterCount: Math.max(
                  1,
                  Math.min(2000, Number(event.target.value || 0) || DEFAULT_ESTIMATED_CHAPTER_COUNT),
                ),
              })}
            />
            {invalidCount && <p role="alert" id="estimated-chapters-error" className="text-sm text-destructive">
              {uiI18n.t("integer", {ns: "validation"})}
            </p>}
            <div className="text-xs text-muted-foreground">{uiI18n.t("thisGuidesTheOutlineBeatsAndDefaultProductionRange", {ns: "novelBasicInfoForm"})}</div>
          </div>
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          <div className="space-y-2">
            <FieldLabel htmlFor="basic-primary-story-mode" hint={BASIC_INFO_FIELD_HINTS.primaryStoryModeId}>{uiI18n.t("mainProgressionMode", {ns: "novelBasicInfoForm"})}</FieldLabel>
            <SelectControl
              id="basic-primary-story-mode"
              className="w-full rounded-md border bg-background p-2 text-sm"
              value={basicForm.primaryStoryModeId}
              onChange={(event) => onFormChange({ primaryStoryModeId: event.target.value })}
            >
              <option value="">{uiI18n.t("letAiRecommendTheMainProgressionMode", {ns: "novelBasicInfoForm"})}</option>
              {storyModeOptions.map((storyMode) => (
                <option key={storyMode.id} value={storyMode.id}>
                  {storyMode.path}
                </option>
              ))}
            </SelectControl>
          </div>

          <div className="space-y-2">
            <FieldLabel htmlFor="basic-secondary-story-mode" hint={BASIC_INFO_FIELD_HINTS.secondaryStoryModeId}>{uiI18n.t("supportingProgressionMode", {ns: "novelBasicInfoForm"})}</FieldLabel>
            <SelectControl
              id="basic-secondary-story-mode"
              className="w-full rounded-md border bg-background p-2 text-sm"
              value={basicForm.secondaryStoryModeId}
              onChange={(event) => onFormChange({ secondaryStoryModeId: event.target.value })}
            >
              <option value="">{uiI18n.t("noSupportingProgressionMode", {ns: "novelBasicInfoForm"})}</option>
              {storyModeOptions.map((storyMode) => (
                <option
                  key={storyMode.id}
                  value={storyMode.id}
                  disabled={storyMode.id === basicForm.primaryStoryModeId}
                >
                  {storyMode.path}
                </option>
              ))}
            </SelectControl>
          </div>
        </div>

        {primaryStoryMode || secondaryStoryMode ? (
          <div className="grid gap-3 md:grid-cols-2">
            {primaryStoryMode ? (
              <div className="rounded-lg bg-muted/15 p-3">
                <div className="text-sm font-semibold text-foreground">{uiI18n.t("mainProgressionSummary", {ns: "novelBasicInfoForm"})}</div>
                <div className="mt-1 text-sm text-foreground">{primaryStoryMode.name}</div>
                <div className="mt-1 text-xs leading-5 text-muted-foreground">
                  {primaryStoryMode.description || primaryStoryMode.profile.coreDrive}
                </div>
                <div className="mt-2 text-xs text-muted-foreground"><UiText namespace="novelBasicInfoForm" messageKey="coreDriveLabel" values={{coreDrive: (primaryStoryMode.profile.coreDrive)}} /></div>
              </div>
            ) : null}
            {secondaryStoryMode ? (
              <div className="rounded-lg bg-muted/15 p-3">
                <div className="text-sm font-semibold text-foreground">{uiI18n.t("supportingProgressionSummary", {ns: "novelBasicInfoForm"})}</div>
                <div className="mt-1 text-sm text-foreground">{secondaryStoryMode.name}</div>
                <div className="mt-1 text-xs leading-5 text-muted-foreground">
                  {secondaryStoryMode.description || secondaryStoryMode.profile.coreDrive}
                </div>
                <div className="mt-2 text-xs text-muted-foreground"><UiText namespace="novelBasicInfoForm" messageKey="additionalReaderReward" values={{readerReward: (secondaryStoryMode.profile.readerReward)}} /></div>
              </div>
            ) : null}
          </div>
        ) : null}

        {coverSection}
      </section>

      <details className="group border-t border-border/60 pt-4">
        <summary className="cursor-pointer list-none">
          <CollapsibleSummary
            title={uiI18n.t("advancedNarrativeAndAiCollaborationSettings", {ns: "novelBasicInfoForm"})}
            description={uiI18n.t("theseSettingsGuideWritingStyleAndAiAutomationYou", {ns: "novelBasicInfoForm"})}
          />
        </summary>

        <div className="mt-4 space-y-4">
          <div className="space-y-3 pt-1">
            <div className="text-sm font-semibold text-foreground">{uiI18n.t("referenceWorldSample", {ns: "novelBasicInfoForm"})}</div>
            <div className="mt-1 text-xs leading-5 text-muted-foreground">{uiI18n.t("chooseAnInitialReferenceHereAfterCreationImportGenerate", {ns: "novelBasicInfoForm"})}</div>
            <div className="space-y-2">
              <FieldLabel htmlFor="basic-world" hint={BASIC_INFO_FIELD_HINTS.worldId}>{uiI18n.t("referenceWorldSample", {ns: "novelBasicInfoForm"})}</FieldLabel>
              <SelectControl
                id="basic-world"
                className="w-full rounded-md border bg-background p-2 text-sm"
                value={basicForm.worldId}
                onChange={(event) => onFormChange({ worldId: event.target.value })}
              >
                <option value="">{uiI18n.t("noReferenceSample", {ns: "novelBasicInfoForm"})}</option>
                {worldOptions.map((world) => (
                  <option key={world.id} value={world.id}>
                    {world.name}
                  </option>
                ))}
              </SelectControl>
            </div>
          </div>

          <SectionBlock
            title={uiI18n.t("narrativeExperience", {ns: "novelBasicInfoForm"})}
            description={uiI18n.t("thesePreferencesShapeTheReadingExperienceAndGuideThe", {ns: "novelBasicInfoForm"})}
            surface="none"
          >
            <div className="grid gap-3 md:grid-cols-2">
              <div className="space-y-2">
                <FieldLabel htmlFor="basic-writing-platform" hint={uiI18n.t("presentation.afterSavingThisGuidesFuturePlanningDraftingReviewAnd", {ns: "novelBasicInfoForm"})}>{uiI18n.t("targetPlatform", {ns: "novelBasicInfoForm"})}</FieldLabel>
                <SelectControl
                  id="basic-writing-platform"
                  className="w-full rounded-md border bg-background p-2 text-sm"
                  value={basicForm.writingPlatformPreference}
                  onChange={(event) => onFormChange({ writingPlatformPreference: event.target.value as NovelBasicFormState["writingPlatformPreference"] })}
                >
                  {WRITING_PLATFORM_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                </SelectControl>
                <div className="text-xs text-muted-foreground">{findOptionSummary(WRITING_PLATFORM_OPTIONS, basicForm.writingPlatformPreference)}</div>
              </div>
              <div className="space-y-2">
                <FieldLabel htmlFor="basic-pov" hint={BASIC_INFO_FIELD_HINTS.narrativePov}>{uiI18n.t("narrativePov", {ns: "novelBasicInfoForm"})}</FieldLabel>
                <SelectControl
                  id="basic-pov"
                  className="w-full rounded-md border bg-background p-2 text-sm"
                  value={basicForm.narrativePov}
                  onChange={(event) => onFormChange({ narrativePov: event.target.value as NovelBasicFormState["narrativePov"] })}
                >
                  {POV_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </SelectControl>
                <div className="text-xs text-muted-foreground">{findOptionSummary(POV_OPTIONS, basicForm.narrativePov)}</div>
              </div>

              <div className="space-y-2">
                <FieldLabel htmlFor="basic-pace" hint={BASIC_INFO_FIELD_HINTS.pacePreference}>{uiI18n.t("pacingPreference", {ns: "novelBasicInfoForm"})}</FieldLabel>
                <SelectControl
                  id="basic-pace"
                  className="w-full rounded-md border bg-background p-2 text-sm"
                  value={basicForm.pacePreference}
                  onChange={(event) => onFormChange({ pacePreference: event.target.value as NovelBasicFormState["pacePreference"] })}
                >
                  {PACE_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </SelectControl>
                <div className="text-xs text-muted-foreground">{findOptionSummary(PACE_OPTIONS, basicForm.pacePreference)}</div>
              </div>

              <div className="space-y-2">
                <FieldLabel htmlFor="basic-emotion" hint={BASIC_INFO_FIELD_HINTS.emotionIntensity}>{uiI18n.t("emotionalIntensity", {ns: "novelBasicInfoForm"})}</FieldLabel>
                <SelectControl
                  id="basic-emotion"
                  className="w-full rounded-md border bg-background p-2 text-sm"
                  value={basicForm.emotionIntensity}
                  onChange={(event) => onFormChange({ emotionIntensity: event.target.value as NovelBasicFormState["emotionIntensity"] })}
                >
                  {EMOTION_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </SelectControl>
                <div className="text-xs text-muted-foreground">{findOptionSummary(EMOTION_OPTIONS, basicForm.emotionIntensity)}</div>
              </div>

              <div className="space-y-2">
                <FieldLabel htmlFor="basic-style-tone" hint={BASIC_INFO_FIELD_HINTS.styleTone}>{uiI18n.t("styleKeywords", {ns: "novelBasicInfoForm"})}</FieldLabel>
                <Input
                  id="basic-style-tone"
                  value={basicForm.styleTone}
                  placeholder={uiI18n.t("eGCoolRestrainedDarklyHumorous", {ns: "novelBasicInfoForm"})}
                  onChange={(event) => onFormChange({ styleTone: event.target.value })}
                />
              </div>
            </div>
          </SectionBlock>

          <SectionBlock
            title={uiI18n.t("aiCollaboration", {ns: "novelBasicInfoForm"})}
            description={uiI18n.t("chooseHowYouAndAiShareTheWorkAnd", {ns: "novelBasicInfoForm"})}
            surface="none"
          >
            <div className="space-y-2">
              <FieldLabel hint={BASIC_INFO_FIELD_HINTS.projectMode}>{uiI18n.t("projectMode", {ns: "novelBasicInfoForm"})}</FieldLabel>
              <div className="grid gap-3 md:grid-cols-2">
                {PROJECT_MODE_OPTIONS.map((option) => (
                  <SelectionCard
                    key={option.value}
                    option={option}
                    selected={basicForm.projectMode === option.value}
                    onSelect={(value) => onFormChange({ projectMode: value })}
                  />
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <FieldLabel hint={BASIC_INFO_FIELD_HINTS.promptConstraintMode}>{uiI18n.t("promptConstraintMode", {ns: "novelBasicInfoForm"})}</FieldLabel>
              <div className="grid gap-3 md:grid-cols-2">
                {PROMPT_CONSTRAINT_MODE_OPTIONS.map((option) => (
                  <SelectionCard
                    key={option.value}
                    option={option}
                    selected={basicForm.promptConstraintMode === option.value}
                    onSelect={(value) => onFormChange({ promptConstraintMode: value })}
                  />
                ))}
              </div>
            </div>

            <div className="grid gap-3 md:grid-cols-2">
              <div className="space-y-2">
                <FieldLabel htmlFor="basic-ai-freedom" hint={BASIC_INFO_FIELD_HINTS.aiFreedom}>{uiI18n.t("aiFreedom", {ns: "novelBasicInfoForm"})}</FieldLabel>
                <SelectControl
                  id="basic-ai-freedom"
                  className="w-full rounded-md border bg-background p-2 text-sm"
                  value={basicForm.aiFreedom}
                  onChange={(event) => onFormChange({ aiFreedom: event.target.value as NovelBasicFormState["aiFreedom"] })}
                >
                  {AI_FREEDOM_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </SelectControl>
                <div className="text-xs text-muted-foreground">{findOptionSummary(AI_FREEDOM_OPTIONS, basicForm.aiFreedom)}</div>
              </div>

              <div className="space-y-2">
                <FieldLabel htmlFor="basic-resource-score" hint={BASIC_INFO_FIELD_HINTS.resourceReadyScore}>{uiI18n.t("resourceReadiness", {ns: "novelBasicInfoForm"})}</FieldLabel>
                <Input
                  id="basic-resource-score"
                  aria-invalid={invalidScore}
                  aria-describedby={invalidScore ? "resource-score-error" : undefined}
                  type="number"
                  min={0}
                  max={100}
                  value={basicForm.resourceReadyScore ?? ""}
                  onChange={(event) => onFormChange({
                    resourceReadyScore: event.target.value === "" ? null : Math.max(0, Math.min(100, Number(event.target.value))),
                  })}
                />
                {invalidScore && <p role="alert" id="resource-score-error" className="text-sm text-destructive">
                  {uiI18n.t("integer", {ns: "validation"})}
                </p>}
                <div className="text-xs text-muted-foreground">{uiI18n.t("meansJustStartingMeansTheSettingCharactersAndPlans", {ns: "novelBasicInfoForm"})}</div>
              </div>
            </div>

            <div className="flex flex-col gap-3 py-1 sm:flex-row sm:items-start sm:justify-between">
              <div className="space-y-1">
                <FieldLabel htmlFor="basic-post-generation-style-review" hint={BASIC_INFO_FIELD_HINTS.postGenerationStyleReviewEnabled}>{uiI18n.t("reviewAndReduceAiToneAfterDrafting", {ns: "novelBasicInfoForm"})}</FieldLabel>
                <div className="text-xs leading-5 text-muted-foreground">{uiI18n.t("reviewEachChapterForStyleAndAiToneRisks", {ns: "novelBasicInfoForm"})}</div>
              </div>
              <Switch
                id="basic-post-generation-style-review"
                aria-label={uiI18n.t("reviewAndReduceAiToneAfterDrafting", {ns: "novelBasicInfoForm"})}
                checked={basicForm.postGenerationStyleReviewEnabled}
                onCheckedChange={(checked) => onFormChange({ postGenerationStyleReviewEnabled: checked })}
              />
            </div>
          </SectionBlock>
        </div>
      </details>

      {basicForm.writingMode === "continuation" ? (
        <details className="group border-t border-border/60 pt-4" open>
          <summary className="cursor-pointer list-none">
            <CollapsibleSummary
              title={uiI18n.t("continuationSourceSettings", {ns: "novelBasicInfoForm"})}
              description={uiI18n.t("chooseAnOriginalSourceForContinuationHere", {ns: "novelBasicInfoForm"})}
              collapsedLabel={uiI18n.t("presentation.expandSettings", {ns: "novelBasicInfoForm"})}
              expandedLabel={uiI18n.t("presentation.collapseSettings", {ns: "novelBasicInfoForm"})}
            />
          </summary>
          <div className="mt-4">
            <ContinuationSourceSection
              basicForm={basicForm}
              sourceNovelOptions={sourceNovelOptions}
              sourceKnowledgeOptions={sourceKnowledgeOptions}
              sourceNovelBookAnalysisOptions={sourceNovelBookAnalysisOptions}
              isLoadingSourceNovelBookAnalyses={isLoadingSourceNovelBookAnalyses}
              availableBookAnalysisSections={availableBookAnalysisSections}
              hasSelectedContinuationSource={hasSelectedContinuationSource}
              onFormChange={onFormChange}
            />
          </div>
        </details>
      ) : null}

      <details className="group border-t border-border/60 pt-4">
        <summary className="cursor-pointer list-none">
          <CollapsibleSummary
            title={uiI18n.t("projectStatusAndProgress", {ns: "novelBasicInfoForm"})}
            description={uiI18n.t("useTheseFieldsToTrackTheProjectAndGuide", {ns: "novelBasicInfoForm"})}
            collapsedLabel={uiI18n.t("presentation.expandFields", {ns: "novelBasicInfoForm"})}
            expandedLabel={uiI18n.t("presentation.collapseFields", {ns: "novelBasicInfoForm"})}
          />
        </summary>
        <div className="mt-4">
          <SectionBlock
            title={uiI18n.t("productionProgressAndStatus", {ns: "novelBasicInfoForm"})}
            description={uiI18n.t("trackProjectProgressAndGuideTheWorkflowAdjustThese", {ns: "novelBasicInfoForm"})}
            surface="none"
          >
            <div className="grid gap-3 md:grid-cols-2">
              <div className="space-y-2">
                <FieldLabel htmlFor="basic-project-status">{uiI18n.t("projectStatus", {ns: "novelBasicInfoForm"})}</FieldLabel>
                <SelectControl
                  id="basic-project-status"
                  className="w-full rounded-md border bg-background p-2 text-sm"
                  value={basicForm.projectStatus}
                  onChange={(event) => onFormChange({ projectStatus: event.target.value as NovelBasicFormState["projectStatus"] })}
                >
                  {PROJECT_STATUS_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </SelectControl>
              </div>

              <div className="space-y-2">
                <FieldLabel htmlFor="basic-storyline-status">{uiI18n.t("mainStorylineStatus", {ns: "novelBasicInfoForm"})}</FieldLabel>
                <SelectControl
                  id="basic-storyline-status"
                  className="w-full rounded-md border bg-background p-2 text-sm"
                  value={basicForm.storylineStatus}
                  onChange={(event) => onFormChange({ storylineStatus: event.target.value as NovelBasicFormState["storylineStatus"] })}
                >
                  {PROJECT_STATUS_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </SelectControl>
              </div>

              <div className="space-y-2">
                <FieldLabel htmlFor="basic-outline-status">{uiI18n.t("outlineStatus", {ns: "novelBasicInfoForm"})}</FieldLabel>
                <SelectControl
                  id="basic-outline-status"
                  className="w-full rounded-md border bg-background p-2 text-sm"
                  value={basicForm.outlineStatus}
                  onChange={(event) => onFormChange({ outlineStatus: event.target.value as NovelBasicFormState["outlineStatus"] })}
                >
                  {PROJECT_STATUS_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </SelectControl>
              </div>

              {showPublicationStatus ? (
                <div className="space-y-2">
                  <FieldLabel hint={BASIC_INFO_FIELD_HINTS.status}>{uiI18n.t("publicationStatus", {ns: "novelBasicInfoForm"})}</FieldLabel>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {PUBLICATION_STATUS_OPTIONS.map((option) => (
                      <SelectionCard
                        key={option.value}
                        option={option}
                        selected={basicForm.status === option.value}
                        onSelect={(value) => onFormChange({ status: value })}
                      />
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          </SectionBlock>
        </div>
      </details>

      {continuationSourceMissing ? (
        <div className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-800">{uiI18n.t("chooseAnOriginalSourceBeforeSavingBasicInformationIn", {ns: "novelBasicInfoForm"})}</div>
      ) : null}

      {continuationAnalysisSectionMissing ? (
        <div className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-800">{uiI18n.t("selectTheSectionsToIncludeWithTheBookAnalysis", {ns: "novelBasicInfoForm"})}</div>
      ) : null}

      <div className="flex justify-end">
        <Button
          onClick={() => {
            if (isSubmitting) return;
            onSubmit();
          }}
          disabled={isSubmitting || invalidLength || invalidCount || invalidScore || invalidPenName || invalidTitle || continuationSourceMissing || continuationAnalysisSectionMissing || !basicForm.title.trim()}
        >
          {isSubmitting ? uiI18n.t("submitting", {ns: "novelBasicInfoForm"}) : submitLabel}
        </Button>
      </div>
    </div>
  );
}
