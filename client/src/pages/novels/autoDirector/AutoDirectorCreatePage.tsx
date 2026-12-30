import UiText from "@/components/i18n/LocalizedText";
import { normalizeWritingLanguage } from "@ai-novel/shared/types/novel";
import { createUiMessageError, getLocale, i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import {
  Component,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ErrorInfo,
  type ReactNode,
} from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import type { UnifiedTaskDetail } from "@ai-novel/shared/types/task";
import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { filterGenreTreeForLanguage, flattenGenreTreeOptions, getGenreTree } from "@/api/genre";
import { filterStoryModeTreeForLanguage, flattenStoryModeTreeOptions, getStoryModeTree } from "@/api/storyMode";
import { bootstrapNovelWorkflow } from "@/api/novelWorkflow";
import { getTaskDetail } from "@/api/tasks";
import { setNovelCreationExperience } from "@/api/novel";
import { queryKeys } from "@/api/queryKeys";
import { getWorldList } from "@/api/world";
import { getMarketCreativeBrief, retryMarketCreativeBriefFoundation } from "@/api/marketRadar";
import { createStyleProfileFromBookAnalysis, getStyleProfiles } from "@/api/styleEngine";
import { generateCreativeCarryoverContract } from "@/api/creativeCarryoverContract";
import { Button } from "@/components/ui/button";
import { useOneShotSearchParamFlag } from "@/lib/oneShotUrlParams";
import { useCreationSetup } from "@/components/onboarding/CreationSetupContext";
import { isDemoRouteAvailable, useDemoSession } from "@/components/layout/demo/DemoRuntime";
import { AppDialogContent, Dialog, DialogClose, DialogTrigger } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import { stripLegacyTaskUrlParams } from "@/lib/legacyTaskUrlParams";
import { buildCandidateTaskHref, readCandidateTaskId } from "@/lib/novelRoutes";
import { getCandidateTaskNovelHref, isProductionExperienceChoicePending } from "@/lib/novelRoutes";
import { useLLMStore } from "@/store/llmStore";
import type {
  CreativeCarryoverClosenessMode,
  CreativeCarryoverContract,
} from "@ai-novel/shared/types/creativeCarryoverContract";
import {
  buildOpeningIdeaFromCarryoverContract,
  matchesCreativeCarryoverSource,
} from "@ai-novel/shared/types/creativeCarryoverContract";
import ReferenceNovelStartDialog from "../components/ReferenceNovelStartDialog";
import CreativeCarryoverContractPanel, {
  type CreativeCarryoverPanelState,
} from "./CreativeCarryoverContractPanel";
import {
  createDefaultNovelBasicFormState,
  patchNovelBasicForm,
  type NovelBasicFormState,
} from "../novelBasicInfo.shared";
import StageBasicSetup from "./StageBasicSetup";
import StageCandidates from "./StageCandidates";
import { CandidateReviewWorkspace } from "./candidateReview/CandidateReviewWorkspace";
import { candidateAnchor } from "./candidateReview/candidateScope";
import { useCandidateSelection } from "./candidateReview/useCandidateSelection";
import StageIdea from "./StageIdea";
import StageModelRun from "./StageModelRun";
import StageSummaryCard from "./StageSummaryCard";
import StageWorldStyle from "./StageWorldStyle";
import {
  fillMissingCreationFoundation,
  fillMissingMarketCreativeFraming,
  resolveMarketOpeningIdea,
} from "./creationFoundationPickerState";
import {
  AUTO_DIRECTOR_CREATE_STAGES,
  type AutoDirectorCreateStageKey,
  summarizeBasicStage,
  summarizeIdea,
  summarizeModelRunStage,
  summarizeWorldStyleStage,
} from "./directorCreateStages";
import {
  buildAutoDirectorCreateDraftScope,
  clearAutoDirectorCreateDraft,
  loadAutoDirectorCreateDraft,
  saveAutoDirectorCreateDraft,
} from "./draft/autoDirectorCreateDraft";
import { useAutoDirectorCreateController } from "./useAutoDirectorCreateController";

const STAGE_ORDER: AutoDirectorCreateStageKey[] = ["idea", "basic", "world_style", "model_run", "candidates"];
const ALL_BOOK_ANALYSIS_SECTIONS = [
  "overview",
  "plot_structure",
  "timeline",
  "character_system",
  "worldbuilding",
  "themes",
  "style_technique",
  "market_highlights",
] as const;
const TRANSFERABLE_BOOK_ANALYSIS_SECTIONS = [
  "plot_structure",
  "themes",
  "style_technique",
  "market_highlights",
] as const;

function buildAutoDirectorCreateLink(taskId?: string, marketBriefId?: string): string {
  if (!taskId && !marketBriefId) {
    return "/novels/auto-director";
  }
  const searchParams = new URLSearchParams();
  if (marketBriefId) searchParams.set("marketBriefId", marketBriefId);
  return taskId
    ? buildCandidateTaskHref(taskId, searchParams)
    : `/novels/auto-director?${searchParams.toString()}`;
}

export function buildManualCreateHref(input: {
  bookAnalysisId?: string;
  sourceDocumentId?: string;
  referenceMode?: string;
  referenceTitle?: string;
}): string {
  const searchParams = new URLSearchParams();
  if (input.bookAnalysisId) searchParams.set("bookAnalysisId", input.bookAnalysisId);
  if (input.sourceDocumentId) searchParams.set("sourceDocumentId", input.sourceDocumentId);
  if (input.referenceMode) searchParams.set("referenceMode", input.referenceMode);
  if (input.referenceTitle) searchParams.set("referenceTitle", input.referenceTitle);
  const query = searchParams.toString();
  return query ? `/novels/create?${query}` : "/novels/create";
}

export function buildMarketRadarHref(marketBriefId?: string): string {
  return marketBriefId
    ? `/market-radar?marketBriefId=${encodeURIComponent(marketBriefId)}`
    : "/market-radar";
}

function completedThrough(stage: AutoDirectorCreateStageKey): Set<AutoDirectorCreateStageKey> {
  const index = STAGE_ORDER.indexOf(stage);
  return new Set(STAGE_ORDER.slice(0, Math.max(0, index + 1)));
}

function getDraftStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

function AutoDirectorCreatePage() {
  useUiTranslation("novelSetup");
  const navigate = useNavigate();
  const { requireCreationSetup, openModelSettings } = useCreationSetup();
  const demo = useDemoSession();
  const supportsReference = !demo || isDemoRouteAvailable("/book-analysis");
  const [searchParams] = useSearchParams();
  const reducedMotion = useReducedMotion();
  const queryClient = useQueryClient();
  const llm = useLLMStore();
  const taskIdFromQuery = readCandidateTaskId(searchParams)?.trim() ?? "";
  const legacyTaskIdFromQuery = searchParams.get("workflowTaskId")?.trim() ?? "";
  const normalizedTaskId = taskIdFromQuery || legacyTaskIdFromQuery;
  const marketBriefId = searchParams.get("marketBriefId")?.trim() ?? "";
  const marketRadarHref = buildMarketRadarHref(marketBriefId);
  const referenceMode = searchParams.get("referenceMode") === "continuation" ? "continuation"
    : searchParams.get("referenceMode") === "adaptation" ? "adaptation"
      : "";
  const referenceBookAnalysisId = searchParams.get("bookAnalysisId")?.trim() ?? "";
  const referenceDocumentId = searchParams.get("sourceDocumentId")?.trim() ?? "";
  const referenceTitle = searchParams.get("referenceTitle")?.trim() ?? "";
  const initialStyleProfileId = searchParams.get("styleProfileId")?.trim() ?? "";
  const hasLegacyParams = Boolean(legacyTaskIdFromQuery || searchParams.get("mode"));
  const draftScopeKey = useMemo(() => buildAutoDirectorCreateDraftScope({
    marketBriefId,
    referenceMode,
    referenceBookAnalysisId,
    referenceDocumentId,
    initialStyleProfileId,
  }), [
    initialStyleProfileId,
    marketBriefId,
    referenceBookAnalysisId,
    referenceDocumentId,
    referenceMode,
  ]);
  const initialDraft = useMemo(() => {
    const storage = getDraftStorage();
    return !normalizedTaskId && storage
      ? loadAutoDirectorCreateDraft(storage, draftScopeKey)
      : null;
  }, [draftScopeKey, normalizedTaskId]);
  const [basicForm, setBasicForm] = useState(() => patchNovelBasicForm(
    createDefaultNovelBasicFormState(initialDraft || normalizedTaskId ? undefined : normalizeWritingLanguage(getLocale())),
    initialDraft?.basicForm ?? {},
  ));
  const [referenceStartOpen, setReferenceStartOpen] = useOneShotSearchParamFlag(searchParams, "start", "reference", { enabled: supportsReference });
  const [carryoverDialogOpen, setCarryoverDialogOpen] = useState(false);
  const [restoredWorkflowTask, setRestoredWorkflowTask] = useState<UnifiedTaskDetail | null>(null);
  const [activeStage, setActiveStage] = useState<AutoDirectorCreateStageKey>(
    initialDraft?.activeStage ?? "idea",
  );
  const [completedStages, setCompletedStages] = useState<Set<AutoDirectorCreateStageKey>>(
    () => new Set(initialDraft?.completedStages ?? []),
  );
  const [carryoverContract, setCarryoverContract] = useState<CreativeCarryoverContract | null>(
    () => initialDraft?.creativeCarryoverContract ?? null,
  );
  const [adaptationCloseness, setAdaptationCloseness] = useState<CreativeCarryoverClosenessMode>(
    () => initialDraft?.creativeCarryoverContract?.closenessMode ?? "same_genre_skeleton",
  );
  const [carryoverPanelState, setCarryoverPanelState] = useState<CreativeCarryoverPanelState>(() => (
    initialDraft?.creativeCarryoverContract
      ? { kind: "ready", contract: initialDraft.creativeCarryoverContract }
      : { kind: "idle" }
  ));
  const carryoverRequestedRef = useRef<string | null>(null);
  const carryoverSelectionRef = useRef<string | null>(null);
  const carryoverGenerationIdRef = useRef(0);
  const carryoverAbortControllerRef = useRef<AbortController | null>(null);
  const carryoverMountedRef = useRef(false);
  const pendingGenerateAfterAdoptRef = useRef(false);
  const [carryoverGeneratingKey, setCarryoverGeneratingKey] = useState<string | null>(null);
  const [isCarryoverAdopting, setIsCarryoverAdopting] = useState(false);
  const restoreHandledRef = useRef<string | null>(null);
  const marketBriefFormAppliedRef = useRef<string | null>(null);
  const marketBriefIdeaAppliedRef = useRef<string | null>(null);
  const referenceAppliedRef = useRef<string | null>(null);
  const resolvedCarryoverMode = referenceMode
    || (basicForm.writingMode === "continuation" && basicForm.continuationBookAnalysisId
      ? "continuation" as const
      : basicForm.referenceBookAnalysisId
        ? "adaptation" as const
        : "");
  const resolvedCarryoverAnalysisId = referenceBookAnalysisId
    || (resolvedCarryoverMode === "continuation"
      ? basicForm.continuationBookAnalysisId
      : basicForm.referenceBookAnalysisId)
    || "";
  const showCarryoverPanel = Boolean(resolvedCarryoverMode && resolvedCarryoverAnalysisId);
  const activeCarryoverContract = matchesCreativeCarryoverSource(
    carryoverContract,
    resolvedCarryoverMode,
    resolvedCarryoverAnalysisId,
    resolvedCarryoverMode === "adaptation" ? adaptationCloseness : undefined,
  ) ? carryoverContract : null;
  const handleCreativeCarryoverContractChange = useCallback((contract: CreativeCarryoverContract | null) => {
    setCarryoverContract(contract);
    if (contract) {
      setCarryoverPanelState({ kind: "ready", contract });
    }
  }, []);

  const worldListQuery = useQuery({
    queryKey: queryKeys.worlds.all,
    queryFn: getWorldList,
  });
  const genreTreeQuery = useQuery({
    queryKey: queryKeys.genres.all,
    queryFn: getGenreTree,
  });
  const storyModeTreeQuery = useQuery({
    queryKey: queryKeys.storyModes.all,
    queryFn: getStoryModeTree,
  });
  const marketBriefQuery = useQuery({
    queryKey: queryKeys.marketRadar.brief(marketBriefId || "none"),
    queryFn: () => getMarketCreativeBrief(marketBriefId),
    enabled: Boolean(marketBriefId),
  });
  const retryBriefFoundationMutation = useMutation({
    mutationFn: () => retryMarketCreativeBriefFoundation(marketBriefId),
    onSuccess: (response) => {
      const brief = response.data;
      if (!brief) return;
      queryClient.setQueryData(queryKeys.marketRadar.brief(marketBriefId), response);
      if (brief.productionFoundation) {
        setBasicForm((current) => patchNovelBasicForm(current, fillMissingCreationFoundation(current, {
          genreId: brief.productionFoundation!.genre.id,
          primaryStoryModeId: brief.productionFoundation!.primaryStoryMode.id,
          secondaryStoryModeId: brief.productionFoundation!.secondaryStoryMode?.id,
        })));
      }
      toast.success(uiI18n.t("briefFoundationRetriedSuccess", { ns: "novelSetup" }));
    },
    onError: (error) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.marketRadar.brief(marketBriefId) });
      toast.error(error instanceof Error ? error.message : uiI18n.t("briefFoundationRetryError", { ns: "novelSetup" }));
    },
  });
  const referenceStyleProfileQuery = useQuery({
    queryKey: [
      "reference-novel-style-profile",
      referenceBookAnalysisId || "none",
      llm.provider,
      llm.model,
    ],
    queryFn: async () => {
      const profileList = await getStyleProfiles();
      const existingProfile = (profileList.data ?? []).find((profile) => (
        profile.sourceType === "from_book_analysis"
        && profile.sourceRefId === referenceBookAnalysisId
        && profile.status === "active"
      ));
      if (existingProfile) {
        return existingProfile;
      }
      const created = await createStyleProfileFromBookAnalysis({
        bookAnalysisId: referenceBookAnalysisId,
        name: `${referenceTitle || "参考小说"}参考写法`,
        provider: llm.provider || undefined,
        model: llm.model || undefined,
        temperature: llm.temperature,
      });
      if (!created.data) {
        throw new Error(uiI18n.t("presentation.couldNotPrepareTheReferenceWritingStyle", {ns: "novelSetup"}));
      }
      return created.data;
    },
    enabled: Boolean(referenceMode && referenceBookAnalysisId && !initialStyleProfileId),
    retry: false,
  });
  const resolvedInitialStyleProfileId = initialStyleProfileId || referenceStyleProfileQuery.data?.id || "";
  const genreTree = genreTreeQuery.data?.data ?? [];
  const storyModeTree = storyModeTreeQuery.data?.data ?? [];
  const genreOptions = flattenGenreTreeOptions(
    filterGenreTreeForLanguage(genreTree, basicForm.writingLanguage, [basicForm.genreId]),
  );
  const storyModeOptions = flattenStoryModeTreeOptions(
    filterStoryModeTreeForLanguage(
      storyModeTree,
      basicForm.writingLanguage,
      [basicForm.primaryStoryModeId, basicForm.secondaryStoryModeId],
    ),
  );
  const worldOptions = worldListQuery.data?.data ?? [];

  useEffect(() => {
    const referenceKey = `${referenceMode}:${referenceBookAnalysisId}:${referenceDocumentId}`;
    if (!referenceMode || !referenceBookAnalysisId || referenceAppliedRef.current === referenceKey) {
      return;
    }
    referenceAppliedRef.current = referenceKey;
    const sourceLabel = referenceTitle ? `《${referenceTitle}》` : "这份拆书";
    setBasicForm((current) => patchNovelBasicForm(current, referenceMode === "continuation"
      ? {
        writingMode: "continuation",
        continuationSourceType: "knowledge_document",
        sourceKnowledgeDocumentId: referenceDocumentId,
        continuationBookAnalysisId: referenceBookAnalysisId,
        continuationBookAnalysisSections: [...ALL_BOOK_ANALYSIS_SECTIONS],
        description: current.description || `基于${sourceLabel}现有角色、世界规则、终局状态和未完线索，继续创作后续故事。`,
      }
      : {
        writingMode: "original",
        referenceBookAnalysisId,
        referenceBookAnalysisSections: [...TRANSFERABLE_BOOK_ANALYSIS_SECTIONS],
        description: current.description || `参考${sourceLabel}的结构机制、节奏和写法，创作一部拥有全新角色、世界和剧情的独立小说。`,
      }));
  }, [referenceBookAnalysisId, referenceDocumentId, referenceMode, referenceTitle]);

  useEffect(() => {
    if (!referenceStyleProfileQuery.data?.id) {
      return;
    }
    void queryClient.invalidateQueries({ queryKey: queryKeys.styleEngine.profiles });
  }, [queryClient, referenceStyleProfileQuery.data?.id]);

  useEffect(() => {
    const brief = marketBriefQuery.data?.data;
    if (!marketBriefId || !brief || marketBriefFormAppliedRef.current === marketBriefId) {
      return;
    }
    marketBriefFormAppliedRef.current = marketBriefId;
    setBasicForm((current) => patchNovelBasicForm(current, {
      ...(brief.productionFoundation ? fillMissingCreationFoundation(current, {
        genreId: brief.productionFoundation.genre.id,
        primaryStoryModeId: brief.productionFoundation.primaryStoryMode.id,
        secondaryStoryModeId: brief.productionFoundation.secondaryStoryMode?.id,
      }) : {}),
      ...fillMissingMarketCreativeFraming(current, brief.creativeSeed),
    }));
  }, [marketBriefId, marketBriefQuery.data?.data]);

  useEffect(() => {
    if (!hasLegacyParams) {
      return;
    }
    navigate(buildAutoDirectorCreateLink(normalizedTaskId, marketBriefId), { replace: true });
  }, [hasLegacyParams, marketBriefId, navigate, normalizedTaskId]);

  const replaceTaskId = (taskId: string) => {
    const storage = getDraftStorage();
    if (storage) {
      clearAutoDirectorCreateDraft(storage, draftScopeKey);
    }
    const nextSearchParams = stripLegacyTaskUrlParams(searchParams);
    nextSearchParams.delete("workflowTaskId");
    nextSearchParams.delete("mode");
    navigate(buildCandidateTaskHref(taskId, nextSearchParams), { replace: true });
  };

  const restoreWorkflowMutation = useMutation({
    mutationFn: () => getTaskDetail("novel_workflow", normalizedTaskId),
    onSuccess: (response) => {
      const task = response.data ?? null;
      setRestoredWorkflowTask(task);
      if (!task) {
        return;
      }
      const novelHref = getCandidateTaskNovelHref(task);
      if (novelHref) {
        navigate(novelHref, { replace: true });
        return;
      }
      const seedPayload = (task.meta.seedPayload ?? null) as { basicForm?: Partial<NovelBasicFormState>; writingLanguage?: unknown } | null;
      setBasicForm((prev) => patchNovelBasicForm(prev, {
        ...seedPayload?.basicForm,
        writingLanguage: normalizeWritingLanguage(seedPayload?.basicForm?.writingLanguage ?? seedPayload?.writingLanguage),
      }));
      if (task.id && task.id !== normalizedTaskId) {
        replaceTaskId(task.id);
      }
      if (task.id && restoreHandledRef.current !== task.id) {
        restoreHandledRef.current = task.id;
        setCompletedStages(completedThrough("model_run"));
        setActiveStage("candidates");
      }
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : uiI18n.t("presentation.couldNotRecoverTheAutoDirectorTask", {ns: "novelSetup"}));
    },
  });

  useEffect(() => {
    if (!normalizedTaskId || hasLegacyParams) {
      if (!normalizedTaskId) {
        setRestoredWorkflowTask(null);
      }
      return;
    }
    restoreWorkflowMutation.mutate();
  }, [hasLegacyParams, normalizedTaskId]);

  const controller = useAutoDirectorCreateController({
    marketBriefId,
    initialStyleProfileId: resolvedInitialStyleProfileId,
    basicForm,
    genreOptions,
    storyModeOptions,
    worldOptions,
    initialDraft,
    workflowTaskId: normalizedTaskId,
    restoredTask: restoredWorkflowTask,
    creativeCarryoverContract: activeCarryoverContract,
    requireCreativeCarryoverAdopted: showCarryoverPanel,
    onCreativeCarryoverContractChange: handleCreativeCarryoverContractChange,
    onWorkflowTaskChange: replaceTaskId,
    onBasicFormChange: (patch) => setBasicForm((prev) => patchNovelBasicForm(prev, patch)),
  });
  const applyingCandidate = useIsMutating({ mutationKey: ["apply-opening-candidate", controller.workflowTaskId] }) > 0;
  const candidateSelection = useCandidateSelection(controller.batches);
  useEffect(() => {
    const seed = marketBriefQuery.data?.data?.creativeSeed;
    if (!marketBriefId || !seed || marketBriefIdeaAppliedRef.current === marketBriefId) {
      return;
    }
    marketBriefIdeaAppliedRef.current = marketBriefId;
    controller.setIdea(resolveMarketOpeningIdea(controller.idea, seed));
  }, [controller.idea, controller.setIdea, marketBriefId, marketBriefQuery.data?.data?.creativeSeed]);
  useEffect(() => {
    const storage = getDraftStorage();
    if (!storage) {
      return;
    }
    if (normalizedTaskId || controller.workflowTaskId) {
      clearAutoDirectorCreateDraft(storage, draftScopeKey);
      return;
    }
    saveAutoDirectorCreateDraft(storage, draftScopeKey, {
      idea: controller.idea,
      basicForm,
      activeStage,
      completedStages,
      runMode: controller.runMode,
      directorVersion: controller.directorVersion,
      worldSetupMode: controller.worldSetupMode,
      selectedStyleProfileId: controller.selectedStyleProfileId,
      creativeCarryoverContract: activeCarryoverContract,
      issuePolicy: controller.issuePolicy,
    });
  }, [
    activeStage,
    basicForm,
    activeCarryoverContract,
    completedStages,
    controller.idea,
    controller.issuePolicy,
    controller.runMode,
    controller.directorVersion,
    controller.selectedStyleProfileId,
    controller.workflowTaskId,
    controller.worldSetupMode,
    draftScopeKey,
    normalizedTaskId,
  ]);
  const createdNovelId = controller.directorTask?.resumeTarget?.novelId?.trim() ?? "";
  useEffect(() => {
    const novelHref = getCandidateTaskNovelHref(controller.directorTask ?? restoredWorkflowTask);
    if (novelHref) {
      navigate(novelHref, { replace: true });
    }
  }, [controller.directorTask, navigate, restoredWorkflowTask]);
  const enterSimpleMutation = useMutation({
    mutationFn: () => setNovelCreationExperience(createdNovelId, "simple"),
    onSuccess: () => navigate(`/novels/${createdNovelId}/simple`, { replace: true }),
    onError: (error) => toast.error(error instanceof Error ? error.message : uiI18n.t("presentation.couldNotOpenSimpleModeTryAgain", {ns: "novelSetup"})),
  });
  const enterProfessionalMutation = useMutation({
    mutationFn: () => setNovelCreationExperience(createdNovelId, "professional"),
    onSuccess: () => navigate(`/novels/${createdNovelId}/edit`, { replace: true }),
    onError: (error) => toast.error(error instanceof Error ? error.message : uiI18n.t("presentation.couldNotOpenProfessionalModeTryAgain", {ns: "novelSetup"})),
  });

  useEffect(() => {
    if (controller.batches.length === 0 && !controller.hasActiveDirectorTask) {
      return;
    }
    setCompletedStages((prev) => new Set([...prev, ...completedThrough("model_run")]));
  }, [controller.batches.length, controller.hasActiveDirectorTask]);

  const latestProductionFoundation = controller.batches.at(-1)?.candidates[0]?.productionFoundation ?? null;
  const marketProductionFoundation = marketBriefQuery.data?.data?.productionFoundation ?? null;
  const selectedGenre = genreOptions.find((option) => option.id === controller.directorBasicForm.genreId) ?? null;
  const selectedStoryMode = storyModeOptions.find(
    (option) => option.id === controller.directorBasicForm.primaryStoryModeId,
  ) ?? null;
  const latestGenreFoundation = latestProductionFoundation?.genre;
  const latestPrimaryStoryModeFoundation = latestProductionFoundation?.primaryStoryMode;
  const selectedGenreSource = latestGenreFoundation?.id === selectedGenre?.id
    ? latestGenreFoundation?.source
    : marketProductionFoundation?.genre.id === selectedGenre?.id
      ? marketProductionFoundation?.genre.source
    : selectedGenre ? "user_selected" as const : undefined;
  const selectedStoryModeSource = latestPrimaryStoryModeFoundation?.id === selectedStoryMode?.id
    ? latestPrimaryStoryModeFoundation?.source
    : marketProductionFoundation?.primaryStoryMode.id === selectedStoryMode?.id
      ? marketProductionFoundation?.primaryStoryMode.source
    : selectedStoryMode ? "user_selected" as const : undefined;

  const summaries = useMemo(() => ({
    idea: summarizeIdea(controller.idea, {
      genre: selectedGenre?.path,
      storyMode: selectedStoryMode?.path,
    }),
    basic: summarizeBasicStage(controller.directorBasicForm),
    world_style: summarizeWorldStyleStage({
      basicForm: controller.directorBasicForm,
      worldOptions,
      worldSetupMode: controller.worldSetupMode,
      styleProfileId: controller.selectedStyleProfileId,
      styleProfiles: controller.styleProfiles,
      selectedStyleSummary: controller.selectedStyleSummary,
    }),
    model_run: summarizeModelRunStage({
      runMode: controller.runMode,
      runModeOptions: controller.runModeOptions,
      postGenerationStyleReviewEnabled: controller.directorBasicForm.postGenerationStyleReviewEnabled,
    }),
    candidates: controller.batches.length > 0
? uiI18n.t("presentation.generatedBatches", {ns: "novelSetup", quantity: controller.batches.length})
      : controller.hasActiveDirectorTask
        ? uiI18n.t("presentation.directorTaskInProgress", {ns: "novelSetup"})
        : uiI18n.t("presentation.waitingToGenerateDirectionCandidates", {ns: "novelSetup"}),
  }), [
    controller.batches.length,
    controller.directorBasicForm,
    controller.hasActiveDirectorTask,
    controller.idea,
    controller.runMode,
    controller.runModeOptions,
    controller.selectedStyleProfileId,
    controller.selectedStyleSummary,
    controller.styleProfiles,
    controller.worldSetupMode,
    selectedGenre?.path,
    selectedStoryMode?.path,
    worldOptions,
  , uiI18n.resolvedLanguage]);

  const markStageCompleted = (stage: AutoDirectorCreateStageKey) => {
    setCompletedStages((prev) => new Set([...prev, stage]));
  };

  // Abort in-flight carryover generation on true unmount without aborting StrictMode's replay.
  useEffect(() => {
    carryoverMountedRef.current = true;
    return () => {
      carryoverMountedRef.current = false;
      const controller = carryoverAbortControllerRef.current;
      if (!controller) return;
      queueMicrotask(() => {
        if (carryoverMountedRef.current) return;
        controller.abort();
        if (carryoverAbortControllerRef.current === controller) {
          carryoverAbortControllerRef.current = null;
        }
      });
    };
  }, []);

  // Effect-started mutations can lose their observer during StrictMode's subscription replay.
  // Keep this request's lifecycle with its result so completion always unlocks adoption.
  const generateCarryoverContract = useCallback(async (
    selection: {
      mode: "continuation" | "adaptation";
      closenessMode?: CreativeCarryoverClosenessMode;
      bookAnalysisId: string;
      userIdea?: string;
      key: string;
    },
  ) => {
    carryoverAbortControllerRef.current?.abort();
    const abortController = new AbortController();
    carryoverAbortControllerRef.current = abortController;
    const requestId = ++carryoverGenerationIdRef.current;
    const isCurrentRequest = () => carryoverSelectionRef.current === selection.key
      && carryoverGenerationIdRef.current === requestId;
    setCarryoverGeneratingKey(selection.key);
    setCarryoverPanelState((prev) => (
      prev.kind === "ready"
        && matchesCreativeCarryoverSource(prev.contract, selection.mode, selection.bookAnalysisId)
        && (selection.mode !== "adaptation" || (prev.contract.closenessMode ?? "same_genre_skeleton") === (selection.closenessMode ?? "same_genre_skeleton"))
        ? prev
        : { kind: "loading" }
    ));
    try {
      const response = await generateCreativeCarryoverContract(
        {
          writingLanguage: basicForm.writingLanguage,
          mode: selection.mode,
          closenessMode: selection.mode === "adaptation" ? (selection.closenessMode ?? "same_genre_skeleton") : undefined,
          bookAnalysisId: selection.bookAnalysisId,
          userIdea: selection.userIdea?.trim() || undefined,
          provider: llm.provider || undefined,
          model: llm.model || undefined,
          temperature: llm.temperature,
        },
        { signal: abortController.signal },
      );
      if (!response.data) {
        throw response.error
          ? new Error(response.error)
          : createUiMessageError({ key: "novelSetup:presentation.couldNotGenerateTheCreativeCarryoverPlan" });
      }
      if (!isCurrentRequest()) return;
      const result = response.data;
      if (result.status === "insufficient_material") {
        setCarryoverPanelState({
          kind: "insufficient",
          bookAnalysisId: result.bookAnalysisId,
          analysisTitle: result.analysisTitle,
          missingSectionKeys: result.missingSectionKeys,
          missingSectionTitles: result.missingSectionTitles,
          sourceVersionReadable: result.sourceVersionReadable,
        });
        return;
      }
      if (!matchesCreativeCarryoverSource(result.contract, selection.mode, selection.bookAnalysisId)) {
        setCarryoverPanelState({
          kind: "error",
          error: createUiMessageError({ key: "novelSetup:presentation.theCarryoverPlanDoesNotMatchTheSelectedReference" }),
          hasPrevious: Boolean(activeCarryoverContract),
        });
        return;
      }
      setCarryoverContract(result.contract);
      setCarryoverPanelState({ kind: "ready", contract: result.contract, coverageWarning: result.coverageWarning });
    } catch (error) {
      const isCanceled = abortController.signal.aborted
        || (error instanceof Error && (error.name === "AbortError" || error.name === "CanceledError"))
        || Boolean(error && typeof error === "object" && (error as { code?: unknown }).code === "ERR_CANCELED");
      if (isCanceled || !isCurrentRequest()) return;
      setCarryoverPanelState({
        kind: "error",
        error: error instanceof Error
          ? error
          : createUiMessageError({ key: "novelSetup:presentation.couldNotGenerateTheCreativeCarryoverPlan" }),
        hasPrevious: Boolean(activeCarryoverContract),
      });
    } finally {
      if (carryoverAbortControllerRef.current === abortController) {
        carryoverAbortControllerRef.current = null;
      }
      if (isCurrentRequest()) setCarryoverGeneratingKey(null);
    }
  }, [activeCarryoverContract, basicForm.writingLanguage, llm.model, llm.provider, llm.temperature]);

  useEffect(() => {
    if (!showCarryoverPanel || !resolvedCarryoverMode || !resolvedCarryoverAnalysisId) {
      carryoverSelectionRef.current = null;
      carryoverAbortControllerRef.current?.abort();
      carryoverAbortControllerRef.current = null;
      return;
    }
    const closenessKey = resolvedCarryoverMode === "adaptation" ? adaptationCloseness : "default";
    const requestKey = `${resolvedCarryoverMode}:${closenessKey}:${resolvedCarryoverAnalysisId}:${basicForm.writingLanguage}`;
    carryoverSelectionRef.current = requestKey;
    if (carryoverRequestedRef.current === requestKey) {
      return;
    }
    const contractMatchesCloseness = resolvedCarryoverMode !== "adaptation"
      || (activeCarryoverContract?.closenessMode ?? "same_genre_skeleton") === adaptationCloseness;
    if (activeCarryoverContract && contractMatchesCloseness) {
      carryoverAbortControllerRef.current?.abort();
      carryoverAbortControllerRef.current = null;
      carryoverRequestedRef.current = requestKey;
      setCarryoverPanelState({ kind: "ready", contract: activeCarryoverContract });
      return;
    }
    carryoverRequestedRef.current = requestKey;
    setCarryoverPanelState({ kind: "loading" });
    void generateCarryoverContract({
      mode: resolvedCarryoverMode,
      closenessMode: resolvedCarryoverMode === "adaptation" ? adaptationCloseness : undefined,
      bookAnalysisId: resolvedCarryoverAnalysisId,
      key: requestKey,
    });
  }, [activeCarryoverContract, adaptationCloseness, basicForm.writingLanguage, generateCarryoverContract, resolvedCarryoverAnalysisId, resolvedCarryoverMode, showCarryoverPanel]);

  const adoptCarryoverContract = async (autoStartGenerate = false) => {
    const currentKey = `${resolvedCarryoverMode}:${resolvedCarryoverMode === "adaptation" ? adaptationCloseness : "default"}:${resolvedCarryoverAnalysisId}:${basicForm.writingLanguage}`;
    if (!activeCarryoverContract
      || carryoverGeneratingKey === currentKey
      || isCarryoverAdopting) {
      return;
    }
    const adopted = { ...activeCarryoverContract, adopted: true };
    const selectionKey = carryoverSelectionRef.current;
    setIsCarryoverAdopting(true);
    try {
      if (controller.workflowTaskId) {
        const response = await bootstrapNovelWorkflow({
          workflowTaskId: controller.workflowTaskId,
          lane: "auto_director",
          seedPayload: {
            creativeCarryoverContract: adopted,
          },
        });
        if (!response.data) {
          throw new Error(response.error || uiI18n.t("presentation.couldNotSaveTheCarryoverPlan", {ns: "novelSetup"}));
        }
      }
      if (carryoverSelectionRef.current !== selectionKey) return;
      if (autoStartGenerate) {
        pendingGenerateAfterAdoptRef.current = true;
      }
      setCarryoverContract(adopted);
      setCarryoverPanelState({ kind: "ready", contract: adopted });
      if (!controller.idea.trim()) {
        controller.setIdea(buildOpeningIdeaFromCarryoverContract(adopted));
      }
      setCarryoverDialogOpen(false);
    } catch (error) {
      pendingGenerateAfterAdoptRef.current = false;
      toast.error(error instanceof Error ? error.message : uiI18n.t("presentation.couldNotSaveTheCarryoverPlan", {ns: "novelSetup"}));
    } finally {
      setIsCarryoverAdopting(false);
    }
  };

  const startGenerate = useCallback(() => {
    if (showCarryoverPanel && !activeCarryoverContract?.adopted) {
      setCarryoverDialogOpen(true);
      return;
    }
    if (!controller.canGenerate || !requireCreationSetup()) {
      return;
    }
    setCompletedStages(completedThrough("model_run"));
    setActiveStage("candidates");
    controller.generateMutation.mutate();
  }, [activeCarryoverContract?.adopted, controller, requireCreationSetup, showCarryoverPanel]);

  useEffect(() => {
    if (!pendingGenerateAfterAdoptRef.current) return;
    if (!activeCarryoverContract?.adopted || !controller.canGenerate) return;
    pendingGenerateAfterAdoptRef.current = false;
    startGenerate();
  }, [activeCarryoverContract?.adopted, controller.canGenerate, startGenerate]);
  const currentCarryoverKey = `${resolvedCarryoverMode}:${resolvedCarryoverMode === "adaptation" ? adaptationCloseness : "default"}:${resolvedCarryoverAnalysisId}:${basicForm.writingLanguage}`;
  const panelBelongsToCurrentSource = !carryoverRequestedRef.current
    || carryoverRequestedRef.current === currentCarryoverKey;
  const readyPanelHasCurrentContract = carryoverPanelState.kind !== "ready"
    || matchesCreativeCarryoverSource(
      carryoverPanelState.contract,
      resolvedCarryoverMode,
      resolvedCarryoverAnalysisId,
      resolvedCarryoverMode === "adaptation" ? adaptationCloseness : undefined,
    );
  const visibleCarryoverPanelState: CreativeCarryoverPanelState =
    !panelBelongsToCurrentSource || !readyPanelHasCurrentContract || carryoverPanelState.kind === "idle"
      ? { kind: "loading" }
      : carryoverPanelState;
  const isCarryoverGenerating = carryoverGeneratingKey === currentCarryoverKey;
  const carryoverModeLabel = resolvedCarryoverMode === "continuation" ? uiI18n.t("presentation.continueTheOriginalWork", {ns: "novelSetup"}) : uiI18n.t("presentation.createANewNovelFromAReference", {ns: "novelSetup"});
  const carryoverTitle = referenceTitle || activeCarryoverContract?.documentTitle || uiI18n.t("presentation.referenceWork", {ns: "novelSetup"});
  const carryoverStatus = isCarryoverGenerating || visibleCarryoverPanelState.kind === "loading"
    ? uiI18n.t("presentation.aiIsPreparingThePlanYouCanRefineYour", {ns: "novelSetup"})
    : visibleCarryoverPanelState.kind === "insufficient"
      ? uiI18n.t("presentation.moreBookAnalysisMaterialIsNeededReviewTheMissing", {ns: "novelSetup"})
      : visibleCarryoverPanelState.kind === "error"
        ? activeCarryoverContract ? uiI18n.t("presentation.theNewPlanCouldNotBeGeneratedReviewOr", {ns: "novelSetup"}) : uiI18n.t("presentation.thePlanCouldNotBeGeneratedOpenItTo", {ns: "novelSetup"})
        : activeCarryoverContract?.adopted
          ? uiI18n.t("presentation.planAdoptedForFutureStoryPlanning", {ns: "novelSetup"})
          : uiI18n.t("presentation.reviewAndAdoptThePreparedPlanToGenerateNovel", {ns: "novelSetup"});
  const regenerateCarryoverContract = () => {
    if (!resolvedCarryoverMode || !resolvedCarryoverAnalysisId || isCarryoverGenerating || isCarryoverAdopting) return;
    void generateCarryoverContract({
      mode: resolvedCarryoverMode,
      closenessMode: resolvedCarryoverMode === "adaptation" ? adaptationCloseness : undefined,
      bookAnalysisId: resolvedCarryoverAnalysisId,
      userIdea: controller.idea.trim() || undefined,
      key: currentCarryoverKey,
    });
  };
  const needsCarryoverAdoption = showCarryoverPanel && !activeCarryoverContract?.adopted;
  const carryoverEntry = showCarryoverPanel ? (
    <div className={needsCarryoverAdoption
      ? "flex flex-col gap-3 rounded-xl border border-amber-500/45 bg-amber-500/[0.08] px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between"
      : "flex flex-col gap-3 rounded-xl bg-emerald-500/[0.06] px-4 py-3 sm:flex-row sm:items-center sm:justify-between"}>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className={needsCarryoverAdoption
            ? "rounded-full bg-amber-500/20 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:text-amber-200"
            : "rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300"}>
            {needsCarryoverAdoption
              ? uiI18n.t("carryoverBadgePending", { ns: "novelSetup" })
              : uiI18n.t("carryoverBadgeAdopted", { ns: "novelSetup" })}
          </span>
          <p className="truncate text-sm font-medium text-foreground" title={carryoverTitle}>
            {carryoverModeLabel} · {carryoverTitle}
          </p>
        </div>
        <p role="status" className="mt-1 text-xs leading-5 text-muted-foreground">{carryoverStatus}</p>
      </div>
      <DialogTrigger asChild>
        <Button
          type="button"
          variant={needsCarryoverAdoption ? "default" : "secondary"}
          size="sm"
          className="shrink-0 self-start sm:self-auto"
        >
          {activeCarryoverContract?.adopted
            ? uiI18n.t("viewAdoptedPlan", { ns: "novelSetup" })
            : uiI18n.t("reviewAndAdoptCreationPlan", { ns: "novelSetup" })}
        </Button>
      </DialogTrigger>
    </div>
  ) : null;

  const buildOpeningChatHref = (options?: { inspire?: boolean }) => {
    const params = new URLSearchParams();
    params.set("writingLanguage", basicForm.writingLanguage);
    if (options?.inspire) {
      params.set("inspire", "1");
    }
    if (selectedGenre?.path) {
      params.set("genreLabel", selectedGenre.path);
    }
    if (selectedStoryMode?.path) {
      params.set("storyModeLabel", selectedStoryMode.path);
    }
    if (marketBriefId) {
      params.set("marketBriefId", marketBriefId);
    }
    if (resolvedCarryoverAnalysisId) {
      params.set("referenceBookAnalysisId", resolvedCarryoverAnalysisId);
    }
    const trimmedIdea = controller.idea.trim();
    if (options?.inspire && trimmedIdea) {
      params.set("currentIdea", trimmedIdea.slice(0, 300));
    }
    return `/novels/opening-chat?${params.toString()}`;
  };

  const renderStage = () => {
    if (activeStage === "idea") {
      return (
        <StageIdea
          referenceContext={carryoverEntry}
          writingLanguage={basicForm.writingLanguage}
          onWritingLanguageChange={writingLanguage => {
            setBasicForm(prev => patchNovelBasicForm(prev, { writingLanguage }));
            setCarryoverContract(current => current?.adopted ? current : null);
          }}
          idea={controller.idea}
          onIdeaChange={controller.setIdea}
          openingChatHref={buildOpeningChatHref()}
          onOpenIdeaInspirations={() => navigate(buildOpeningChatHref({ inspire: true }))}
          ideaConstellationOptions={controller.ideaConstellationOptions}
          isGeneratingIdeaConstellationOptions={controller.isGeneratingIdeaConstellationOptions}
          isComposingIdeaConstellation={controller.isComposingIdeaConstellation}
          onGenerateIdeaConstellationOptions={controller.generateIdeaConstellationOptions}
          onComposeIdeaConstellation={controller.composeIdeaConstellation}
          onContinue={() => {
            markStageCompleted("idea");
            setActiveStage("basic");
          }}
          onQuickGenerate={startGenerate}
          generationDisabledReasons={controller.generationDisabledReasons}
          needsCarryoverAdoption={needsCarryoverAdoption}
          onRetryVersions={controller.directorVersionsError ? controller.retryDirectorVersions : undefined}
          canContinue={controller.idea.trim().length > 0}
          isGenerating={controller.generateMutation.isPending}
          genreTree={genreTree}
          storyModeTree={storyModeTree}
          selectedGenreId={controller.directorBasicForm.genreId}
          selectedGenreLabel={selectedGenre
? uiI18n.t("presentation.genreSelection", {ns: "novelSetup", name: selectedGenre.path})
            : controller.directorBasicForm.genreId ? uiI18n.t("presentation.genreSelectionUnavailable", {ns: "novelSetup"}) : ""}
          selectedGenreSource={selectedGenreSource}
          selectedStoryModeId={controller.directorBasicForm.primaryStoryModeId}
          selectedStoryModeLabel={selectedStoryMode
? uiI18n.t("presentation.storyModeSelection", {ns: "novelSetup", name: selectedStoryMode.path})
            : controller.directorBasicForm.primaryStoryModeId ? uiI18n.t("presentation.progressionModeSelectionUnavailable", {ns: "novelSetup"}) : ""}
          selectedStoryModeSource={selectedStoryModeSource}
          genreLoading={genreTreeQuery.isPending}
          genreError={genreTreeQuery.isError}
          storyModeLoading={storyModeTreeQuery.isPending}
          storyModeError={storyModeTreeQuery.isError}
          isUpdatingFoundation={controller.isUpdatingFoundation}
          onRetryGenres={() => void genreTreeQuery.refetch()}
          onRetryStoryModes={() => void storyModeTreeQuery.refetch()}
          onFoundationChange={controller.updateProductionFoundation}
        />
      );
    }
    if (activeStage === "basic") {
      return (
        <StageBasicSetup
          basicForm={controller.directorBasicForm}
          genreOptions={genreOptions}
          idea={controller.idea}
          onBasicFormChange={(patch) => {
            if (patch.powerSystemPreference !== undefined) {
              void controller.updateProductionFoundation({
                powerSystemPreference: patch.powerSystemPreference,
              });
              return;
            }
            controller.onBasicFormChange(patch);
          }}
          onBack={() => setActiveStage("idea")}
          onConfirm={() => {
            markStageCompleted("basic");
            setActiveStage("world_style");
          }}
        />
      );
    }
    if (activeStage === "world_style") {
      return (
        <StageWorldStyle
          basicForm={controller.directorBasicForm}
          worldOptions={worldOptions}
          styleProfileOptions={controller.styleProfiles.map((profile) => ({ id: profile.id, name: profile.name }))}
          selectedStyleProfileId={controller.selectedStyleProfileId}
          selectedStyleSummary={controller.selectedStyleSummary}
          onStyleProfileChange={controller.setSelectedStyleProfileId}
          onBasicFormChange={controller.onBasicFormChange}
          onBack={() => setActiveStage("basic")}
          onConfirm={() => {
            markStageCompleted("world_style");
            setActiveStage("model_run");
          }}
        />
      );
    }
    if (activeStage === "model_run") {
      return (
        <StageModelRun
          directorVersion={controller.directorVersion}
          availableDirectorVersions={controller.availableDirectorVersions}
          onDirectorVersionChange={controller.setDirectorVersion}
          versionLocked={Boolean(controller.workflowTaskId)}
          basicForm={controller.directorBasicForm}
          onBasicFormChange={controller.onBasicFormChange}
          canGenerate={controller.canGenerate}
          generationDisabledReasons={controller.generationDisabledReasons}
          needsCarryoverAdoption={needsCarryoverAdoption}
          onOpenCarryoverPlan={() => setCarryoverDialogOpen(true)}
          directorVersionsError={controller.directorVersionsError}
          onRetryDirectorVersions={controller.retryDirectorVersions}
          isGenerating={controller.generateMutation.isPending}
          onBack={() => setActiveStage("world_style")}
          onGenerate={startGenerate}
          issuePolicy={controller.issuePolicy}
          issuePolicyLoading={controller.issuePolicyLoading}
          onIssuePolicyChange={controller.setIssuePolicy}
        />
      );
    }
    return (
      <StageCandidates
        controller={controller}
        selection={candidateSelection}
        isApplying={applyingCandidate}
        onRegenerateSettings={() => setActiveStage("model_run")}
      />
    );
  };

  const showSummaryBar = activeStage !== "idea" || completedStages.size > 0 || controller.workflowTaskId;
  const showCandidateWorkspace = activeStage === "candidates" && controller.dialogMode === "candidate_selection"
    && controller.batches.length > 0
    && !(isProductionExperienceChoicePending(controller.directorTask) && controller.directorTask?.resumeTarget?.novelId);

  const isIdeaFlexLayout = activeStage === "idea" && !showCandidateWorkspace;

  const creationContent = (
    <div
      className={`mx-auto w-full px-3 sm:px-4 ${
        showCandidateWorkspace
          ? "space-y-4 py-4 lg:pl-0"
          : isIdeaFlexLayout
            ? "flex max-w-6xl flex-1 flex-col gap-4 py-0 lg:px-0"
            : "max-w-6xl space-y-4 py-4 lg:px-0"
      }`}
    >
      {supportsReference && <ReferenceNovelStartDialog open={referenceStartOpen} onOpenChange={setReferenceStartOpen} />}
      {showCarryoverPanel ? (
        <AppDialogContent
          title={uiI18n.t("creationCarryoverPlan", {ns: "novelSetup"})}
          description={uiI18n.t("carryoverPlanDescription", {ns: "novelSetup"})}
          className="max-w-5xl"
          footerClassName="flex-row flex-wrap items-center gap-2 sm:space-x-0"
          footer={(
            <>
              <DialogClose asChild>
                <Button type="button" variant="secondary" className="mr-auto">{uiI18n.t("backToBookSetup", {ns: "novelSetup"})}</Button>
              </DialogClose>
              {visibleCarryoverPanelState.kind === "ready" ? (
                <Button type="button" variant="ghost" onClick={regenerateCarryoverContract} disabled={isCarryoverGenerating || isCarryoverAdopting}>
                  {isCarryoverGenerating ? uiI18n.t("generatingEllipsis", {ns: "novelSetup"}) : uiI18n.t("regenerate", {ns: "novelSetup"})}
                </Button>
              ) : null}
              {activeCarryoverContract && !activeCarryoverContract.adopted
                && (visibleCarryoverPanelState.kind === "ready" || visibleCarryoverPanelState.kind === "error") ? (
                <Button
                  type="button"
                  onClick={() => void adoptCarryoverContract(activeStage === "model_run")}
                  disabled={isCarryoverGenerating || isCarryoverAdopting}
                >
                  {isCarryoverAdopting
                    ? uiI18n.t("adoptingEllipsis", { ns: "novelSetup" })
                    : activeStage === "model_run"
                      ? uiI18n.t("adoptPlanAndGenerateDirections", { ns: "novelSetup" })
                      : uiI18n.t("adoptRecommendedPlan", { ns: "novelSetup" })}
                </Button>
              ) : null}
            </>
          )}
        >
        <CreativeCarryoverContractPanel
          mode={resolvedCarryoverMode || "adaptation"}
          modeLabel={carryoverModeLabel}
          referenceTitle={carryoverTitle}
          bookAnalysisId={resolvedCarryoverAnalysisId}
          closenessMode={adaptationCloseness}
          onClosenessModeChange={(nextMode) => {
            if (nextMode === adaptationCloseness) return;
            setAdaptationCloseness(nextMode);
            setCarryoverContract((prev) => (prev ? { ...prev, adopted: false } : null));
          }}
          state={visibleCarryoverPanelState}
          previousContract={activeCarryoverContract}
          onRegenerate={regenerateCarryoverContract}
          isGenerating={isCarryoverGenerating}
          isAdopting={isCarryoverAdopting}
        />
        <div className="mt-5 border-t border-border/60 pt-4 text-xs leading-5 text-muted-foreground">
          {referenceStyleProfileQuery.isFetching
            ? uiI18n.t("referenceStylePreparing", {ns: "novelSetup"})
            : referenceStyleProfileQuery.isError
              ? uiI18n.t("bookAnalysisPartial", {ns: "novelSetup"})
              : resolvedInitialStyleProfileId
                ? uiI18n.t("referenceStyleFollowsProject", {ns: "novelSetup"})
                : uiI18n.t("bookAnalysisIncluded", {ns: "novelSetup"})}
        </div>
        </AppDialogContent>
      ) : null}
      {showSummaryBar ? (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="text-2xl font-semibold tracking-normal text-foreground">{uiI18n.t("aiDirectorCreateTitle", {ns: "novelSetup"})}</div>
            <div className="mt-1 text-sm leading-6 text-muted-foreground">{uiI18n.t("aiDirectorCreateDescription", {ns: "novelSetup"})}</div>
          </div>
          <div className="flex flex-wrap items-end gap-3 sm:justify-end">
              {createdNovelId && isProductionExperienceChoicePending(controller.directorTask) ? (
                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-muted-foreground">{uiI18n.t("selectCreationInterface", {ns: "novelSetup"})}</div>
                  <div className="flex items-center gap-1 rounded-lg bg-muted/55 p-1" role="group" aria-label={uiI18n.t("selectCreationMode", {ns: "novelSetup"})}>
                    <Button type="button" size="sm" variant="secondary" disabled={enterSimpleMutation.isPending} onClick={() => enterSimpleMutation.mutate()}>
                      {enterSimpleMutation.isPending ? uiI18n.t("openingEllipsis", {ns: "novelSetup"}) : uiI18n.t("simpleMode", {ns: "novelSetup"})}
                    </Button>
                    <Button type="button" size="sm" variant="secondary" disabled={enterProfessionalMutation.isPending} onClick={() => enterProfessionalMutation.mutate()}>
                      {enterProfessionalMutation.isPending ? uiI18n.t("openingEllipsis", {ns: "novelSetup"}) : uiI18n.t("professionalMode", {ns: "novelSetup"})}
                    </Button>
                  </div>
              </div>
            ) : null}
            <Button type="button" size="sm" variant="ghost" asChild>
              <Link to={buildManualCreateHref({
                bookAnalysisId: resolvedCarryoverAnalysisId,
                sourceDocumentId: referenceDocumentId || basicForm.sourceKnowledgeDocumentId,
                referenceMode: resolvedCarryoverMode,
                referenceTitle: referenceTitle || activeCarryoverContract?.documentTitle || "",
              })}>{uiI18n.t("manualCreate", {ns: "novelSetup"})}</Link>
            </Button>
          </div>
        </div>
      ) : null}

      {showSummaryBar ? (
        <div className="flex min-w-0 flex-wrap gap-2">
          {AUTO_DIRECTOR_CREATE_STAGES.map((stage) => {
            const active = activeStage === stage.key;
            const completed = completedStages.has(stage.key) || stage.key === "candidates" && controller.batches.length > 0;
            const canOpen = active || completed || stage.key === "candidates" && Boolean(controller.workflowTaskId || controller.batches.length > 0);
            return (
              <StageSummaryCard
                key={stage.key}
                order={stage.order}
                label={stage.label}
                stageKey={stage.key}
                summary={summaries[stage.key]}
                active={active}
                completed={completed}
                disabled={!canOpen}
                onClick={setActiveStage}
              />
            );
          })}
        </div>
      ) : null}

      {activeStage !== "idea" ? carryoverEntry : null}

      {restoreWorkflowMutation.isPending && normalizedTaskId ? (
        <div className="rounded-lg bg-muted/20 px-4 py-3 text-sm text-muted-foreground">{uiI18n.t("restoringDirectorSession", {ns: "novelSetup"})}</div>
      ) : null}

      {marketBriefId ? (
        <section className="border-y border-border/60 py-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <span className="h-2 w-2 rounded-full bg-primary" aria-hidden="true" />
                {uiI18n.t("radarBookReference", {ns: "novelSetup"})}{marketBriefQuery.data?.data?.selectedSignals.length ? (
                  <span className="font-normal text-muted-foreground"><UiText namespace="novelSetup" messageKey="signalCount" values={{length: (marketBriefQuery.data.data.selectedSignals.length)}} /></span>
                ) : null}
              </div>
              <p className="mt-1 max-w-4xl text-sm leading-6 text-muted-foreground">
                {marketBriefQuery.data?.data?.summary || (marketBriefQuery.isPending ? uiI18n.t("readingMarketBrief", {ns: "novelSetup"}) : uiI18n.t("marketBriefUnavailable", {ns: "novelSetup"}))}
              </p>
            </div>
            <Button type="button" variant="ghost" size="sm" className="shrink-0" asChild>
              <Link to={marketRadarHref}>{uiI18n.t("adjustRadarSignals", {ns: "novelSetup"})}</Link>
            </Button>
          </div>

          {marketBriefQuery.data?.data?.selectedSignals.length ? (
            <div className="mt-3 flex flex-wrap gap-2">
              {marketBriefQuery.data.data.selectedSignals.map((signal) => (
                <span key={signal.id} className="rounded-full bg-muted/70 px-2.5 py-1 text-xs text-foreground">
                  {signal.label}
                </span>
              ))}
            </div>
          ) : null}

          {marketBriefQuery.data?.data?.creativeSeed ? (
            <div className="mt-4 grid gap-4 border-t border-border/50 pt-4 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.35fr)]">
              <div className="min-w-0">
                <div className="text-xs font-medium text-muted-foreground">{uiI18n.t("coreAdvantage", {ns: "novelSetup"})}</div>
                <p className="mt-1 line-clamp-2 text-sm leading-6 text-foreground">
                  {marketBriefQuery.data.data.creativeSeed.coreAdvantage}
                </p>
              </div>
              <div className="min-w-0">
                <div className="text-xs font-medium text-muted-foreground">{uiI18n.t("openingIdea", {ns: "novelSetup"})}</div>
                <p className="mt-1 line-clamp-2 text-sm leading-6 text-foreground">
                  {marketBriefQuery.data.data.creativeSeed.openingIdea}
                </p>
              </div>
              <details className="lg:col-span-2">
                <summary className="w-fit cursor-pointer list-none text-xs font-medium text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">{uiI18n.t("viewFullRadarSettings", {ns: "novelSetup"})}</summary>
                <div className="mt-3 grid gap-4 text-sm leading-6 sm:grid-cols-2">
                  <div>
                    <div className="text-xs text-muted-foreground">{uiI18n.t("fullCoreAdvantage", {ns: "novelSetup"})}</div>
                    <p className="mt-1 text-foreground">{marketBriefQuery.data.data.creativeSeed.coreAdvantage}</p>
                  </div>
                  <div>
                    <div className="text-xs text-muted-foreground">{uiI18n.t("fullOpeningIdea", {ns: "novelSetup"})}</div>
                    <p className="mt-1 text-foreground">{marketBriefQuery.data.data.creativeSeed.openingIdea}</p>
                  </div>
                  <div>
                    <div className="text-xs text-muted-foreground">{uiI18n.t("coreSellingPoint", {ns: "novelSetup"})}</div>
                    <p className="mt-1 text-foreground">{marketBriefQuery.data.data.creativeSeed.bookSellingPoint}</p>
                  </div>
                  <div>
                    <div className="text-xs text-muted-foreground">{uiI18n.t("first30ChapterPromise", {ns: "novelSetup"})}</div>
                    <p className="mt-1 text-foreground">{marketBriefQuery.data.data.creativeSeed.first30ChapterPromise}</p>
                  </div>
                </div>
              </details>
            </div>
          ) : marketBriefQuery.data?.data ? (
            <div className="mt-3 text-sm leading-6 text-amber-700 dark:text-amber-300">{uiI18n.t("briefMissingOpeningIdea", {ns: "novelSetup"})}</div>
          ) : null}

          {marketProductionFoundation ? (
            <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
              <span><span className="text-foreground">{uiI18n.t("genreFoundation", {ns: "novelSetup"})}</span> {marketProductionFoundation.genre.path}</span>
              <span><span className="text-foreground">{uiI18n.t("primaryProgression", {ns: "novelSetup"})}</span> {marketProductionFoundation.primaryStoryMode.path}</span>
              {marketProductionFoundation.secondaryStoryMode ? (
                <span><span className="text-foreground">{uiI18n.t("secondaryProgression", {ns: "novelSetup"})}</span> {marketProductionFoundation.secondaryStoryMode.path}</span>
              ) : null}
            </div>
          ) : marketBriefQuery.data?.data?.foundationStatus === "failed" ? (
            <div className="mt-3 flex flex-col gap-2 rounded-lg bg-amber-50/70 px-3 py-2.5 text-xs text-amber-900 dark:bg-amber-950/20 dark:text-amber-200 sm:flex-row sm:items-center sm:justify-between">
              <span>{uiI18n.t("briefFoundationPendingHint", { ns: "novelSetup" })}</span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={retryBriefFoundationMutation.isPending}
                onClick={() => retryBriefFoundationMutation.mutate()}
                className="h-7 shrink-0 text-xs"
              >
                {retryBriefFoundationMutation.isPending
                  ? uiI18n.t("retryingBriefFoundation", { ns: "novelSetup" })
                  : uiI18n.t("retryBriefFoundationAction", { ns: "novelSetup" })}
              </Button>
            </div>
          ) : null}
        </section>
      ) : supportsReference && activeStage === "idea" && !showCarryoverPanel ? (
        <div className="mx-auto flex w-full max-w-4xl flex-col gap-3 rounded-xl border border-border/60 bg-card/75 px-4 py-2.5 text-sm sm:flex-row sm:items-center sm:justify-between">
          <span className="text-muted-foreground">{uiI18n.t("startFromReferenceHint", {ns: "novelSetup"})}</span>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="secondary" size="sm" onClick={() => setReferenceStartOpen(true)}>{uiI18n.t("writeFromBook", {ns: "novelSetup"})}</Button>
            <Button type="button" variant="outline" size="sm" asChild><Link to={marketRadarHref}>{uiI18n.t("referenceTrendingGenres", {ns: "novelSetup"})}</Link></Button>
          </div>
        </div>
      ) : null}

      <AnimatePresence mode="wait">
        <motion.div
          key={activeStage}
          className={isIdeaFlexLayout ? "flex flex-1 flex-col" : undefined}
          initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -8 }}
          transition={{ duration: reducedMotion ? 0 : 0.18 }}
        >
          {activeStage === "candidates" && controller.dialogMode === "execution_failed" && (
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <Button type="button" variant="outline" onClick={openModelSettings}>{uiI18n.t("checkModelConnection", {ns: "novelSetup"})}</Button>
              {!controller.workflowTaskId && <Button type="button" onClick={startGenerate} disabled={!controller.canGenerate}>{uiI18n.t("regenerateStoryDirections", {ns: "novelSetup"})}</Button>}
            </div>
          )}
          {renderStage()}
        </motion.div>
      </AnimatePresence>
    </div>
  );
  return <Dialog open={carryoverDialogOpen} onOpenChange={setCarryoverDialogOpen}>
    {showCandidateWorkspace ? <CandidateReviewWorkspace key={controller.workflowTaskId} taskId={controller.workflowTaskId}
      selection={candidateSelection} onApplied={controller.onReviewedCandidate}
      nextRound={{
        selectedPresets: controller.selectedPresets, feedback: controller.feedback,
        onTogglePreset: controller.togglePreset, onFeedbackChange: controller.setFeedback,
        onGenerate: () => controller.generateMutation.mutate(undefined, {
          onSuccess: ({ batch }) => {
            const first = batch?.candidates[0];
            if (batch && first) candidateSelection.select(candidateAnchor(batch.id, first.id));
          },
        }),
      }}
      disabled={applyingCandidate || controller.generateMutation.isPending || controller.refineTitleMutation.isPending || controller.confirmMutation.isPending}>
      {creationContent}
    </CandidateReviewWorkspace> : creationContent}
  </Dialog>;
}

