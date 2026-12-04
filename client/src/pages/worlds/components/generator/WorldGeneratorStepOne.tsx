import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useState } from "react";
import type { WorldOptionRefinementLevel, WorldReferenceAnchor, WorldReferenceMode } from "@ai-novel/shared/types/worldWizard";
import { Button } from "@/components/ui/button";
import KnowledgeDocumentPicker from "@/components/knowledge/KnowledgeDocumentPicker";
import type {
  GeneratorGenreOption,
  InspirationMode,
  WorldGeneratorConceptCard,
} from "./worldGeneratorShared";
import { REFERENCE_MODE_OPTIONS } from "./worldGeneratorShared";
import SelectControl from "@/components/common/SelectControl";

const INSPIRATION_MODE_CARDS: Array<{
  value: InspirationMode;
  title: string;
  description: string;
}> = [
  {
    value: "free",
    get title(){return uiI18n.t("presentation.startWithAnIdea", {ns: "worlds"});},
    get description(){return uiI18n.t("presentation.forAWorldSampleWithAnExistingGenreAtmosphere", {ns: "worlds"});},
  },
  {
    value: "reference",
    get title(){return uiI18n.t("presentation.adaptAReferenceWork", {ns: "worlds"});},
    get description(){return uiI18n.t("presentation.drawInspirationFromAnExistingWorkSAtmosphereTo", {ns: "worlds"});},
  },
  {
    value: "random",
    get title(){return uiI18n.t("presentation.askAiForDirections", {ns: "worlds"});},
    get description(){return uiI18n.t("presentation.startWithAUsableWorldConceptWhenYouDo", {ns: "worlds"});},
  },
];

interface WorldGeneratorStepOneProps {
  worldName: string;
  selectedGenreId: string;
  selectedGenre: GeneratorGenreOption | null;
  genreOptions: GeneratorGenreOption[];
  genreLoading: boolean;
  inspirationMode: InspirationMode;
  referenceMode: WorldReferenceMode;
  selectedKnowledgeDocumentIds: string[];
  preserveText: string;
  allowedChangesText: string;
  forbiddenText: string;
  inspirationText: string;
  optionRefinementLevel: WorldOptionRefinementLevel;
  optionsCount: number;
  canAnalyze: boolean;
  analyzeStreaming: boolean;
  analyzeButtonLabel: string;
  analyzeProgressMessage?: string;
  inspirationSourceMeta: {
    extracted: boolean;
    originalLength: number;
    chunkCount: number;
  } | null;
  concept: WorldGeneratorConceptCard | null;
  propertyOptionsCount: number;
  referenceAnchors: WorldReferenceAnchor[];
  onWorldNameChange: (value: string) => void;
  onGenreChange: (value: string) => void;
  onOpenGenreManager: () => void;
  onInspirationModeChange: (value: InspirationMode) => void;
  onKnowledgeDocumentIdsChange: (ids: string[]) => void;
  onReferenceModeChange: (value: WorldReferenceMode) => void;
  onPreserveTextChange: (value: string) => void;
  onAllowedChangesTextChange: (value: string) => void;
  onForbiddenTextChange: (value: string) => void;
  onInspirationTextChange: (value: string) => void;
  onOptionRefinementLevelChange: (value: WorldOptionRefinementLevel) => void;
  onOptionsCountChange: (value: number) => void;
  onAnalyze: () => void;
}

