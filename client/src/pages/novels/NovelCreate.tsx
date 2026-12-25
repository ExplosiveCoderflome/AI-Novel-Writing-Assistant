import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { normalizeWritingLanguage } from "@ai-novel/shared/types/novel";
import { BOOK_ANALYSIS_SECTIONS } from "@ai-novel/shared/types/bookAnalysis";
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
} from "./novelBasicInfo.shared";

export default function NovelCreate() {
  const { t } = useTranslation("novelSetup");
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const llmSelection = useLLMStore();
  const [searchParams, setSearchParams] = useSearchParams();
  const [basicForm, setBasicForm] = useState(() => createDefaultNovelBasicFormState(searchParams.get("workflowTaskId") ? undefined : normalizeWritingLanguage(getLocale())));
  const [appliedRecommendation, setAppliedRecommendation] = useState<NovelCreateResourceRecommendation | null>(null);
  const latestBasicFormRef = useRef(basicForm);
  latestBasicFormRef.current = basicForm;

  const workflowTaskIdFromQuery = searchParams.get("workflowTaskId") ?? "";
  const workflowMode = searchParams.get("mode");
  const submittingTask = useRef("");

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
    if (
      basicForm.writingMode !== "continuation"
      || !basicForm.continuationBookAnalysisId
    ) {
      return;
    }
    if (sourceBookAnalysesQuery.isLoading || sourceBookAnalysesQuery.isFetching) {
      return;
    }
    const exists = sourceNovelBookAnalysisOptions.some((item) => item.id === basicForm.continuationBookAnalysisId);
    if (exists) {
      return;
    }
    setBasicForm((prev) => ({
      ...prev,
      continuationBookAnalysisId: "",
      continuationBookAnalysisSections: [],
    }));
  }, [
    basicForm.continuationBookAnalysisId,
    basicForm.writingMode,
    sourceBookAnalysesQuery.isFetching,
    sourceBookAnalysesQuery.isLoading,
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
      await queryClient.invalidateQueries({ queryKey: queryKeys.novels.all });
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
      }
    },
  });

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
          onSubmit={() => createNovelMutation.mutate()}
          isSubmitting={createNovelMutation.isPending}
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
