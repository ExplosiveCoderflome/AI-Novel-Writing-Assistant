import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { normalizeWritingLanguage } from "@ai-novel/shared/types/novel";
import { BOOK_ANALYSIS_SECTIONS, type BookAnalysisSectionKey } from "@ai-novel/shared/types/bookAnalysis";
import type { NovelCreateResourceRecommendation } from "@ai-novel/shared/types/novelResourceRecommendation";
import { filterGenreTreeForLanguage, flattenGenreTreeOptions, getGenreTree } from "@/api/genre";
import { bootstrapNovelWorkflow } from "@/api/novelWorkflow";
import { createNovel, getNovelDetail } from "@/api/novel";
import {getDirectorWorkspaceHref, getNovelWorkspaceHref} from "@/lib/novelRoutes";
import { queryKeys } from "@/api/queryKeys";
import { filterStoryModeTreeForLanguage, flattenStoryModeTreeOptions, getStoryModeTree } from "@/api/storyMode";
import { getWorldList } from "@/api/world";
import { Button } from "@/components/ui/button";
import { createUiMessageError, getLocale, useTranslation } from "@/i18n";
import { buildCandidateTaskHref } from "@/lib/novelRoutes";
import { replaceSearchParamsKeepingHash } from "@/lib/oneShotUrlParams";
import NovelBasicInfoForm from "./components/NovelBasicInfoForm";
import NovelCreateResourceRecommendationCard from "./components/NovelCreateResourceRecommendationCard";
import { BookFramingQuickFillButton } from "./components/basicInfoForm/BookFramingQuickFillButton";
import NovelCreateTitleQuickFill from "./components/titleWorkshop/NovelCreateTitleQuickFill";
import { useNovelContinuationSources } from "./hooks/useNovelContinuationSources";
import { useLLMStore } from "@/store/llmStore";
import {
  buildManualNovelCreatePayload,
  createDefaultNovelBasicFormState,
  matchesAppliedResourceRecommendation,
  patchNovelBasicForm,
  type NovelBasicFormState,
} from "./novelBasicInfo.shared";

const ALL_BOOK_ANALYSIS_SECTIONS: readonly BookAnalysisSectionKey[] = BOOK_ANALYSIS_SECTIONS.map((section) => section.key);
const TRANSFERABLE_BOOK_ANALYSIS_SECTIONS: readonly BookAnalysisSectionKey[] = [
  "plot_structure",
  "themes",
  "style_technique",
  "market_highlights",
];
const MANUAL_CREATE_REFERENCE_PARAM_KEYS = [
  "bookAnalysisId",
  "sourceDocumentId",
  "referenceMode",
  "referenceTitle",
] as const;

export interface ManualCreateReferenceParams {
  bookAnalysisId?: string;
  sourceDocumentId?: string;
  referenceMode?: string;
  referenceTitle?: string;
}

export function applyManualCreateReferenceParams(
  current: NovelBasicFormState,
  input: ManualCreateReferenceParams,
  descriptions?: { continuation: string; adaptation: string },
): NovelBasicFormState | null {
  const mode = input.referenceMode === "continuation"
    ? "continuation"
    : input.referenceMode === "adaptation"
      ? "adaptation"
      : "";
  const bookAnalysisId = input.bookAnalysisId?.trim() ?? "";
  const sourceDocumentId = input.sourceDocumentId?.trim() ?? "";
  if (!mode || !bookAnalysisId) {
    return null;
  }
  if (mode === "continuation") {
    return patchNovelBasicForm(current, {
      writingMode: "continuation",
      continuationSourceType: "knowledge_document",
      sourceKnowledgeDocumentId: sourceDocumentId,
      continuationBookAnalysisId: sourceDocumentId ? bookAnalysisId : "",
      continuationBookAnalysisSections: sourceDocumentId ? [...ALL_BOOK_ANALYSIS_SECTIONS] : [],
      ...(descriptions?.continuation ? { description: current.description || descriptions.continuation } : {}),
    });
  }
  return patchNovelBasicForm(current, {
    writingMode: "original",
    referenceBookAnalysisId: bookAnalysisId,
    referenceBookAnalysisSections: [...TRANSFERABLE_BOOK_ANALYSIS_SECTIONS],
    ...(descriptions?.adaptation ? { description: current.description || descriptions.adaptation } : {}),
  });
}

