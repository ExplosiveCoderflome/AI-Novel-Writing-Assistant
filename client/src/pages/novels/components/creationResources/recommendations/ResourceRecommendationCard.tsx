import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useEffect, useRef, useState } from "react";
import { createUiFeedback, presentUiFeedback, type UiFeedback } from "@/i18n";
import { useMutation } from "@tanstack/react-query";
import type { NovelCreateResourceRecommendation } from "@ai-novel/shared/types/novelResourceRecommendation";
import { recommendNovelCreateResources } from "@/api/novel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useLLMStore } from "@/store/llmStore";
import {
  matchesAppliedResourceRecommendation,
  type NovelBasicFormState,
} from "../../../novelBasicInfo.shared";

interface NovelCreateResourceRecommendationCardProps {
  basicForm: NovelBasicFormState;
  onApplySuggestion: (patch: Partial<NovelBasicFormState>) => void;
  onApplyRecommendation?: (recommendation: NovelCreateResourceRecommendation) => void;
  initialRecommendation?: NovelCreateResourceRecommendation | null;
  contextHint?: string;
}

function buildRecommendationSignature(basicForm: NovelBasicFormState, contextHint?: string): string {
  return JSON.stringify({
    title: basicForm.title.trim(),
    description: basicForm.description.trim(),
    contextHint: contextHint?.trim() ?? "",
    targetAudience: basicForm.targetAudience.trim(),
    bookSellingPoint: basicForm.bookSellingPoint.trim(),
    competingFeel: basicForm.competingFeel.trim(),
    first30ChapterPromise: basicForm.first30ChapterPromise.trim(),
    commercialTagsText: basicForm.commercialTagsText.trim(),
    styleTone: basicForm.styleTone.trim(),
    writingLanguage: basicForm.writingLanguage,
    writingMode: basicForm.writingMode,
    projectMode: basicForm.projectMode,
    narrativePov: basicForm.narrativePov,
    pacePreference: basicForm.pacePreference,
    emotionIntensity: basicForm.emotionIntensity,
    aiFreedom: basicForm.aiFreedom,
    powerSystemPreference: basicForm.powerSystemPreference,
    genreId: basicForm.genreId,
    primaryStoryModeId: basicForm.primaryStoryModeId,
    secondaryStoryModeId: basicForm.secondaryStoryModeId,
  });
}

function hasRecommendationContext(basicForm: NovelBasicFormState, contextHint?: string): boolean {
  return [
    contextHint ?? "",
    basicForm.title,
    basicForm.description,
    basicForm.targetAudience,
    basicForm.bookSellingPoint,
    basicForm.competingFeel,
    basicForm.first30ChapterPromise,
    basicForm.commercialTagsText,
    basicForm.styleTone,
  ].some((item) => item.trim().length > 0);
}

function matchesRecommendation(
  basicForm: NovelBasicFormState,
  recommendation: NovelCreateResourceRecommendation | null,
): boolean {
  return matchesAppliedResourceRecommendation(basicForm, recommendation);
}

