import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Character, CharacterCastOption, CharacterCastRole, CharacterGender } from "@ai-novel/shared/types/novel";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import AiButton from "@/components/common/AiButton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  applyCharacterCastOption,
  clearCharacterCastOptions,
  deleteCharacterCastOption,
  generateCharacterCastOptions,
  getCharacterCastOptions,
  getCharacterRelations,
} from "@/api/novel";
import { getNovelWorldSlice } from "@/api/novelWorldSlice";
import { queryKeys } from "@/api/queryKeys";
import SelectControl from "@/components/common/SelectControl";
import { characterFeedback, feedbackFromResponse, presentCharacterFeedback, type CharacterFeedback } from "../presentation/feedback";

interface CharacterCastOptionsSectionProps {
  novelId: string;
  characters: Character[];
  selectedCharacter?: Character;
  onSelectedCharacterChange: (id: string) => void;
  llmProvider?: LLMProvider;
  llmModel?: string;
}

const CAST_ROLE_LABELS: Record<CharacterCastRole, string> = {
  get protagonist(){return uiI18n.t("presentation.protagonist", {ns: "novelCharacterCastOptionsSection"});},
  get antagonist(){return uiI18n.t("presentation.antagonist", {ns: "novelCharacterCastOptionsSection"});},
  get ally(){return uiI18n.t("presentation.ally", {ns: "novelCharacterCastOptionsSection"});},
  get foil(){return uiI18n.t("presentation.foil", {ns: "novelCharacterCastOptionsSection"});},
  get mentor(){return uiI18n.t("presentation.mentor", {ns: "novelCharacterCastOptionsSection"});},
  get love_interest(){return uiI18n.t("presentation.loveInterest", {ns: "novelCharacterCastOptionsSection"});},
  get pressure_source(){return uiI18n.t("presentation.pressureSource", {ns: "novelCharacterCastOptionsSection"});},
  get catalyst(){return uiI18n.t("presentation.catalyst", {ns: "novelCharacterCastOptionsSection"});},
};

const CHARACTER_GENDER_LABELS: Record<CharacterGender, string> = {
  get male(){return uiI18n.t("presentation.male", {ns: "novelCharacterCastOptionsSection"});},
  get female(){return uiI18n.t("presentation.female", {ns: "novelCharacterCastOptionsSection"});},
  get other(){return uiI18n.t("presentation.other", {ns: "novelCharacterCastOptionsSection"});},
  get unknown(){return uiI18n.t("presentation.unknown", {ns: "novelCharacterCastOptionsSection"});},
};

function getCastRoleLabel(castRole?: CharacterCastRole | null): string {
  if (!castRole) {
    return uiI18n.t("presentation.uncategorized", {ns: "novelCharacterCastOptionsSection"});
  }
  return CAST_ROLE_LABELS[castRole] ?? castRole;
}

function getCharacterGenderLabel(gender?: CharacterGender | null): string {
  if (!gender) {
    return uiI18n.t("presentation.unknown", {ns: "novelCharacterCastOptionsSection"});
  }
  return CHARACTER_GENDER_LABELS[gender] ?? gender;
}

function getCharacterCastQualityWarnings(option: CharacterCastOption): string[] {
  const assessment = option.qualityAssessment;
  if (!assessment || assessment.autoApplicable) {
    return [];
  }
  const issueMessages = Array.from(
    new Set(assessment.issues.map((issue) => issue.message).filter((message) => message.trim().length > 0)),
  );
  if (issueMessages.length > 0) {
    return issueMessages;
  }
  return assessment.blockingReasons;
}

function buildCharacterCastApplyConfirmMessage(option: CharacterCastOption, warnings: string[]): string {
  const warningText = warnings
    .slice(0, 4)
    .map((warning, index) => `${index + 1}. ${warning}`)
    .join("\n");
  return [
    uiI18n.t("presentation.castMismatch", {ns: "novelCharacterCastOptionsSection", title: option.title}),
    warningText,
    uiI18n.t("presentation.confirmApplyDespiteWarnings", {ns: "novelCharacterCastOptionsSection"}),
  ].filter((line) => line.trim().length > 0).join("\n\n");
}