interface AutoDirectorCreateErrorBoundaryState {
  failed: boolean;
}

class AutoDirectorCreateErrorBoundary extends Component<
  { children: ReactNode },
  AutoDirectorCreateErrorBoundaryState
> {
  state: AutoDirectorCreateErrorBoundaryState = { failed: false };

  static getDerivedStateFromError(): AutoDirectorCreateErrorBoundaryState {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Auto-director creation page crashed", error, info);
  }

  render() {
    if (!this.state.failed) {
      return this.props.children;
    }

    return (
      <div className="flex min-h-[60vh] items-center justify-center px-4 py-12">
        <div className="w-full max-w-lg text-center">
          <h1 className="text-2xl font-semibold text-foreground">{uiI18n.t("theCreationPageEncounteredAProblem", {ns: "novelSetup"})}</h1>
          <p className="mt-3 text-sm leading-6 text-muted-foreground">{uiI18n.t("reloadToRestoreTheCreationDraftSavedOnThis", {ns: "novelSetup"})}</p>
          <Button type="button" className="mt-6" onClick={() => window.location.reload()}>{uiI18n.t("reloadCreationPage", {ns: "novelSetup"})}</Button>
        </div>
      </div>
    );
  }
}

export default function AutoDirectorCreateRoute() {
  useUiTranslation("novelSetup");
  const [searchParams] = useSearchParams();
  const scopeKey = buildAutoDirectorCreateDraftScope({
    marketBriefId: searchParams.get("marketBriefId") ?? "",
    referenceMode: searchParams.get("referenceMode") ?? "",
    referenceBookAnalysisId: searchParams.get("bookAnalysisId") ?? "",
    referenceDocumentId: searchParams.get("sourceDocumentId") ?? "",
    initialStyleProfileId: searchParams.get("styleProfileId") ?? "",
  });
  return (
    <AutoDirectorCreateErrorBoundary>
      <AutoDirectorCreatePage key={`${scopeKey}:${readCandidateTaskId(searchParams) || searchParams.get("workflowTaskId") || "draft"}`} />
    </AutoDirectorCreateErrorBoundary>
  );
}