export default function NovelCreateResourceRecommendationCard(
  props: NovelCreateResourceRecommendationCardProps,
) {
  useUiTranslation("novelCreateResourceRecommendationCard");
  const {
    basicForm,
    onApplySuggestion,
    onApplyRecommendation,
    initialRecommendation = null,
    contextHint = "",
  } = props;
  const llm = useLLMStore();
  const [recommendation, setRecommendation] = useState<NovelCreateResourceRecommendation | null>(initialRecommendation);
  const [message, setMessage] = useState<UiFeedback>("");
  const [recommendedSignature, setRecommendedSignature] = useState("");

  const trimmedContextHint = contextHint.trim();
  const currentSignature = buildRecommendationSignature(basicForm, trimmedContextHint);
  const latestSignatureRef = useRef(currentSignature);
  latestSignatureRef.current = currentSignature;
  useEffect(() => {
    if (!initialRecommendation) return;
    setRecommendation((current) => (
      current?.recommendedAt === initialRecommendation.recommendedAt ? current : initialRecommendation
    ));
    setRecommendedSignature((current) => current || latestSignatureRef.current);
  }, [initialRecommendation]);
  const canRecommend = hasRecommendationContext(basicForm, trimmedContextHint);
  const hasAppliedRecommendation = matchesRecommendation(basicForm, recommendation);
  const recommendationIsStale = Boolean(recommendation && recommendedSignature && recommendedSignature !== currentSignature);

  const recommendMutation = useMutation({
    mutationFn: () => recommendNovelCreateResources({
      title: basicForm.title || undefined,
      description: basicForm.description || trimmedContextHint || undefined,
      targetAudience: basicForm.targetAudience || undefined,
      bookSellingPoint: basicForm.bookSellingPoint || undefined,
      competingFeel: basicForm.competingFeel || undefined,
      first30ChapterPromise: basicForm.first30ChapterPromise || undefined,
      commercialTags: basicForm.commercialTagsText
        .split(/[，,]/)
        .map((item) => item.trim())
        .filter(Boolean),
      genreId: basicForm.genreId || undefined,
      primaryStoryModeId: basicForm.primaryStoryModeId || undefined,
      secondaryStoryModeId: basicForm.secondaryStoryModeId || undefined,
      writingLanguage: basicForm.writingLanguage,
      writingMode: basicForm.writingMode,
      projectMode: basicForm.projectMode,
      narrativePov: basicForm.narrativePov,
      pacePreference: basicForm.pacePreference,
      styleTone: basicForm.styleTone || undefined,
      emotionIntensity: basicForm.emotionIntensity,
      aiFreedom: basicForm.aiFreedom,
      provider: llm.provider,
      model: llm.model,
      temperature: 0.3,
    }),
    onSuccess: (response) => {
      setRecommendation(response.data ?? null);
      setRecommendedSignature(currentSignature);
      setMessage("");
    },
    onError: (error) => {
      setMessage(error instanceof Error ? error : createUiFeedback(
        "novelCreateResourceRecommendationCard:presentation.recommendationFailed",
        "AI 推荐资源组合失败，请稍后再试。",
      ));
    },
  });

  return (
    <div className="space-y-4 pt-1">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div className="space-y-1">
          <div className="text-sm font-semibold text-foreground">{uiI18n.t("recommendAStartingFoundation", {ns: "novelCreateResourceRecommendationCard"})}</div>
          <div className="text-sm leading-6 text-muted-foreground">{uiI18n.t("describeAnIdeaSellingPointOrPromiseForThe", {ns: "novelCreateResourceRecommendationCard"})}</div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            onClick={() => recommendMutation.mutate()}
            disabled={!canRecommend || recommendMutation.isPending}
          >
            {recommendMutation.isPending ? uiI18n.t("recommending", {ns: "novelCreateResourceRecommendationCard"}) : recommendation ? uiI18n.t("recommendAgain", {ns: "novelCreateResourceRecommendationCard"}) : uiI18n.t("recommendResourcesWithAi", {ns: "novelCreateResourceRecommendationCard"})}
          </Button>
          {hasAppliedRecommendation ? (
            <Badge variant="outline">{uiI18n.t("appliedToThisForm", {ns: "novelCreateResourceRecommendationCard"})}</Badge>
          ) : null}
        </div>
      </div>

      {!canRecommend ? (
        <div className="text-sm text-muted-foreground">{uiI18n.t("addAnIdeaSynopsisAudienceSellingPointOrPromise", {ns: "novelCreateResourceRecommendationCard"})}</div>
      ) : null}

      {recommendation ? (
        <div className="space-y-3">
          <div className="text-sm leading-6 text-muted-foreground">
            {recommendation.summary}
          </div>

          {recommendationIsStale ? (
            <div className="rounded-md bg-amber-500/10 px-3 py-2 text-sm text-amber-800">{uiI18n.t("theBookSetupHasChangedRequestNewRecommendationsTo", {ns: "novelCreateResourceRecommendationCard"})}</div>
          ) : null}

          <div className="grid gap-3 lg:grid-cols-3">
            <div className="rounded-lg bg-muted/15 p-3">
              <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{uiI18n.t("recommendedGenreFoundation", {ns: "novelCreateResourceRecommendationCard"})}</div>
              <div className="mt-1 text-sm font-semibold text-foreground">{recommendation.genre.path}</div>
              <div className="mt-2 text-xs leading-5 text-muted-foreground">{recommendation.genre.reason}</div>
            </div>

            <div className="rounded-lg bg-muted/15 p-3">
              <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{uiI18n.t("recommendedPrimaryProgression", {ns: "novelCreateResourceRecommendationCard"})}</div>
              <div className="mt-1 text-sm font-semibold text-foreground">{recommendation.primaryStoryMode.path}</div>
              <div className="mt-2 text-xs leading-5 text-muted-foreground">{recommendation.primaryStoryMode.reason}</div>
            </div>

            <div className="rounded-lg bg-muted/15 p-3">
              <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{uiI18n.t("recommendedSecondaryProgression", {ns: "novelCreateResourceRecommendationCard"})}</div>
              {recommendation.secondaryStoryMode ? (
                <>
                  <div className="mt-1 text-sm font-semibold text-foreground">{recommendation.secondaryStoryMode.path}</div>
                  <div className="mt-2 text-xs leading-5 text-muted-foreground">{recommendation.secondaryStoryMode.reason}</div>
                </>
              ) : (
                <div className="mt-2 text-xs leading-5 text-muted-foreground">{uiI18n.t("startWithThePrimaryProgressionBeforeAddingMoreElements", {ns: "novelCreateResourceRecommendationCard"})}</div>
              )}
            </div>
          </div>

          {recommendation.caution ? (
            <div className="text-sm text-muted-foreground"><UiText namespace="novelCreateResourceRecommendationCard" messageKey="noteCaution" values={{caution: (recommendation.caution)}} /></div>
          ) : null}

          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button
              type="button"
              variant={hasAppliedRecommendation ? "secondary" : "default"}
              onClick={() => {
                onApplySuggestion({
                  genreId: recommendation.genre.id,
                  primaryStoryModeId: recommendation.primaryStoryMode.id,
                  secondaryStoryModeId: recommendation.secondaryStoryMode?.id ?? "",
                  ...(recommendation.powerSystem?.mode ? { powerSystemPreference: recommendation.powerSystem.mode } : {}),
                });
                onApplyRecommendation?.(recommendation);
                setMessage(createUiFeedback(
                  "novelCreateResourceRecommendationCard:presentation.appliedRecommendation",
                  "已将 AI 推荐的题材基底和推进模式填入当前表单。你可以继续微调，也可以直接进入 AI 自动导演。",
                ));
              }}
            >
              {hasAppliedRecommendation ? uiI18n.t("applied", {ns: "novelCreateResourceRecommendationCard"}) : uiI18n.t("applyToThisForm", {ns: "novelCreateResourceRecommendationCard"})}
            </Button>
          </div>
        </div>
      ) : null}

      {message ? (
        <div className="text-sm text-muted-foreground">
          {presentUiFeedback(message)}
        </div>
      ) : null}
    </div>
  );
}