export default function CharacterCastOptionsSection(props: CharacterCastOptionsSectionProps) {
  useUiTranslation("novelCharacterCastOptionsSection");
  const { novelId, characters, selectedCharacter, onSelectedCharacterChange, llmProvider, llmModel } = props;
  const queryClient = useQueryClient();
  const [storyInput, setStoryInput] = useState("");
  const [statusMessage, setStatusMessage] = useState<CharacterFeedback>("");
  const statusText = presentCharacterFeedback(statusMessage);
  const [isPlannerExpanded, setIsPlannerExpanded] = useState(true);
  const [useWorldContext, setUseWorldContext] = useState(true);
  const [preferredWorldFaction, setPreferredWorldFaction] = useState("");
  const [forceWorldCompliance, setForceWorldCompliance] = useState(true);

  const castOptionsQuery = useQuery({
    queryKey: queryKeys.novels.characterCastOptions(novelId),
    queryFn: () => getCharacterCastOptions(novelId),
    enabled: Boolean(novelId),
  });

  const relationsQuery = useQuery({
    queryKey: queryKeys.novels.characterRelations(novelId),
    queryFn: () => getCharacterRelations(novelId),
    enabled: Boolean(novelId),
  });

  const worldSliceQuery = useQuery({
    queryKey: queryKeys.novels.worldSlice(novelId),
    queryFn: () => getNovelWorldSlice(novelId),
    enabled: Boolean(novelId) && useWorldContext,
  });

  const castOptions = castOptionsQuery.data?.data ?? [];
  const relations = relationsQuery.data?.data ?? [];
  const worldSliceView = worldSliceQuery.data?.data;
  const hasUsableWorld = Boolean(worldSliceView?.hasWorld);
  const hasWorldSlice = Boolean(worldSliceView?.slice);
  const activeWorldForces = worldSliceQuery.data?.data?.slice?.activeForces ?? [];
  const appliedOption = useMemo(
    () => castOptions.find((option) => option.status === "applied") ?? null,
    [castOptions],
  );
  const characterNameById = useMemo(
    () => new Map(characters.map((character) => [character.id, character.name])),
    [characters],
  );

  useEffect(() => {
    setIsPlannerExpanded(appliedOption == null);
  }, [appliedOption?.id]);

  async function refreshCastOptions() {
    await queryClient.invalidateQueries({ queryKey: queryKeys.novels.characterCastOptions(novelId) });
  }

  async function refreshAppliedCharacterWorkspace() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.novels.detail(novelId) }),
      queryClient.invalidateQueries({ queryKey: queryKeys.novels.characterCastOptions(novelId) }),
      queryClient.invalidateQueries({ queryKey: queryKeys.novels.characterRelations(novelId) }),
      queryClient.invalidateQueries({ queryKey: queryKeys.novels.characterDynamicsOverview(novelId) }),
      queryClient.invalidateQueries({ queryKey: queryKeys.novels.characterCandidates(novelId) }),
    ]);
  }

  function handleDeleteOption(option: CharacterCastOption) {
    const confirmed = window.confirm(
      option.status === "applied"
        ? uiI18n.t("presentation.confirmDeleteApplied", {ns: "novelCharacterCastOptionsSection", title: option.title})
        : uiI18n.t("presentation.confirmDelete", {ns: "novelCharacterCastOptionsSection", title: option.title}),
    );
    if (!confirmed) {
      return;
    }
    deleteMutation.mutate(option.id);
  }

  function handleRejectAll() {
    const confirmed = window.confirm(
      appliedOption
        ? uiI18n.t("presentation.confirmClearApplied", {ns: "novelCharacterCastOptionsSection"})
        : uiI18n.t("presentation.confirmClear", {ns: "novelCharacterCastOptionsSection", count: castOptions.length}),
    );
    if (!confirmed) {
      return;
    }
    clearMutation.mutate();
  }

  const filteredRelations = useMemo(() => {
    if (!selectedCharacter) {
      return relations.slice(0, 8);
    }
    return relations.filter(
      (relation) => relation.sourceCharacterId === selectedCharacter.id || relation.targetCharacterId === selectedCharacter.id,
    );
  }, [relations, selectedCharacter]);

  const generateMutation = useMutation({
    mutationFn: () =>
      generateCharacterCastOptions(novelId, {
        provider: llmProvider,
        model: llmModel,
        temperature: 0.6,
        storyInput: storyInput.trim() || undefined,
        useWorldContext,
        worldFocusHints: useWorldContext
          ? {
            preferFaction: preferredWorldFaction || undefined,
            forceCompliance: forceWorldCompliance,
          }
          : undefined,
      }),
    onSuccess: async (response) => {
      setStatusMessage(feedbackFromResponse(response, characterFeedback("novelCharacterCastOptionsSection", "generated", "角色阵容方案已生成。")));
      setIsPlannerExpanded(true);
      await refreshCastOptions();
    },
    onError: (error) => {
      setStatusMessage(error instanceof Error ? error : characterFeedback("novelCharacterCastOptionsSection", "generateFailed", "角色阵容方案生成失败。"));
    },
  });

  const applyMutation = useMutation({
    mutationFn: (input: { optionId: string; overrideQualityGate?: boolean }) => (
      applyCharacterCastOption(novelId, input.optionId, {
        overrideQualityGate: input.overrideQualityGate,
        provider: llmProvider,
        model: llmModel,
        temperature: 0.45,
      })
    ),
    onSuccess: async (response) => {
      const primaryCharacterId = response.data?.primaryCharacterId ?? "";
      if (primaryCharacterId) {
        onSelectedCharacterChange(primaryCharacterId);
      }
      const createdCount = response.data?.createdCount ?? 0;
      const updatedCount = response.data?.updatedCount ?? 0;
      const backgroundHint = characterFeedback("novelCharacterCastOptionsSection", "backgroundHint", "外显资料和角色动态会在后台补齐，稍后刷新角色资产即可查看。");
      setStatusMessage([
        response.data?.qualityOverrideApplied
          ? characterFeedback("novelCharacterCastOptionsSection", "appliedOverride", "已按你的确认应用这套阵容，同步 {{createdCount}} 个新角色，更新 {{updatedCount}} 个既有角色。", {createdCount, updatedCount})
          : feedbackFromResponse(response, characterFeedback("novelCharacterCastOptionsSection", "applied", "已同步 {{createdCount}} 个新角色，更新 {{updatedCount}} 个既有角色。", {createdCount, updatedCount})),
        backgroundHint,
      ]);
      setIsPlannerExpanded(false);
      await refreshAppliedCharacterWorkspace();
    },
    onError: (error) => {
      setStatusMessage(error instanceof Error ? error : characterFeedback("novelCharacterCastOptionsSection", "applyFailed", "角色阵容方案应用失败。"));
    },
  });

  function handleApplyOption(option: CharacterCastOption) {
    const qualityWarnings = getCharacterCastQualityWarnings(option);
    if (qualityWarnings.length > 0) {
      const confirmed = window.confirm(buildCharacterCastApplyConfirmMessage(option, qualityWarnings));
      if (!confirmed) {
        return;
      }
      applyMutation.mutate({ optionId: option.id, overrideQualityGate: true });
      return;
    }
    applyMutation.mutate({ optionId: option.id });
  }

  const deleteMutation = useMutation({
    mutationFn: (optionId: string) => deleteCharacterCastOption(novelId, optionId),
    onSuccess: async (response) => {
      if (response.data?.deletedAppliedOption) {
        setStatusMessage(characterFeedback("novelCharacterCastOptionsSection", "deletedApplied", "方案记录已删除；角色库和关系网中的对应数据会保留。"));
      } else {
        setStatusMessage(characterFeedback("novelCharacterCastOptionsSection", "deleted", "这套阵容方案已删除。"));
      }
      await refreshCastOptions();
    },
    onError: (error) => {
      setStatusMessage(error instanceof Error ? error : characterFeedback("novelCharacterCastOptionsSection", "deleteFailed", "删除阵容方案失败。"));
    },
  });

  const clearMutation = useMutation({
    mutationFn: () => clearCharacterCastOptions(novelId),
    onSuccess: async (response) => {
      const deletedCount = response.data?.deletedCount ?? 0;
      const deletedAppliedCount = response.data?.deletedAppliedCount ?? 0;
      if (deletedCount === 0) {
        setStatusMessage(characterFeedback("novelCharacterCastOptionsSection", "nothingToClear", "没有可清空的阵容方案。"));
      } else if (deletedAppliedCount > 0) {
        setStatusMessage(characterFeedback("novelCharacterCastOptionsSection", "clearedApplied", "已清空 {{count}} 套阵容方案记录；已同步的角色与关系不会自动回滚。", {count: deletedCount}));
      } else {
        setStatusMessage(characterFeedback("novelCharacterCastOptionsSection", "cleared", "已清空 {{count}} 套阵容方案。", {count: deletedCount}));
      }
      setIsPlannerExpanded(true);
      await refreshCastOptions();
    },
    onError: (error) => {
      setStatusMessage(error instanceof Error ? error : characterFeedback("novelCharacterCastOptionsSection", "clearFailed", "清空阵容方案失败。"));
    },
  });
  const isWorking =
    generateMutation.isPending
    || applyMutation.isPending
    || deleteMutation.isPending
    || clearMutation.isPending;

  return (
    <div className="space-y-4">
      <Card className={appliedOption && !isPlannerExpanded ? "border-border/60 bg-muted/15" : ""}>
        <CardHeader className="gap-3">
          <div className="flex flex-col gap-2 lg:flex-row lg:items-end lg:justify-between">
            <div className="space-y-1">
              <CardTitle>{uiI18n.t("aiCastPlans", {ns: "novelCharacterCastOptionsSection"})}</CardTitle>
              <div className="text-sm text-muted-foreground">{uiI18n.t("buildAnInitialCastOrPlanANewOne", {ns: "novelCharacterCastOptionsSection"})}</div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Badge variant="outline"><UiText namespace="novelCharacterCastOptionsSection" messageKey="castOptionsLengthNumber" values={{length: (castOptions.length)}} /></Badge>
              <Badge variant="outline"><UiText namespace="novelCharacterCastOptionsSection" messageKey="characterRelationshipsLengthNumber" values={{length: (relations.length)}} /></Badge>
              {appliedOption ? <Badge variant="secondary">{uiI18n.t("appliedPlan", {ns: "novelCharacterCastOptionsSection"})}</Badge> : null}
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {appliedOption && !isPlannerExpanded ? (
            <div className="grid gap-4 rounded-2xl border border-border/70 bg-background/80 p-4 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="font-medium">{appliedOption.title}</div>
                  <Badge variant="secondary">{uiI18n.t("inUse", {ns: "novelCharacterCastOptionsSection"})}</Badge>
                </div>
                <div className="text-sm text-muted-foreground">{appliedOption.summary}</div>
                <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
                  <span><UiText namespace="novelCharacterCastOptionsSection" messageKey="coreCharactersLengthNumber" values={{length: (appliedOption.members.length)}} /></span>
                  <span><UiText namespace="novelCharacterCastOptionsSection" messageKey="keyRelationshipsLengthNumber" values={{length: (appliedOption.relations.length)}} /></span>
                  {appliedOption.recommendedReason ? <span><UiText namespace="novelCharacterCastOptionsSection" messageKey="recommendedRecommendedreason" values={{recommendedReason: (appliedOption.recommendedReason)}} /></span> : null}
                </div>
                {statusText ? <div className="text-xs text-muted-foreground">{statusText}</div> : null}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" onClick={() => setIsPlannerExpanded(true)}>{uiI18n.t("viewOtherPlans", {ns: "novelCharacterCastOptionsSection"})}</Button>
                <Button variant="secondary" onClick={() => setIsPlannerExpanded(true)}>{uiI18n.t("replanTheCast", {ns: "novelCharacterCastOptionsSection"})}</Button>
              </div>
            </div>
          ) : (
            <>
              <div className="grid gap-4 xl:grid-cols-[minmax(280px,0.72fr)_minmax(0,1.28fr)]">
                <div className="space-y-3 rounded-2xl border border-border/70 bg-muted/20 p-4">
                  <div className="space-y-1">
                    <div className="text-sm font-medium">{uiI18n.t("generationInstruction", {ns: "novelCharacterCastOptionsSection"})}</div>
                    <div className="text-xs text-muted-foreground">{uiI18n.t("describeTheProtagonistSDesiresPressureFromOpponentsRelationship", {ns: "novelCharacterCastOptionsSection"})}</div>
                  </div>
                  <textarea
                    className="min-h-[140px] w-full rounded-xl border bg-background p-3 text-sm"
                    placeholder={uiI18n.t("forExampleTheProtagonistMustChooseBetweenFamilyDuty", {ns: "novelCharacterCastOptionsSection"})}
                    value={storyInput}
                    onChange={(event) => setStoryInput(event.target.value)}
                  />
                  <div className="flex flex-wrap gap-2">
                    <label className="flex items-center gap-2 text-xs text-muted-foreground">
                      <input
                        type="checkbox"
                        checked={useWorldContext}
                        onChange={(event) => setUseWorldContext(event.target.checked)}
                      />
                      {uiI18n.t("useThisNovelSWorld", {ns: "novelCharacterCastOptionsSection"})}</label>
                    {useWorldContext ? (
                      <label className="flex items-center gap-2 text-xs text-muted-foreground">
                        <input
                          type="checkbox"
                          checked={forceWorldCompliance}
                          onChange={(event) => setForceWorldCompliance(event.target.checked)}
                        />
                        {uiI18n.t("checkConsistencyWithWorldRules", {ns: "novelCharacterCastOptionsSection"})}</label>
                    ) : null}
                  </div>
                  {useWorldContext ? (
                    <div className="grid gap-2 rounded-xl border border-border/70 bg-background/80 p-3 text-xs text-muted-foreground">
                      {worldSliceQuery.isLoading ? (
                        <div>{uiI18n.t("loadingTheWorldScopeForThisNovel", {ns: "novelCharacterCastOptionsSection"})}</div>
                      ) : !hasUsableWorld ? (
                        <div>{uiI18n.t("theNovelSWorldIsNotReadyThisCast", {ns: "novelCharacterCastOptionsSection"})}</div>
                      ) : !hasWorldSlice ? (
                        <div>{uiI18n.t("theWorldExistsButItsScopeForThisNovel", {ns: "novelCharacterCastOptionsSection"})}</div>
                      ) : null}
                      <label className="space-y-1">
                        <span className="font-medium text-foreground">{uiI18n.t("preferredFaction", {ns: "novelCharacterCastOptionsSection"})}</span>
                        <SelectControl
                          className="w-full rounded-md border bg-background p-2 text-sm"
                          value={preferredWorldFaction}
                          onChange={(event) => setPreferredWorldFaction(event.target.value)}
                          disabled={!hasWorldSlice || activeWorldForces.length === 0}
                        >
                          <option value="">{uiI18n.t("letAiDecide", {ns: "novelCharacterCastOptionsSection"})}</option>
                          {activeWorldForces.map((force) => (
                            <option key={force.id} value={force.name}>{force.name}</option>
                          ))}
                        </SelectControl>
                      </label>
                      <div>
                        {hasWorldSlice
                          ? uiI18n.t("charactersWillFollowTheWorldSFactionsLocationsIdentity", {ns: "novelCharacterCastOptionsSection"})
                          : uiI18n.t("setTheWorldScopeForThisNovelToSpecify", {ns: "novelCharacterCastOptionsSection"})}
                      </div>
                    </div>
                  ) : null}
                  <div className="flex flex-wrap gap-2">
                    <AiButton onClick={() => generateMutation.mutate()} disabled={isWorking}>
                      {generateMutation.isPending ? uiI18n.t("generatingStatus_51d362", {ns: "novelCharacterCastOptionsSection"}) : uiI18n.t("generateThreeCastOptions", {ns: "novelCharacterCastOptionsSection"})}
                    </AiButton>
                    {castOptions.length > 0 ? (
                      <Button variant="outline" onClick={handleRejectAll} disabled={isWorking}>
                        {clearMutation.isPending ? uiI18n.t("clearing", {ns: "novelCharacterCastOptionsSection"}) : uiI18n.t("rejectAllOptions", {ns: "novelCharacterCastOptionsSection"})}
                      </Button>
                    ) : null}
                    {appliedOption ? (
                      <Button variant="outline" onClick={() => setIsPlannerExpanded(false)} disabled={isWorking}>{uiI18n.t("collapseCastPlans", {ns: "novelCharacterCastOptionsSection"})}</Button>
                    ) : null}
                  </div>
                  <div className="rounded-xl border border-dashed p-3 text-xs text-muted-foreground">{uiI18n.t("applyingACastCreatesOrUpdatesItsCharactersAnd", {ns: "novelCharacterCastOptionsSection"})}</div>
                  {statusText ? (
                    <div className="rounded-xl border border-border/70 bg-background/80 p-3 text-xs text-muted-foreground">
                      {statusText}
                    </div>
                  ) : null}
                </div>

                {castOptionsQuery.isLoading ? (
                  <div className="flex min-h-[260px] items-center justify-center rounded-2xl border border-dashed text-sm text-muted-foreground">{uiI18n.t("loadingCastPlans", {ns: "novelCharacterCastOptionsSection"})}</div>
                ) : castOptions.length > 0 ? (
                  <div className="grid gap-3 2xl:grid-cols-2">
                    {castOptions.map((option) => {
                      const qualityWarnings = getCharacterCastQualityWarnings(option);
                      const requiresQualityConfirmation = qualityWarnings.length > 0;
                      const isApplyingThisOption = applyMutation.isPending && applyMutation.variables?.optionId === option.id;
                      return (
                        <div
                          key={option.id}
                          className={`rounded-2xl border p-4 ${
                            option.status === "applied" ? "border-emerald-500/40 bg-emerald-50/40" : ""
                          }`}
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <div className="font-medium">{option.title}</div>
                                {option.status === "applied" ? <Badge variant="secondary">{uiI18n.t("applied", {ns: "novelCharacterCastOptionsSection"})}</Badge> : null}
                                {option.recommendedReason ? <Badge variant="outline">{uiI18n.t("recommended", {ns: "novelCharacterCastOptionsSection"})}</Badge> : null}
                                {requiresQualityConfirmation ? <Badge variant="outline">{uiI18n.t("confirmationRequired", {ns: "novelCharacterCastOptionsSection"})}</Badge> : null}
                              </div>
                              <div className="text-xs leading-5 text-muted-foreground">{option.summary}</div>
                            </div>
                            <div className="flex flex-wrap gap-2">
                              <Button
                                size="sm"
                                onClick={() => handleApplyOption(option)}
                                disabled={isWorking}
                                variant={option.status === "applied" ? "outline" : "default"}
                              >
                                {isApplyingThisOption
                                  ? uiI18n.t("applying", {ns: "novelCharacterCastOptionsSection"})
                                  : option.status === "applied"
                                    ? uiI18n.t("applyAgain", {ns: "novelCharacterCastOptionsSection"})
                                    : requiresQualityConfirmation
                                      ? uiI18n.t("confirmAndApply", {ns: "novelCharacterCastOptionsSection"})
                                      : uiI18n.t("applyThisCast", {ns: "novelCharacterCastOptionsSection"})}
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                className="text-muted-foreground hover:text-destructive"
                                onClick={() => handleDeleteOption(option)}
                                disabled={isWorking}
                              >
                                {deleteMutation.isPending && deleteMutation.variables === option.id ? uiI18n.t("deletingStatus", {ns: "novelCharacterCastOptionsSection"}) : uiI18n.t("delete", {ns: "novelCharacterCastOptionsSection"})}
                              </Button>
                            </div>
                          </div>
                          {requiresQualityConfirmation ? (
                            <div className="mt-3 rounded-xl border border-amber-300/70 bg-amber-50/70 p-3 text-xs text-amber-900">
                              <div className="font-medium">{uiI18n.t("reviewThisCastBeforeApplyingIt", {ns: "novelCharacterCastOptionsSection"})}</div>
                              <div className="mt-1">{uiI18n.t("someDetailsDoNotFullyMatchTheCurrentStory", {ns: "novelCharacterCastOptionsSection"})}</div>
                              <ul className="mt-2 list-disc space-y-1 pl-4">
                                {qualityWarnings.slice(0, 3).map((warning) => (
                                  <li key={warning}>{warning}</li>
                                ))}
                              </ul>
                            </div>
                          ) : null}
                          {option.recommendedReason ? (
                            <div className="mt-3 rounded-xl border border-amber-200/60 bg-amber-50/50 p-3 text-xs text-muted-foreground"><UiText namespace="novelCharacterCastOptionsSection" messageKey="recommendationRecommendedreason" values={{recommendedReason: (option.recommendedReason)}} /></div>
                          ) : null}
                          {option.whyItWorks ? (
                            <div className="mt-2 text-xs text-muted-foreground"><UiText namespace="novelCharacterCastOptionsSection" messageKey="whyItWorksWhyitworks" values={{whyItWorks: (option.whyItWorks)}} /></div>
                          ) : null}
                          <div className="mt-3 grid gap-2 sm:grid-cols-2">
                            {option.members.map((member) => (
                              <div key={member.id} className="rounded-xl border border-dashed p-3">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-medium">{member.name}</span>
                                  <Badge variant="outline">{getCastRoleLabel(member.castRole)}</Badge>
                                  <Badge variant="secondary">{getCharacterGenderLabel(member.gender)}</Badge>
                                </div>
                                <div className="mt-1 text-xs text-muted-foreground">{member.role}</div>
                                <div className="mt-2 text-xs text-muted-foreground"><UiText namespace="novelCharacterCastOptionsSection" messageKey="storyFunctionStoryfunction" values={{storyFunction: (member.storyFunction)}} /></div>
                                {member.relationToProtagonist ? (
                                  <div className="text-xs text-muted-foreground"><UiText namespace="novelCharacterCastOptionsSection" messageKey="relationshipWithTheProtagonistRelationtoprotagonist" values={{relationToProtagonist: (member.relationToProtagonist)}} /></div>
                                ) : null}
                                {member.outerGoal ? (
                                  <div className="text-xs text-muted-foreground"><UiText namespace="novelCharacterCastOptionsSection" messageKey="externalGoalOutergoal" values={{outerGoal: (member.outerGoal)}} /></div>
                                ) : null}
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="flex min-h-[260px] items-center justify-center rounded-2xl border border-dashed px-6 text-center text-sm text-muted-foreground">{uiI18n.t("noCastPlansYetDescribeTheCharacterDirectionThen", {ns: "novelCharacterCastOptionsSection"})}</div>
                )}
              </div>
            </>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{uiI18n.t("characterRelationships", {ns: "novelCharacterCastOptionsSection"})}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          {selectedCharacter ? (
            <div className="text-xs text-muted-foreground"><UiText namespace="novelCharacterCastOptionsSection" messageKey="focusNameValue2" values={{name: (selectedCharacter.name), value2: (selectedCharacter.role || uiI18n.t("unspecified", {ns: "novelCharacterCastOptionsSection"}))}} /></div>
          ) : (
            <div className="text-xs text-muted-foreground">{uiI18n.t("recentRelationshipsAreShownWhenNoCharacterIsSelected", {ns: "novelCharacterCastOptionsSection"})}</div>
          )}
          {relationsQuery.isLoading ? (
            <div className="text-muted-foreground">{uiI18n.t("loadingRelationships", {ns: "novelCharacterCastOptionsSection"})}</div>
          ) : filteredRelations.length > 0 ? (
            <div className="grid gap-2 lg:grid-cols-2">
              {filteredRelations.map((relation) => {
                const selectedIsSource = selectedCharacter ? relation.sourceCharacterId === selectedCharacter.id : false;
                const counterpartId = selectedIsSource ? relation.targetCharacterId : relation.sourceCharacterId;
                const counterpartName = selectedIsSource
                  ? relation.targetCharacterName || characterNameById.get(counterpartId) || uiI18n.t("presentation.unnamedCharacter", {ns: "novelCharacterCastOptionsSection"})
                  : relation.sourceCharacterName || characterNameById.get(counterpartId) || uiI18n.t("presentation.unnamedCharacter", {ns: "novelCharacterCastOptionsSection"});
                return (
                  <button
                    key={relation.id}
                    type="button"
                    className="w-full rounded-xl border p-3 text-left transition hover:border-primary/40 hover:bg-muted/30"
                    onClick={() => {
                      if (counterpartId) {
                        onSelectedCharacterChange(counterpartId);
                      }
                    }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-medium">{counterpartName}</div>
                      <Badge variant="outline">{relation.surfaceRelation}</Badge>
                    </div>
                    {relation.hiddenTension ? (
                      <div className="mt-2 text-xs text-muted-foreground"><UiText namespace="novelCharacterCastOptionsSection" messageKey="hiddenTensionHiddentension" values={{hiddenTension: (relation.hiddenTension)}} /></div>
                    ) : null}
                    {relation.conflictSource ? (
                      <div className="text-xs text-muted-foreground"><UiText namespace="novelCharacterCastOptionsSection" messageKey="sourceOfConflictConflictsource" values={{conflictSource: (relation.conflictSource)}} /></div>
                    ) : null}
                    {relation.nextTurnPoint ? (
                      <div className="text-xs text-muted-foreground"><UiText namespace="novelCharacterCastOptionsSection" messageKey="nextTurningPointNextturnpoint" values={{nextTurnPoint: (relation.nextTurnPoint)}} /></div>
                    ) : null}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="rounded-xl border border-dashed p-4 text-muted-foreground">{uiI18n.t("noCharacterRelationshipsYetApplyACastPlanTo", {ns: "novelCharacterCastOptionsSection"})}</div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
