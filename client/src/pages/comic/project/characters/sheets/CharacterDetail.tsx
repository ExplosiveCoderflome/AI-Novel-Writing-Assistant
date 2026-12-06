import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Image as ImageIcon, Loader2, RefreshCw, Smile, Sparkles, Wand2 } from "lucide-react";
import { characterExpressionImageUrl, characterSheetImageUrl, prepareCharacterExpressionSheet, prepareCharacterSheet, generateCharacterExpressionSheet, generateCharacterSheet, type GenerateCharacterSheetOptions, type ComicCharacter } from "@/api/comic";
import { ImageGenerationConfirmDialog } from "@/components/image/ImageGenerationConfirmDialog";
import { useImageGenerationFlow } from "@/components/image/useImageGenerationFlow";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import {parseSheetData,getExpressionData} from "../domain/sheetData";
import {getVisualAnchorText,buildRecommendedSheetPrompt} from "../domain/appearance";
import {CharacterStatusBadges} from "../presentation/CharacterList";
import {GenderSelector} from "../appearance/GenderSelector";
import {VisualAnchorEditor} from "../appearance/VisualAnchorEditor";
import {AssetSection} from "../assets/AssetSection";

export function CharacterDetail({
  character,
  provider,
}: {
  character: ComicCharacter;
  provider: string;
}) {
  useUiTranslation("comicCharacters");
  const queryClient = useQueryClient();
  const [showSheetTuning, setShowSheetTuning] = useState(false);
  const [draftPrompt, setDraftPrompt] = useState("");
  const [useCurrentImageAsReference, setUseCurrentImageAsReference] = useState(true);
  const [lockAppearance, setLockAppearance] = useState(true);
  const [appearanceOverride, setAppearanceOverride] = useState("");

  const sheetData = parseSheetData(character);
  const expressionData = getExpressionData(sheetData);
  const visualAnchorText = getVisualAnchorText(character);
  const recommendedSheetPrompt = buildRecommendedSheetPrompt(character);
  const hasSheet = sheetData.status === "done";
  const sheetFlow = useImageGenerationFlow();
  const expressionFlow = useImageGenerationFlow();

  const startSheetGeneration = (options?: GenerateCharacterSheetOptions) => {
    sheetFlow.start({
      prepare: () => prepareCharacterSheet(character.id, provider || undefined, options),
      generate: (overrides) => generateCharacterSheet(character.id, provider || undefined, options, overrides),
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: ["comic", "project"] });
        toast.success(uiI18n.t("presentation.designGenerated", {ns:"comicCharacters",name:character.name}));
        setShowSheetTuning(false);
      },
    });
  };

  const startExpressionGeneration = () => {
    expressionFlow.start({
      prepare: () => prepareCharacterExpressionSheet(character.id, provider || undefined),
      generate: (overrides) => generateCharacterExpressionSheet(character.id, provider || undefined, overrides),
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: ["comic", "project"] });
        toast.success(uiI18n.t("presentation.expressionsGenerated", {ns:"comicCharacters",name:character.name}));
      },
    });
  };

  const isGenerating = sheetFlow.dialogProps.loading || sheetFlow.dialogProps.submitting || sheetData.status === "generating";
  const isExpressionGenerating = expressionFlow.dialogProps.loading || expressionFlow.dialogProps.submitting || expressionData.status === "generating";

  const openSheetTuning = () => {
    setDraftPrompt(sheetData.prompt?.trim() || recommendedSheetPrompt);
    setUseCurrentImageAsReference(true);
    setLockAppearance(true);
    setAppearanceOverride(visualAnchorText);
    setShowSheetTuning(true);
  };

  return (
    <>
      <ImageGenerationConfirmDialog {...sheetFlow.dialogProps} />
      <ImageGenerationConfirmDialog {...expressionFlow.dialogProps} />
      <section className="min-w-0 overflow-hidden rounded-lg border bg-background">
      <div className="flex flex-col gap-3 border-b px-4 py-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="truncate text-lg font-semibold">{character.name}</h2>
            <GenderSelector character={character} />
          </div>
          {character.persona && (
            <p className="mt-1 max-w-3xl text-sm leading-relaxed text-muted-foreground">{character.persona}</p>
          )}
        </div>
        <CharacterStatusBadges sheetData={sheetData} expressionData={expressionData} />
      </div>

      <div className="grid min-h-[560px] lg:grid-cols-[minmax(0,1.35fr)_minmax(320px,0.65fr)]">
        <div className="min-w-0 border-b lg:border-b-0 lg:border-r">
          <div className="border-b px-4 py-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-medium">{uiI18n.t("mainCharacterTurnaround", {ns: "comicCharacters"})}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">{uiI18n.t("frontSideBackAndFaceCloseUpViewsDefine", {ns: "comicCharacters"})}</p>
              </div>
              {hasSheet && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={isGenerating || showSheetTuning}
                  onClick={openSheetTuning}
                >
                  <Wand2 className="h-4 w-4" />
                  {uiI18n.t("adjustTurnaround", {ns: "comicCharacters"})}</Button>
              )}
            </div>
          </div>

          <div className="flex min-h-[360px] items-center justify-center bg-muted/30 p-4">
            {hasSheet ? (
              <img
                src={characterSheetImageUrl(character.id, sheetData.generatedAt ?? sheetData.version)}
                alt={uiI18n.t("designSheet", {ns: "comicCharacters", name: uiTextValue((character.name), "template")})}
                className="max-h-[520px] w-full rounded-md object-contain"
              />
            ) : isGenerating ? (
              <div className="flex flex-col items-center gap-2 text-muted-foreground">
                <Loader2 className="h-8 w-8 animate-spin" />
                <span className="text-sm">{uiI18n.t("generatingTurnaround", {ns: "comicCharacters"})}</span>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-3 text-muted-foreground">
                <ImageIcon className="h-10 w-10 opacity-40" />
                <div className="text-center">
                  <p className="text-sm font-medium text-foreground">{uiI18n.t("noTurnaroundYet", {ns: "comicCharacters"})}</p>
                  <p className="mt-1 text-xs">{uiI18n.t("generateTheMainDesignSheetBeforeCreatingExpressionSheets", {ns: "comicCharacters"})}</p>
                </div>
                <Button type="button" size="sm" disabled={isGenerating} onClick={() => startSheetGeneration(undefined)}>
                  <Sparkles className="h-4 w-4" />
                  {uiI18n.t("generateTurnaround", {ns: "comicCharacters"})}</Button>
              </div>
            )}
          </div>

          {sheetData.status === "error" && (
            <div className="border-t bg-destructive/10 px-4 py-3 text-xs text-destructive">{sheetData.error}</div>
          )}

          <div className="border-t px-4 py-3">
            <div className="mb-2 flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-medium">{uiI18n.t("expressionDesignSheet", {ns: "comicCharacters"})}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">{uiI18n.t("commonExpressionsAreUsedAsEmotionReferencesDuringPanel", {ns: "comicCharacters"})}</p>
              </div>
              <Button
                type="button"
                size="sm"
                variant={expressionData.status === "done" ? "outline" : "secondary"}
                disabled={!hasSheet || isExpressionGenerating}
                onClick={startExpressionGeneration}
              >
                {isExpressionGenerating ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    {uiI18n.t("generating2", {ns: "comicCharacters"})}</>
                ) : expressionData.status === "done" ? (
                  <>
                    <RefreshCw className="h-4 w-4" />
                    {uiI18n.t("updateExpressionSheet", {ns: "comicCharacters"})}</>
                ) : (
                  <>
                    <Smile className="h-4 w-4" />
                    {uiI18n.t("generateExpressionSheet", {ns: "comicCharacters"})}</>
                )}
              </Button>
            </div>
            {expressionData.status === "done" ? (
              <div className="overflow-hidden rounded-md border bg-muted">
                <img
                  src={characterExpressionImageUrl(character.id, expressionData.generatedAt ?? expressionData.version)}
                  alt={uiI18n.t("expressionSheet3", {ns: "comicCharacters", name: uiTextValue((character.name), "template")})}
                  className="max-h-56 w-full object-contain"
                  loading="lazy"
                />
              </div>
            ) : (
              <div className="flex min-h-24 items-center justify-center rounded-md border border-dashed bg-muted/30 px-3 py-4 text-center text-xs text-muted-foreground">
                {expressionData.status === "error"
                  ? expressionData.error ?? uiI18n.t("expressionSheetGenerationFailed", {ns: "comicCharacters"})
                  : uiI18n.t("generateATurnaroundFirstThenCreateSixCoreExpressions", {ns: "comicCharacters"})}
              </div>
            )}
          </div>
        </div>

        <aside className="min-w-0">
          <VisualAnchorEditor character={character} />


          <div className="border-b px-4 py-3">
            <p className="text-sm font-medium">{uiI18n.t("turnaroundPrompt", {ns: "comicCharacters"})}</p>
            <div className="mt-2 max-h-48 overflow-y-auto rounded-md border bg-muted/20 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
              {sheetData.prompt || recommendedSheetPrompt}
            </div>
          </div>

          <div className="px-4 py-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-medium">{uiI18n.t("refineTurnaround", {ns: "comicCharacters"})}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">{uiI18n.t("editThePromptAndRegenerateASuccessfulResultReplaces", {ns: "comicCharacters"})}</p>
              </div>
            </div>

            {hasSheet ? (
              showSheetTuning ? (
                <div className="mt-3 space-y-3">
                  <div className="rounded-md border bg-muted/30 px-3 py-2">
                    <div className="flex items-center justify-between gap-3">
                      <p className="text-xs font-medium">{uiI18n.t("editablePrompt", {ns: "comicCharacters"})}</p>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-xs"
                        disabled={isGenerating}
                        onClick={() => setDraftPrompt(recommendedSheetPrompt)}
                      >{uiI18n.t("restoreRecommendedPrompt", {ns: "comicCharacters"})}</Button>
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{uiI18n.t("refineTheStyleCostumeDetailsOrPoseTheAppearance", {ns: "comicCharacters"})}</p>
                  </div>
                  <textarea
                    className="min-h-[180px] w-full resize-y rounded-md border bg-background px-3 py-2 text-xs leading-relaxed"
                    value={draftPrompt}
                    placeholder={uiI18n.t("enterThePromptForThisTurnaround", {ns: "comicCharacters"})}
                    disabled={isGenerating}
                    onChange={(event) => setDraftPrompt(event.target.value)}
                  />
                  {!sheetData.prompt && (
                    <p className="text-xs text-muted-foreground">{uiI18n.t("refineTheRecommendedPromptThenGenerate", {ns: "comicCharacters"})}</p>
                  )}
                  <div className="space-y-2 rounded-md border bg-background px-3 py-2">
                    <label className="flex items-start gap-2 text-xs text-muted-foreground">
                      <input
                        type="checkbox"
                        className="mt-0.5"
                        checked={useCurrentImageAsReference}
                        disabled={isGenerating}
                        onChange={(event) => setUseCurrentImageAsReference(event.target.checked)}
                      />
                      <span>{uiI18n.t("useThisTurnaroundAsAReferenceImage", {ns: "comicCharacters"})}</span>
                    </label>
                    <label className="flex items-start gap-2 text-xs text-muted-foreground">
                      <input
                        type="checkbox"
                        className="mt-0.5"
                        checked={lockAppearance}
                        disabled={isGenerating}
                        onChange={(event) => setLockAppearance(event.target.checked)}
                      />
                      <span>{uiI18n.t("lockCharacterAppearance", {ns: "comicCharacters"})}</span>
                    </label>
                    {lockAppearance && (
                      <div className="space-y-1">
                        <textarea
                          className="min-h-16 w-full resize-y rounded-md border bg-muted/20 px-2 py-1.5 text-xs leading-relaxed"
                          value={appearanceOverride}
                          placeholder={uiI18n.t("addAppearanceDetailsToKeepConsistentSuchAsHairstyle", {ns: "comicCharacters"})}
                          disabled={isGenerating}
                          onChange={(event) => setAppearanceOverride(event.target.value)}
                        />
                        {!appearanceOverride.trim() && (
                          <p className="text-[11px] text-muted-foreground">{uiI18n.t("theseAppearanceDetailsTakePriorityDuringGeneration", {ns: "comicCharacters"})}</p>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <Button
                      type="button"
                      size="sm"
                      disabled={isGenerating}
                      onClick={() =>
                        startSheetGeneration({
                          prompt: draftPrompt,
                          useCurrentImageAsReference,
                          lockAppearance,
                          appearanceOverride,
                        })
                      }
                    >
                      {isGenerating ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          {uiI18n.t("generating2", {ns: "comicCharacters"})}</>
                      ) : (
                        <>
                          <Sparkles className="h-4 w-4" />
                          {uiI18n.t("generateRevisedSheet", {ns: "comicCharacters"})}</>
                      )}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={isGenerating}
                      onClick={() => setShowSheetTuning(false)}
                    >{uiI18n.t("cancel", {ns: "comicCharacters"})}</Button>
                  </div>
                </div>
              ) : (
                <Button
                  type="button"
                  className="mt-3 w-full"
                  variant="outline"
                  disabled={isGenerating}
                  onClick={openSheetTuning}
                >
                  <Wand2 className="h-4 w-4" />
                  {uiI18n.t("openPromptRefinement", {ns: "comicCharacters"})}</Button>
              )
            ) : (
              <div className="mt-3 rounded-md border border-dashed bg-muted/30 px-3 py-4 text-xs leading-relaxed text-muted-foreground">{uiI18n.t("generateATurnaroundToSaveItsPromptAndRefine", {ns: "comicCharacters"})}</div>
            )}
          </div>
        </aside>
      </div>

      <AssetSection character={character} provider={provider} />
      </section>
    </>
  );
}