export default function WorldGeneratorStepOne(props: WorldGeneratorStepOneProps) {
  useUiTranslation("worlds");
  const {
    worldName,
    selectedGenreId,
    selectedGenre,
    genreOptions,
    genreLoading,
    inspirationMode,
    referenceMode,
    selectedKnowledgeDocumentIds,
    preserveText,
    allowedChangesText,
    forbiddenText,
    inspirationText,
    optionRefinementLevel,
    optionsCount,
    canAnalyze,
    analyzeStreaming,
    analyzeButtonLabel,
    analyzeProgressMessage,
    inspirationSourceMeta,
    concept,
    propertyOptionsCount,
    referenceAnchors,
    onWorldNameChange,
    onGenreChange,
    onOpenGenreManager,
    onInspirationModeChange,
    onKnowledgeDocumentIdsChange,
    onReferenceModeChange,
    onPreserveTextChange,
    onAllowedChangesTextChange,
    onForbiddenTextChange,
    onInspirationTextChange,
    onOptionRefinementLevelChange,
    onOptionsCountChange,
    onAnalyze,
  } = props;

  const isReferenceMode = inspirationMode === "reference";
  const [preferencesOpen, setPreferencesOpen] = useState(false);

  return (
    <div className="space-y-4">
      <div className="rounded-md border bg-background p-4 space-y-3">
        <div>
          <div className="text-sm font-medium">{uiI18n.t("whatIsThisWorldCalled", {ns: "worlds"})}</div>
          <div className="mt-1 text-xs text-muted-foreground">{uiI18n.t("youCanLeaveTheNameBlankAndOrganizeThe", {ns: "worlds"})}</div>
        </div>
        <input
          className="w-full rounded-md border p-2 text-sm"
          placeholder={uiI18n.t("eGVioletRealmAshenDynastyOldRainlaneCity", {ns: "worlds"})}
          value={worldName}
          onChange={(event) => onWorldNameChange(event.target.value)}
        />
      </div>

      <div className="space-y-2">
        <div>
          <div className="text-sm font-medium">{uiI18n.t("chooseAGenreFoundation", {ns: "worlds"})}</div>
          <div className="mt-1 text-xs text-muted-foreground">{uiI18n.t("theGenreFoundationShapesReaderExpectationsPowerRulesAnd", {ns: "worlds"})}</div>
        </div>
        <SelectControl
          className="w-full rounded-md border bg-background p-2 text-sm"
          value={selectedGenreId}
          disabled={genreLoading || genreOptions.length === 0}
          onChange={(event) => onGenreChange(event.target.value)}
        >
          <option value="">{genreLoading ? uiI18n.t("loadingGenreFoundations", {ns: "worlds"}) : uiI18n.t("selectAGenreFoundation", {ns: "worlds"})}</option>
          {genreOptions.map((genre) => (
            <option key={genre.id} value={genre.id}>
              {genre.path}
            </option>
          ))}
        </SelectControl>
        {selectedGenre ? (
          <div className="rounded-md border p-3 text-xs text-muted-foreground space-y-1">
            <div><UiText namespace="worlds" messageKey="selectedGenrePath" values={{path: (selectedGenre.path)}} /></div>
            {selectedGenre.description?.trim() ? <div><UiText namespace="worlds" messageKey="genreDescription" values={{value1: (selectedGenre.description.trim())}} /></div> : null}
            {selectedGenre.template?.trim() ? (
              <div className="whitespace-pre-wrap"><UiText namespace="worlds" messageKey="genreTemplate" values={{value1: (selectedGenre.template.trim())}} /></div>
            ) : null}
          </div>
        ) : null}
        {genreLoading ? <div className="text-xs text-muted-foreground">{uiI18n.t("loadingTheGenreTree", {ns: "worlds"})}</div> : null}
          {!genreLoading && genreOptions.length === 0 ? (
            <div className="rounded-md border border-dashed p-3 text-xs text-muted-foreground space-y-2">
            <div>{uiI18n.t("theGenreLibraryIsEmptyAddAGenreFoundation", {ns: "worlds"})}</div>
            <Button type="button" variant="outline" onClick={onOpenGenreManager}>{uiI18n.t("openGenreLibrary", {ns: "worlds"})}</Button>
          </div>
        ) : null}
        <div className="text-xs text-muted-foreground">{uiI18n.t("chooseAGenreFoundationBeforeGeneratingTheConceptWorld", {ns: "worlds"})}</div>
      </div>

      <div className="space-y-2">
        <div className="text-sm font-medium">{uiI18n.t("chooseACreationMethod", {ns: "worlds"})}</div>
        <div className="grid gap-3 md:grid-cols-3">
          {INSPIRATION_MODE_CARDS.map((item) => (
            <button
              key={item.value}
              type="button"
              className={[
                "rounded-md border p-3 text-left transition-colors",
                inspirationMode === item.value ? "border-primary bg-primary/5" : "border-border/70 bg-background hover:bg-muted/40",
              ].join(" ")}
              onClick={() => onInspirationModeChange(item.value)}
            >
              <div className="text-sm font-medium text-foreground">{item.title}</div>
              <div className="mt-2 text-xs text-muted-foreground">{item.description}</div>
            </button>
          ))}
        </div>
      </div>

      {isReferenceMode ? (
        <div className="space-y-3">
          <KnowledgeDocumentPicker
            selectedIds={selectedKnowledgeDocumentIds}
            onChange={(next) => onKnowledgeDocumentIdsChange(next ?? [])}
            title={uiI18n.t("referenceAKnowledgeDocument", {ns: "worlds"})}
            description={uiI18n.t("chooseAReferenceSourceAiExtractsItsWorldAnchors", {ns: "worlds"})}
            queryStatus="enabled"
          />

          <div className="rounded-md border p-3 text-sm space-y-2">
            <div className="font-medium">{uiI18n.t("referenceMethod", {ns: "worlds"})}</div>
            <SelectControl
              className="w-full rounded-md border bg-background p-2 text-sm"
              value={referenceMode}
              onChange={(event) => onReferenceModeChange(event.target.value as WorldReferenceMode)}
            >
              {REFERENCE_MODE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </SelectControl>
            <div className="text-xs text-muted-foreground">
              {REFERENCE_MODE_OPTIONS.find((item) => item.value === referenceMode)?.description}
            </div>
          </div>

          <div className="grid gap-3 md:grid-cols-3">
            <div className="rounded-md border p-3 text-sm space-y-2">
              <div className="font-medium">{uiI18n.t("mustPreserve", {ns: "worlds"})}</div>
              <textarea
                className="min-h-[120px] w-full rounded-md border p-2 text-sm"
                placeholder={uiI18n.t("eGAContemporaryCityTheTextureOfRenting", {ns: "worlds"})}
                value={preserveText}
                onChange={(event) => onPreserveTextChange(event.target.value)}
              />
            </div>

            <div className="rounded-md border p-3 text-sm space-y-2">
              <div className="font-medium">{uiI18n.t("mayAdapt", {ns: "worlds"})}</div>
              <textarea
                className="min-h-[120px] w-full rounded-md border p-2 text-sm"
                placeholder={uiI18n.t("eGCityHierarchySocialRulesOrganizationNetworksLocations", {ns: "worlds"})}
                value={allowedChangesText}
                onChange={(event) => onAllowedChangesTextChange(event.target.value)}
              />
            </div>

            <div className="rounded-md border p-3 text-sm space-y-2">
              <div className="font-medium">{uiI18n.t("mustAvoid", {ns: "worlds"})}</div>
              <textarea
                className="min-h-[120px] w-full rounded-md border p-2 text-sm"
                placeholder={uiI18n.t("eGNoSupernaturalPowersNoPowerLevelProgression", {ns: "worlds"})}
                value={forbiddenText}
                onChange={(event) => onForbiddenTextChange(event.target.value)}
              />
            </div>
          </div>
        </div>
      ) : null}

      <textarea
        className="min-h-[180px] w-full rounded-md border p-2 text-sm"
        placeholder={
          isReferenceMode
            ? uiI18n.t("pasteASourceExcerptWorldSummaryOrYourUnderstanding", {ns: "worlds"})
            : inspirationMode === "random"
              ? uiI18n.t("optionalGenresToAvoidPreferredAtmosphereOrTargetReaders", {ns: "worlds"})
              : uiI18n.t("describeTheWorldSAtmosphereSettingConflictsOrSource", {ns: "worlds"})
        }
        value={inspirationText}
        onChange={(event) => onInspirationTextChange(event.target.value)}
      />

      <div className="rounded-md border p-3 text-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="font-medium">{uiI18n.t("generationPreferences", {ns: "worlds"})}</div>
            <div className="mt-1 text-xs text-muted-foreground">{uiI18n.t("theDefaultProvidesSixStandardWorldPropertiesYouCan", {ns: "worlds"})}</div>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={() => setPreferencesOpen((value) => !value)}>
            {preferencesOpen ? uiI18n.t("collapsePreferences", {ns: "worlds"}) : uiI18n.t("adjustPreferences", {ns: "worlds"})}
          </Button>
        </div>
        {preferencesOpen ? (
          <div className="grid gap-3 md:grid-cols-2">
            <div className="space-y-2">
              <div className="font-medium">{uiI18n.t("propertyDetail", {ns: "worlds"})}</div>
              <SelectControl
                className="w-full rounded-md border bg-background p-2 text-sm"
                value={optionRefinementLevel}
                onChange={(event) => onOptionRefinementLevelChange(event.target.value as WorldOptionRefinementLevel)}
              >
                <option value="basic">{uiI18n.t("basic", {ns: "worlds"})}</option>
                <option value="standard">{uiI18n.t("depthStandard", {ns: "worlds"})}</option>
                <option value="detailed">{uiI18n.t("detailedLabel", {ns: "worlds"})}</option>
              </SelectControl>
            </div>
            <div className="space-y-2">
              <div className="font-medium">{uiI18n.t("numberOfWorldProperties", {ns: "worlds"})}</div>
              <input
                className="w-full rounded-md border p-2 text-sm"
                type="number"
                min={4}
                max={8}
                value={optionsCount}
                onChange={(event) => onOptionsCountChange(Number(event.target.value) || 6)}
              />
            </div>
          </div>
        ) : null}
      </div>

      <Button onClick={onAnalyze} disabled={!canAnalyze}>
        {analyzeButtonLabel}
      </Button>

      {analyzeStreaming ? (
        <div className="rounded-md border p-3 text-sm space-y-1">
          <div className="font-medium">{uiI18n.t("currentProgress", {ns: "worlds"})}</div>
          <div>{analyzeProgressMessage ?? uiI18n.t("startingAnalysis", {ns: "worlds"})}</div>
          <div className="text-xs text-muted-foreground">
            {isReferenceMode
              ? uiI18n.t("aiOrganizesTheReferenceMaterialExtractsWorldAnchorsAnd", {ns: "worlds"})
              : uiI18n.t("aiOrganizesYourIdeasCreatesAConceptCardAnd", {ns: "worlds"})}
          </div>
        </div>
      ) : null}

      {inspirationSourceMeta?.extracted ? (
        <div className="text-xs text-muted-foreground"><UiText namespace="worlds" messageKey="automaticExtractionSourceCharactersSplitIntoSections" values={{originalLength: (inspirationSourceMeta.originalLength), chunkCount: (inspirationSourceMeta.chunkCount)}} /></div>
      ) : null}

      {concept ? (
        <div className="rounded-md border p-3 text-sm space-y-2">
          <div className="font-medium">{isReferenceMode ? uiI18n.t("referenceAnalysisSummary", {ns: "worlds"}) : uiI18n.t("conceptCard", {ns: "worlds"})}</div>
          <div><UiText namespace="worlds" messageKey="type" values={{worldType: (concept.worldType)}} /></div>
          <div><UiText namespace="worlds" messageKey="tone" values={{tone: (concept.tone)}} /></div>
          <div><UiText namespace="worlds" messageKey="keywords" values={{value1: (concept.keywords.join(" / ") || "-")}} /></div>
          <div><UiText namespace="worlds" messageKey="initialPropertyOptions" values={{propertyOptionsCount: (propertyOptionsCount)}} /></div>
          {isReferenceMode && referenceAnchors.length > 0 ? (
            <div className="space-y-1">
              <div className="text-xs font-medium text-muted-foreground">{uiI18n.t("sourceWorldAnchors", {ns: "worlds"})}</div>
              {referenceAnchors.map((anchor) => (
                <div key={anchor.id} className="text-xs text-muted-foreground">
                  {anchor.label}：{anchor.content}
                </div>
              ))}
            </div>
          ) : null}
          <div className="whitespace-pre-wrap">{concept.summary}</div>
        </div>
      ) : null}
    </div>
  );
}