export default function NovelCreate() {
  const { t } = useTranslation("novelSetup");
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const llmSelection = useLLMStore();
  const [searchParams, setSearchParams] = useSearchParams();
  const [basicForm, setBasicForm] = useState(() => createDefaultNovelBasicFormState(searchParams.get("workflowTaskId") ? undefined : normalizeWritingLanguage(getLocale())));
  const [appliedRecommendation, setAppliedRecommendation] = useState<NovelCreateResourceRecommendation | null>(null);
  const latestBasicFormRef = useRef(basicForm);
  latestBasicFormRef.current = basicForm;

  const workflowTaskIdFromQuery = searchParams.get("workflowTaskId") ?? "";
  const workflowMode = searchParams.get("mode");
  const referenceMode = searchParams.get("referenceMode") === "continuation"
    ? "continuation"
    : searchParams.get("referenceMode") === "adaptation"
      ? "adaptation"
      : "";
  const referenceBookAnalysisId = searchParams.get("bookAnalysisId")?.trim() ?? "";
  const referenceDocumentId = searchParams.get("sourceDocumentId")?.trim() ?? "";
  const referenceTitle = searchParams.get("referenceTitle")?.trim() ?? "";
  const [attachedReferenceTitle, setAttachedReferenceTitle] = useState(referenceTitle);
  const referenceAppliedRef = useRef<string | null>(null);
  const submittingTask = useRef("");

  const consumeManualCreateReferenceParams = () => {
    if (!MANUAL_CREATE_REFERENCE_PARAM_KEYS.some((key) => searchParams.has(key))) {
      return;
    }
    replaceSearchParamsKeepingHash(
      navigate,
      location,
      searchParams,
      MANUAL_CREATE_REFERENCE_PARAM_KEYS,
    );
  };

  const worldListQuery = useQuery({
    queryKey: queryKeys.worlds.all,
    queryFn: getWorldList,
  });

  const genreTreeQuery = useQuery({
    queryKey: queryKeys.genres.all,
    queryFn: getGenreTree,
  });
  const genreOptions = flattenGenreTreeOptions(
    filterGenreTreeForLanguage(genreTreeQuery.data?.data ?? [], basicForm.writingLanguage, [basicForm.genreId]),
  );
  const storyModeTreeQuery = useQuery({
    queryKey: queryKeys.storyModes.all,
    queryFn: getStoryModeTree,
  });
  const storyModeOptions = flattenStoryModeTreeOptions(
    filterStoryModeTreeForLanguage(
      storyModeTreeQuery.data?.data ?? [],
      basicForm.writingLanguage,
      [basicForm.primaryStoryModeId, basicForm.secondaryStoryModeId],
    ),
  );

  const {
    sourceBookAnalysesQuery,
    sourceNovelOptions,
    sourceKnowledgeOptions,
    sourceNovelBookAnalysisOptions,
  } = useNovelContinuationSources("", basicForm);

  useEffect(() => {
    if (workflowTaskIdFromQuery || workflowMode === "director") {
      return;
    }
    const referenceKey = `${referenceMode}:${referenceBookAnalysisId}:${referenceDocumentId}`;
    if (!referenceMode || !referenceBookAnalysisId || referenceAppliedRef.current === referenceKey) {
      return;
    }
    referenceAppliedRef.current = referenceKey;
    setAttachedReferenceTitle(referenceTitle);
    const sourceLabel = referenceTitle
      ? (getLocale() === "en" ? `"${referenceTitle}"` : `《${referenceTitle}》`)
      : t("referenceBookFallbackLabel");
    setBasicForm((prev) => {
      const next = applyManualCreateReferenceParams(
        prev,
        {
          bookAnalysisId: referenceBookAnalysisId,
          sourceDocumentId: referenceDocumentId,
          referenceMode,
          referenceTitle,
        },
        {
          continuation: t("manualCreateContinuationDescription", { source: sourceLabel }),
          adaptation: t("manualCreateAdaptationDescription", { source: sourceLabel }),
        },
      );
      if (!next) return prev;
      latestBasicFormRef.current = next;
      return next;
    });
  }, [referenceBookAnalysisId, referenceDocumentId, referenceMode, referenceTitle, t, workflowMode, workflowTaskIdFromQuery]);

  useEffect(() => {
    if (
      basicForm.writingMode !== "continuation"
      || !basicForm.continuationBookAnalysisId
    ) {
      return;
    }
    if (
      sourceBookAnalysesQuery.isPending
      || sourceBookAnalysesQuery.isLoading
      || sourceBookAnalysesQuery.isFetching
      || sourceBookAnalysesQuery.data === undefined
    ) {
      return;
    }
    const exists = sourceNovelBookAnalysisOptions.some((item) => item.id === basicForm.continuationBookAnalysisId);
    if (exists) {
      return;
    }
    setBasicForm((prev) => {
      const next = {
        ...prev,
        continuationBookAnalysisId: "",
        continuationBookAnalysisSections: [],
      };
      latestBasicFormRef.current = next;
      return next;
    });
  }, [
    basicForm.continuationBookAnalysisId,
    basicForm.writingMode,
    sourceBookAnalysesQuery.data,
    sourceBookAnalysesQuery.isFetching,
    sourceBookAnalysesQuery.isLoading,
    sourceBookAnalysesQuery.isPending,
    sourceNovelBookAnalysisOptions,
  ]);

  useEffect(() => {
    if (workflowMode !== "director") {
      return;
    }
    navigate(workflowTaskIdFromQuery
      ? buildCandidateTaskHref(workflowTaskIdFromQuery)
      : "/novels/auto-director", { replace: true });
  }, [navigate, workflowMode, workflowTaskIdFromQuery]);

  const restoreWorkflowMutation = useMutation({
    mutationFn: () => bootstrapNovelWorkflow({
      workflowTaskId: workflowTaskIdFromQuery || undefined,
      lane: "manual_create",
    }),
    onSuccess: async (response) => {
      const task = response.data;
      if (!task) {
        return;
      }
      const linkedNovelId = task.resumeTarget?.novelId;
      if (linkedNovelId) {
        const novel = (await getNovelDetail(linkedNovelId)).data;
        if (novel) navigate(getNovelWorkspaceHref(novel), {replace: true});
        return;
      }
      const seedPayload = (task.meta.seedPayload ?? null) as {
        basicForm?: Partial<typeof basicForm>;
        writingLanguage?: unknown;
        resourceRecommendation?: NovelCreateResourceRecommendation | null;
      } | null;
      const nextForm = patchNovelBasicForm(createDefaultNovelBasicFormState(), {
        ...seedPayload?.basicForm,
        writingLanguage: normalizeWritingLanguage(seedPayload?.basicForm?.writingLanguage ?? seedPayload?.writingLanguage),
      });
      latestBasicFormRef.current = nextForm;
      setBasicForm(nextForm);
      setAppliedRecommendation(
        seedPayload?.resourceRecommendation && matchesAppliedResourceRecommendation(nextForm, seedPayload.resourceRecommendation)
          ? seedPayload.resourceRecommendation
          : null,
      );
      if (task.id !== workflowTaskIdFromQuery) {
        setSearchParams((prev) => {
          const next = new URLSearchParams(prev);
          next.set("workflowTaskId", task.id);
          return next;
        }, { replace: true });
      }
    },
  });

  useEffect(() => {
    if (!workflowTaskIdFromQuery || workflowMode === "director" || workflowTaskIdFromQuery === submittingTask.current) {
      return;
    }
    restoreWorkflowMutation.mutate();
  }, [workflowTaskIdFromQuery, workflowMode]);

  const submitLockRef = useRef(false);
  const [isSubmittingNavigation, setIsSubmittingNavigation] = useState(false);

  const createNovelMutation = useMutation({
    mutationFn: async () => {
      const taskId = workflowTaskIdFromQuery || submittingTask.current || `manual-create-${Array.from(
        crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0"),
      ).join("")}`;
      submittingTask.current = taskId;
      if (!workflowTaskIdFromQuery) {
        setSearchParams(previous => {
          const next = new URLSearchParams(previous);
          next.set("workflowTaskId", taskId);
          for (const key of MANUAL_CREATE_REFERENCE_PARAM_KEYS) next.delete(key);
          return next;
        }, {replace: true});
      }
      const task = await bootstrapNovelWorkflow({
        workflowTaskId: taskId,
        lane: "manual_create",
        title: basicForm.title,
        seedPayload: {
          basicForm,
          ...(appliedRecommendation ? { resourceRecommendation: appliedRecommendation } : {}),
        },
      }, "inline");
      if (!task.data?.id) throw createUiMessageError({ key: "novelSetup:presentation.taskSaveFailed" });
      return createNovel(
        buildManualNovelCreatePayload(basicForm, task.data.id, llmSelection, appliedRecommendation),
        "inline",
      );
    },
    onSuccess: async (response) => {
      try {
        await queryClient.invalidateQueries({ queryKey: queryKeys.novels.all });
      } catch {
        // Keep navigation resilient even if list cache invalidation fails transiently.
      }
      if (response.data?.id) {
        const directorHref = getDirectorWorkspaceHref(response.data);
        if (directorHref) {
          navigate(
            directorHref,
            response.data.foundation
              ? { state: { createdFoundation: response.data.foundation } }
              : undefined,
          );
          return;
        }
        const search = new URLSearchParams();
        search.set("stage", "basic");
        navigate(`/novels/${response.data.id}/edit?${search.toString()}`);
        return;
      }
      submitLockRef.current = false;
      setIsSubmittingNavigation(false);
    },
    onError: () => {
      submitLockRef.current = false;
      setIsSubmittingNavigation(false);
    },
  });

  const handleCreateSubmit = () => {
    if (submitLockRef.current || createNovelMutation.isPending || isSubmittingNavigation) {
      return;
    }
    submitLockRef.current = true;
    setIsSubmittingNavigation(true);
    createNovelMutation.mutate();
  };

  return (
    <div className="mx-auto max-w-5xl space-y-7 px-3 py-4 sm:px-4 lg:px-0">
      <section className="flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
        <div className="max-w-3xl">
          <h1 className="text-3xl font-semibold tracking-normal text-foreground">{t("presentation.createProject")}</h1>
          <p className="mt-3 text-sm leading-6 text-muted-foreground">
            {t("presentation.projectIntro")}
          </p>
        </div>
        <Button type="button" asChild className="shrink-0">
          <Link to="/novels/auto-director">{t("presentation.startWithDirector")}</Link>
        </Button>
      </section>

      <section className="space-y-4">
        <div>
          <div className="text-lg font-semibold leading-7 text-foreground">{t("manualCreate")}</div>
          <div className="mt-1 max-w-3xl text-sm leading-6 text-muted-foreground">
            {t("presentation.manualIntro")}
          </div>
        </div>
        {basicForm.writingMode === "original" && basicForm.referenceBookAnalysisId ? (
          <div className="flex flex-col gap-3 rounded-lg bg-muted/35 px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <div className="font-medium text-foreground">
                {t("manualCreateReferenceBannerTitle", {
                  source: attachedReferenceTitle
                    ? (getLocale() === "en" ? `"${attachedReferenceTitle}"` : `《${attachedReferenceTitle}》`)
                    : t("referenceBookFallbackLabel"),
                })}
              </div>
              <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
                {t("manualCreateReferenceBannerDesc")}
              </p>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="shrink-0 self-start sm:self-auto"
              onClick={() => {
                const sourceLabel = attachedReferenceTitle
                  ? (getLocale() === "en" ? `"${attachedReferenceTitle}"` : `《${attachedReferenceTitle}》`)
                  : t("referenceBookFallbackLabel");
                const autoDescription = t("manualCreateAdaptationDescription", { source: sourceLabel });
                setBasicForm((prev) => {
                  const next = patchNovelBasicForm(prev, {
                    referenceBookAnalysisId: "",
                    referenceBookAnalysisSections: [],
                    ...(prev.description === autoDescription ? { description: "" } : {}),
                  });
                  latestBasicFormRef.current = next;
                  return next;
                });
                setAttachedReferenceTitle("");
                consumeManualCreateReferenceParams();
              }}
            >
              {t("manualCreateReferenceClear")}
            </Button>
          </div>
        ) : null}
        <NovelBasicInfoForm
          key={restoreWorkflowMutation.data?.data?.id}
          basicForm={basicForm}
          genreOptions={genreOptions}
          storyModeOptions={storyModeOptions}
          worldOptions={worldListQuery.data?.data ?? []}
          sourceNovelOptions={sourceNovelOptions}
          sourceKnowledgeOptions={sourceKnowledgeOptions}
          sourceNovelBookAnalysisOptions={sourceNovelBookAnalysisOptions}
          isLoadingSourceNovelBookAnalyses={sourceBookAnalysesQuery.isLoading}
          availableBookAnalysisSections={[...BOOK_ANALYSIS_SECTIONS]}
          onFormChange={(patch) => {
            if (createNovelMutation.isError) createNovelMutation.reset();
            setBasicForm((prev) => {
              const next = patchNovelBasicForm(prev, patch);
              if (appliedRecommendation && !matchesAppliedResourceRecommendation(next, appliedRecommendation)) {
                setAppliedRecommendation(null);
                if (
                  patch.powerSystemPreference === undefined
                  && next.powerSystemPreference === appliedRecommendation.powerSystem?.mode
                ) {
                  next.powerSystemPreference = "ai_recommend";
                }
              }
              latestBasicFormRef.current = next;
              return next;
            });
          }}
          onSubmit={handleCreateSubmit}
          isSubmitting={createNovelMutation.isPending || isSubmittingNavigation}
          submitLabel={t("presentation.createAndOpen")}
          showPublicationStatus={false}
          framingQuickFill={(
            <BookFramingQuickFillButton
              basicForm={basicForm}
              genreOptions={genreOptions}
              onApplySuggestion={(patch) => setBasicForm((prev) => {
                const next = patchNovelBasicForm(prev, patch);
                latestBasicFormRef.current = next;
                return next;
              })}
            />
          )}
          resourceRecommendation={(
            <NovelCreateResourceRecommendationCard
              basicForm={basicForm}
              initialRecommendation={appliedRecommendation}
              onApplySuggestion={(patch) => setBasicForm((prev) => {
                const next = patchNovelBasicForm(prev, patch);
                latestBasicFormRef.current = next;
                return next;
              })}
              onApplyRecommendation={(recommendation) => {
                const nextForm = patchNovelBasicForm(latestBasicFormRef.current, {
                  genreId: recommendation.genre.id,
                  primaryStoryModeId: recommendation.primaryStoryMode.id,
                  secondaryStoryModeId: recommendation.secondaryStoryMode?.id ?? "",
                  ...(recommendation.powerSystem?.mode ? { powerSystemPreference: recommendation.powerSystem.mode } : {}),
                });
                latestBasicFormRef.current = nextForm;
                setAppliedRecommendation(recommendation);
                if (workflowTaskIdFromQuery) {
                  void bootstrapNovelWorkflow({
                    workflowTaskId: workflowTaskIdFromQuery,
                    lane: "manual_create",
                    title: nextForm.title,
                    seedPayload: {
                      basicForm: nextForm,
                      resourceRecommendation: recommendation,
                    },
                  }, "inline").catch(() => undefined);
                }
              }}
            />
          )}
          titleQuickFill={(
            <NovelCreateTitleQuickFill
              basicForm={basicForm}
              onApplyTitle={(title) => setBasicForm((prev) => patchNovelBasicForm(prev, { title }))}
            />
          )}
        />
        {createNovelMutation.isError && <p role="alert" className="text-sm text-destructive">{createNovelMutation.error.message}</p>}
      </section>
    </div>
  );
}
