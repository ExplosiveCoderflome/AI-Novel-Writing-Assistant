import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  createEmptyWorldReferenceSeedBundle,
  createEmptyWorldReferenceSeedSelection,
  serializeWorldGenerationBlueprint,
  WORLD_SKELETON_PRESET_COUNTS,
  type WorldOptionRefinementLevel,
  type WorldPropertyOption,
  type WorldReferenceAnchor,
  type WorldReferenceMode,
  type WorldReferenceSeedBundle,
  type WorldReferenceSeedSelection,
  type WorldGenerationBlueprint,
  type WorldReferenceContext,
  type WorldSkeletonGenerationCounts,
  type WorldSkeletonGenerationPayload,
  type WorldSkeletonPreset,
} from "@ai-novel/shared/types/worldWizard";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { toast } from "@/components/ui/toast";
import { ActiveRouteModelPill } from "@/pages/settings/models";
import {
  createWorld,
  generateWorldSkeleton,
  WORLD_INSPIRATION_ANALYZE_STREAM_PATH,
  type WorldInspirationAnalysisResult,
} from "@/api/world";
import { queryKeys } from "@/api/queryKeys";
import { useSSE } from "@/hooks/useSSE";
import { useLLMStore } from "@/store/llmStore";
import WorldGeneratorStepOne from "./components/generator/WorldGeneratorStepOne";
import WorldPropertyOptionSelector from "./components/generator/WorldPropertyOptionSelector";
import WorldGeneratorStepTwo from "./components/generator/WorldGeneratorStepTwo";
import WorldGeneratorStepThree from "./components/generator/WorldGeneratorStepThree";
import {
  buildDefaultPropertySelectionState,
  buildDefaultReferenceSeedSelection,
  clampOptionsCount,
  DEFAULT_DIMENSIONS,
  type InspirationMode,
  type WorldGeneratorConceptCard,
} from "./components/generator/worldGeneratorShared";
import { useWorldGeneratorDerivedState } from "./components/generator/useWorldGeneratorDerivedState";
export default function WorldGenerator() {
  useUiTranslation("worlds");
  const llm = useLLMStore();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [worldName, setWorldName] = useState("");
  const [selectedGenreId, setSelectedGenreId] = useState("");
  const [inspirationMode, setInspirationMode] = useState<InspirationMode>("free");
  const [inspirationText, setInspirationText] = useState("");
  const [selectedKnowledgeDocumentIds, setSelectedKnowledgeDocumentIds] = useState<string[]>([]);
  const [referenceMode, setReferenceMode] = useState<WorldReferenceMode>("adapt_world");
  const [preserveText, setPreserveText] = useState("");
  const [allowedChangesText, setAllowedChangesText] = useState("");
  const [forbiddenText, setForbiddenText] = useState("");
  const [optionRefinementLevel, setOptionRefinementLevel] = useState<WorldOptionRefinementLevel>("standard");
  const [optionsCount, setOptionsCount] = useState(6);
  const [concept, setConcept] = useState<WorldGeneratorConceptCard | null>(null);
  const [propertyOptions, setPropertyOptions] = useState<WorldPropertyOption[]>([]);
  const [referenceAnchors, setReferenceAnchors] = useState<WorldReferenceAnchor[]>([]);
  const [referenceSeeds, setReferenceSeeds] = useState<WorldReferenceSeedBundle>(createEmptyWorldReferenceSeedBundle());
  const [selectedReferenceSeedIds, setSelectedReferenceSeedIds] = useState<WorldReferenceSeedSelection>(
    createEmptyWorldReferenceSeedSelection(),
  );
  const [selectedTemplateKey, setSelectedTemplateKey] = useState("custom");
  const [selectedDimensions, setSelectedDimensions] = useState<Record<string, boolean>>(DEFAULT_DIMENSIONS);
  const [selectedClassicElements, setSelectedClassicElements] = useState<string[]>([]);
  const [selectedPropertyIds, setSelectedPropertyIds] = useState<string[]>([]);
  const [selectedPropertyChoices, setSelectedPropertyChoices] = useState<Record<string, string>>({});
  const [propertyDetails, setPropertyDetails] = useState<Record<string, string>>({});
  const [inspirationSourceMeta, setInspirationSourceMeta] = useState<{
    extracted: boolean;
    originalLength: number;
    chunkCount: number;
  } | null>(null);
  const [skeletonPreset, setSkeletonPreset] = useState<WorldSkeletonPreset>("standard");
  const [skeletonCounts, setSkeletonCounts] = useState<WorldSkeletonGenerationCounts>(
    WORLD_SKELETON_PRESET_COUNTS.standard,
  );
  const [skeleton, setSkeleton] = useState<WorldSkeletonGenerationPayload | null>(null);

  const {
    genreTreeQuery,
    genreOptions,
    selectedGenre,
    isReferenceMode,
    effectiveKnowledgeDocumentIds,
    preserveElements,
    allowedChanges,
    forbiddenElements,
    matchedTemplateWorldType,
    worldTypeAnalysisHint,
    selectedTemplate,
  } = useWorldGeneratorDerivedState({
    selectedGenreId,
    inspirationMode,
    selectedKnowledgeDocumentIds,
    preserveText,
    allowedChangesText,
    forbiddenText,
    selectedTemplateKey,
    propertyOptions,
  });
  const resetGeneratedState = () => {
    setConcept(null);
    setPropertyOptions([]);
    setReferenceAnchors([]);
    setReferenceSeeds(createEmptyWorldReferenceSeedBundle());
    setSelectedReferenceSeedIds(createEmptyWorldReferenceSeedSelection());
    setSelectedTemplateKey("custom");
    setSelectedClassicElements([]);
    setSelectedPropertyIds([]);
    setSelectedPropertyChoices({});
    setPropertyDetails({});
    setInspirationSourceMeta(null);
    setSkeleton(null);
  };
  const analyzeStream = useSSE({
    onDone: async (fullContent) => {
      try {
        const response = JSON.parse(fullContent) as WorldInspirationAnalysisResult;
        const nextConcept = response?.conceptCard;
        const nextPropertyOptions = response.propertyOptions ?? [];
        const nextReferenceSeeds = response.referenceSeeds ?? createEmptyWorldReferenceSeedBundle();
        const defaultPropertySelection = buildDefaultPropertySelectionState(nextPropertyOptions);

        if (!nextConcept) {
        throw new Error(uiI18n.t("presentation.missingConcept",{ns:"worlds"}));
        }

        setConcept(nextConcept);
        setPropertyOptions(nextPropertyOptions);
        setReferenceAnchors(response.referenceAnchors ?? []);
        setReferenceSeeds(nextReferenceSeeds);
        setSelectedTemplateKey(nextConcept.templateKey || "custom");
        setSelectedPropertyIds(defaultPropertySelection.selectedIds);
        setSelectedPropertyChoices(defaultPropertySelection.selectedChoiceIds);
        setSelectedReferenceSeedIds(buildDefaultReferenceSeedSelection(nextReferenceSeeds));
        setPropertyDetails({});
        setInspirationSourceMeta(response.sourceMeta ?? null);
        setSkeleton(null);
        setStep(2);
      } catch (error) {
      const message = error instanceof Error ? error.message : uiI18n.t("presentation.analysisParseFailed",{ns:"worlds"});
        toast.error(message);
      }
    },
  });
  useEffect(() => {
    if (analyzeStream.error) {
      toast.error(analyzeStream.error);
    }
  }, [analyzeStream.error]);
  const canAnalyze =
    !analyzeStream.isStreaming
    && Boolean(selectedGenre)
    && (
      inspirationMode === "random"
      || (isReferenceMode
        ? Boolean(inspirationText.trim() || effectiveKnowledgeDocumentIds.length > 0)
        : Boolean(inspirationText.trim()))
    );
  const handleAnalyze = () => {
    resetGeneratedState();
    void analyzeStream.start(WORLD_INSPIRATION_ANALYZE_STREAM_PATH, {
      input: inspirationText,
      mode: inspirationMode,
      genreId: selectedGenre?.id,
      worldType: worldTypeAnalysisHint || undefined,
      knowledgeDocumentIds: effectiveKnowledgeDocumentIds,
      referenceMode: isReferenceMode ? referenceMode : undefined,
      preserveElements: isReferenceMode ? preserveElements : undefined,
      allowedChanges: isReferenceMode ? allowedChanges : undefined,
      forbiddenElements: isReferenceMode ? forbiddenElements : undefined,
      refinementLevel: optionRefinementLevel,
      optionsCount,
      provider: llm.provider,
      model: llm.model,
    });
  };
  const buildGenerationBlueprint = (): WorldGenerationBlueprint => {
      const selectedPropertySelections = selectedPropertyIds
        .map((optionId) => {
          const option = propertyOptions.find((item) => item.id === optionId);
          if (!option) {
            return null;
          }
          const selectedChoice = option.choices?.find((choice) => choice.id === selectedPropertyChoices[option.id]);
          return {
            optionId: option.id,
            name: option.name,
            description: option.description,
            targetLayer: option.targetLayer,
            detail: propertyDetails[option.id]?.trim() || null,
            choiceId: selectedChoice?.id ?? null,
            choiceLabel: selectedChoice?.label ?? null,
            choiceSummary: selectedChoice?.summary ?? null,
            source: option.source,
            libraryItemId: option.libraryItemId ?? null,
            sourceCategory: option.sourceCategory ?? null,
          };
        })
        .filter((item): item is NonNullable<typeof item> => Boolean(item));

      return {
        version: 1,
        classicElements: selectedClassicElements,
        propertySelections: selectedPropertySelections,
        referenceContext: buildReferenceContext(),
      };
  };
  const buildReferenceContext = (): WorldReferenceContext | null => {
    return isReferenceMode
      ? {
        mode: referenceMode,
        preserveElements,
        allowedChanges,
        forbiddenElements,
        anchors: referenceAnchors,
        referenceSeeds,
        selectedSeedIds: selectedReferenceSeedIds,
      }
      : null;
  };
  const generateSkeletonMutation = useMutation({
    mutationFn: async () => {
      const response = await generateWorldSkeleton({
        idea: [
          inspirationText.trim(),
          concept?.summary ? `概念卡：${concept.summary}` : "",
        ].filter(Boolean).join("\n\n") || "生成一个可用于小说创作的世界样本。",
        genreId: selectedGenre?.id,
        worldType: selectedGenre?.path || concept?.worldType || matchedTemplateWorldType || selectedTemplate?.worldType || "自定义",
        template: selectedTemplate?.name ?? "自定义",
        referenceContext: buildReferenceContext(),
        blueprint: buildGenerationBlueprint(),
        options: {
          preset: skeletonPreset,
          counts: skeletonCounts,
        },
        provider: llm.provider,
        model: llm.model,
      });
      return response.data;
    },
    onSuccess: (payload) => {
      setSkeleton(payload ?? null);
      setStep(3);
    },
  });
  const finalizeMutation = useMutation({
    mutationFn: async () => {
      if (!skeleton) {
        throw new Error(uiI18n.t("presentation.missingSkeleton",{ns:"worlds"}));
      }
      const blueprint = buildGenerationBlueprint();
      return createWorld({
        name: worldName.trim() || skeleton.concept.name || "未命名世界",
        description: skeleton.structuredData.profile.summary || skeleton.concept.oneSentence,
        worldType: selectedGenre?.path || concept?.worldType || matchedTemplateWorldType || selectedTemplate?.worldType || "自定义",
        templateKey: selectedTemplate?.key ?? "custom",
        selectedDimensions: JSON.stringify(selectedDimensions),
        selectedElements: serializeWorldGenerationBlueprint(blueprint),
        knowledgeDocumentIds: effectiveKnowledgeDocumentIds,
        structure: skeleton.structuredData,
        bindingSupport: skeleton.bindingSupport,
      });
    },
    onSuccess: async (response) => {
      const createdId = response.data?.id;
      await queryClient.invalidateQueries({ queryKey: queryKeys.worlds.all });
      if (createdId) {
        await queryClient.invalidateQueries({ queryKey: queryKeys.worlds.detail(createdId) });
        void navigate(`/worlds/${createdId}/workspace`);
      }
    },
  });
  const handlePresetChange = (preset: WorldSkeletonPreset) => {
    setSkeletonPreset(preset);
    setSkeletonCounts(WORLD_SKELETON_PRESET_COUNTS[preset]);
    setSkeleton(null);
  };
  const handleCountChange = (key: keyof WorldSkeletonGenerationCounts, value: number) => {
    setSkeletonCounts((prev) => ({ ...prev, [key]: value }));
    setSkeleton(null);
  };
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-wrap flex-row items-center justify-between gap-3">
          <CardTitle>{uiI18n.t("createWorldSample", {ns: "worlds"})}</CardTitle>
          <ActiveRouteModelPill taskType="planner" compact />
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-2 md:grid-cols-4">
            <Button variant={step === 1 ? "default" : "secondary"} onClick={() => setStep(1)}>{uiI18n.t("worldIntent", {ns: "worlds"})}</Button>
            <Button variant={step === 2 ? "default" : "secondary"} onClick={() => setStep(2)} disabled={!concept}>{uiI18n.t("worldScale", {ns: "worlds"})}</Button>
            <Button variant={step === 3 ? "default" : "secondary"} onClick={() => setStep(3)} disabled={!skeleton}>{uiI18n.t("structurePreview", {ns: "worlds"})}</Button>
            <Button variant={step === 4 ? "default" : "secondary"} onClick={() => setStep(4)} disabled={!skeleton}>{uiI18n.t("saveWorld", {ns: "worlds"})}</Button>
          </div>

          {step === 1 ? (
            <WorldGeneratorStepOne
              worldName={worldName}
              selectedGenreId={selectedGenreId}
              selectedGenre={selectedGenre}
              genreOptions={genreOptions}
              genreLoading={genreTreeQuery.isLoading}
              inspirationMode={inspirationMode}
              referenceMode={referenceMode}
              selectedKnowledgeDocumentIds={selectedKnowledgeDocumentIds}
              preserveText={preserveText}
              allowedChangesText={allowedChangesText}
              forbiddenText={forbiddenText}
              inspirationText={inspirationText}
              optionRefinementLevel={optionRefinementLevel}
              optionsCount={optionsCount}
              canAnalyze={canAnalyze}
              analyzeStreaming={analyzeStream.isStreaming}
              analyzeButtonLabel={
                analyzeStream.isStreaming
            ? (analyzeStream.latestRun?.message ?? uiI18n.t("presentation.analyzing",{ns:"worlds"}))
            : (isReferenceMode ? uiI18n.t("presentation.extractReference",{ns:"worlds"}) : uiI18n.t("presentation.generateConcept",{ns:"worlds"}))
              }
              analyzeProgressMessage={analyzeStream.latestRun?.message}
              inspirationSourceMeta={inspirationSourceMeta}
              concept={concept}
              propertyOptionsCount={propertyOptions.length}
              referenceAnchors={referenceAnchors}
              onWorldNameChange={setWorldName}
              onGenreChange={(value) => {
                setSelectedGenreId(value);
                resetGeneratedState();
              }}
              onOpenGenreManager={() => void navigate("/genres")}
              onInspirationModeChange={(value) => {
                setInspirationMode(value);
                setSelectedClassicElements([]);
                if (value !== "reference") {
                  setSelectedKnowledgeDocumentIds([]);
                }
                resetGeneratedState();
              }}
              onKnowledgeDocumentIdsChange={(ids) => {
                setSelectedKnowledgeDocumentIds(ids);
                setInspirationSourceMeta(null);
              }}
              onReferenceModeChange={(value) => {
                setReferenceMode(value);
                resetGeneratedState();
              }}
              onPreserveTextChange={(value) => {
                setPreserveText(value);
                setInspirationSourceMeta(null);
              }}
              onAllowedChangesTextChange={(value) => {
                setAllowedChangesText(value);
                setInspirationSourceMeta(null);
              }}
              onForbiddenTextChange={(value) => {
                setForbiddenText(value);
                setInspirationSourceMeta(null);
              }}
              onInspirationTextChange={(value) => {
                setInspirationText(value);
                setInspirationSourceMeta(null);
              }}
              onOptionRefinementLevelChange={setOptionRefinementLevel}
              onOptionsCountChange={(value) => setOptionsCount(clampOptionsCount(value))}
              onAnalyze={handleAnalyze}
            />
          ) : null}

          {step === 2 ? (
            <>
              {propertyOptions.length > 0 ? (
                <fieldset className="space-y-3" disabled={generateSkeletonMutation.isPending}>
                  <legend className="font-medium">{uiI18n.t("chooseSkeletonProperties", { ns: "worlds" })}</legend>
                  <WorldPropertyOptionSelector
                    options={propertyOptions}
                    selectedIds={selectedPropertyIds}
                    selectedChoiceIds={selectedPropertyChoices}
                    details={propertyDetails}
                    onToggle={(id, checked) => setSelectedPropertyIds((prev) => checked ? [...prev, id] : prev.filter((item) => item !== id))}
                    onChoiceSelect={(id, choice) => setSelectedPropertyChoices((prev) => ({ ...prev, [id]: choice }))}
                    onDetailChange={(id, detail) => setPropertyDetails((prev) => ({ ...prev, [id]: detail }))}
                  />
                </fieldset>
              ) : null}
              <WorldGeneratorStepTwo
                preset={skeletonPreset}
                counts={skeletonCounts}
                generating={generateSkeletonMutation.isPending}
                onPresetChange={handlePresetChange}
                onCountChange={handleCountChange}
                onGenerateSkeleton={() => generateSkeletonMutation.mutate()}
              />
            </>
          ) : null}

          {(step === 3 || step === 4) && skeleton ? (
            <WorldGeneratorStepThree
              skeleton={skeleton}
              savePending={finalizeMutation.isPending}
              onBackToScale={() => setStep(2)}
              onSave={() => finalizeMutation.mutate()}
            />
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
