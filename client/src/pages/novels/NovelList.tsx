import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import type { NovelExportFormat } from "@ai-novel/shared/types/novelExport";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { DirectorContinuationMode } from "@ai-novel/shared/types/novelDirector";
import type {
  DirectorBookAutomationAction,
  DirectorBookAutomationProjection,
} from "@ai-novel/shared/types/directorRuntime";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getDirectorBookAutomationProjection } from "@/api/novelDirector";
import { continueNovelWorkflow } from "@/api/novelWorkflow";
import { deleteNovel, downloadNovelExport, downloadNovelSavedDraft, getNovelList } from "@/api/novel";
import { queryKeys } from "@/api/queryKeys";
import AICockpit from "@/components/autoDirector/AICockpit";
import FirstNovelJourneyStrip from "@/components/onboarding/FirstNovelJourneyStrip";
import { DemoShowcaseBanner } from "@/components/layout/demo/DemoShowcaseBanner";
import { useDemoSession } from "@/components/layout/demo/DemoRuntime";
import { Button } from "@/components/ui/button";
import {
  AppDialogContent,
  Dialog,
} from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import { resolveWorkflowContinuationFeedback } from "@/lib/novelWorkflowContinuation";
import { getDirectorCockpitActionHref, getNovelWorkspaceHref } from "@/lib/novelRoutes";
import {
  getDirectorCockpitContinuationMode,
  isDirectorCockpitContinuationAction,
} from "@/lib/directorCockpitActions";
import { useTaskRecovery } from "@/components/layout/TaskRecoveryContext";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { NovelListEmptyState } from "./components/list/NovelListEmptyState";
import { activeSearchDraft, readListFilters, updateListFilters, type ListFilters } from "./components/list/novelListFilters";
import { NovelListFilterBar } from "./components/list/NovelListFilterBar";
import { NovelListHeader } from "./components/list/NovelListHeader";
import { NovelListPagination } from "./components/list/NovelListPagination";
import { NovelListSkeleton } from "./components/list/NovelListSkeleton";
import { NovelProjectCard } from "./components/list/NovelProjectCard";
import { NovelContinueCard, NovelShelfCard } from "./components/list/NovelShelfCard";
import { copyCoverLocalPath } from "./components/cover/coverPathClipboard";
import { NovelCoverDialog } from "./components/cover/NovelCoverDialog";
import { createDefaultNovelBasicFormState, type NovelBasicFormState } from "./novelBasicInfo.shared";
import {
  buildNovelListSummary,
  buildNovelListSummaryItems,
  classifyNovelListStatus,
  getNovelWorkflowTask,
  isNovelInContinueSection,
  NOVEL_LIST_PAGE_SIZE,
} from "./components/list/novelListViewModel";

import { saveNovelExport } from "@/lib/novelExport";

export default function NovelList() {
  useUiTranslation("novelList");
  const navigate = useNavigate();
  const demo = useDemoSession();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const [exportNovel, setExportNovel] = useState<{ novelId: string; novelTitle: string } | null>(null);
  const storedView = typeof window !== "undefined" ? window.localStorage.getItem("novel-list-view") : null;
  const {view, status, writingMode, narrativeForm, sort, page, search} = readListFilters(searchParams, storedView);
  const filtered = Boolean(search) || status !== "all" || writingMode !== "all" || narrativeForm !== "all";
  const updateFilters = useCallback((patch: Partial<ListFilters>) => {
    setSearchParams(current => updateListFilters(current, { view, ...patch }), {replace: true});
  }, [setSearchParams, view]);
  const [draft, setSearchDraft] = useState<{ base: string; value: string } | null>(null);
  const searchDraft = activeSearchDraft(draft, search);
  useEffect(() => {
    if (draft && draft.base !== search) setSearchDraft(null);
  }, [draft, search]);
  const searchInput = searchDraft ?? search;
  useEffect(() => {
    if (searchDraft === null || searchDraft.trim() === search) return;
    const timer = window.setTimeout(() => {
      updateFilters({search: searchDraft.trim()});
      setSearchDraft(null);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchDraft, search, updateFilters]);
  const [cockpitNovelId, setCockpitNovelId] = useState<string | null>(null);
  const [coverNovelId, setCoverNovelId] = useState<string | null>(null);
  const { candidateCount: recoveryCandidateCount, openDialog: openRecoveryDialog } = useTaskRecovery();

  const novelListQuery = useQuery({
    queryKey: [...queryKeys.novels.list(page, NOVEL_LIST_PAGE_SIZE), search, status, writingMode, narrativeForm, sort],
    queryFn: () => getNovelList({
      page, limit: NOVEL_LIST_PAGE_SIZE, search, status, writingMode, narrativeForm, sort,
    }, "inline"),
    retry: (count, error) => {
      const statusCode = (error as {status?: number}).status;
      return count < 1 && (!statusCode || statusCode >= 500);
    },
    staleTime: 30_000,
    refetchInterval: (query) => {
      const data = query.state.data?.data;
      const activeOnPage = data?.items.some((novel) => {
        const status = classifyNovelListStatus(novel);
        return status === "running" || status === "waiting";
      });
      if (activeOnPage) return 4000;
      return data?.workbenchSummary?.running ? 30_000 : false;
    },
  });

  const cockpitProjectionQuery = useQuery({
    queryKey: cockpitNovelId
      ? queryKeys.novels.directorBookAutomation(cockpitNovelId)
      : ["novels", "director-book-automation", "idle"],
    queryFn: () => getDirectorBookAutomationProjection(cockpitNovelId ?? ""),
    enabled: Boolean(cockpitNovelId),
    staleTime: 10_000,
    refetchInterval: (query) => {
      return query.state.data?.data?.projection.displayState === "processing" ? 4000 : false;
    },
  });

  const [deleteTarget, setDeleteTarget] = useState<{id: string; title: string} | null>(null);
  const deleteNovelMutation = useMutation({
    mutationFn: (id: string) => deleteNovel(id, "inline"),
    onSuccess: async () => {
      setDeleteTarget(null);
      await queryClient.invalidateQueries({ queryKey: queryKeys.novels.all });
      toast.success(uiI18n.t("presentation.novelDeleted", {ns: "novelList"}));
    },
  });

  const downloadNovelMutation = useMutation({
    mutationFn: (input: { novelId: string; novelTitle: string; format: NovelExportFormat }) => downloadNovelExport(
      input.novelId,
      input.format,
      "full",
      input.novelTitle,
    ).then(saveNovelExport),
    onSuccess: (result) => {
      if (result === "cancelled") return;
      toast.success(uiI18n.t(result === "started" ? "presentation.exportStarted" : "presentation.exportSaved", {ns: "novelList"}));
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : uiI18n.t("presentation.couldNotExportTheNovel", {ns: "novelList"}));
    },
  });

  const downloadDraftMutation = useMutation({
    mutationFn: (input: { novelId: string; novelTitle: string }) => downloadNovelSavedDraft(input.novelId, input.novelTitle).then(saveNovelExport),
    onSuccess: (result) => {
      if (result === "cancelled") return;
      toast.success(uiI18n.t(result === "started" ? "draftDownloadStarted" : "presentation.exportSaved", {ns: "novelList"}));
    },
    onError: (error) => toast.error(error.message || uiI18n.t("draftDownloadFailed", {ns: "novelList"})),
  });

  const continueWorkflowMutation = useMutation({
    mutationFn: async (input: {
      taskId: string;
      mode?: DirectorContinuationMode;
    }) => continueNovelWorkflow(input.taskId, input.mode ? { continuationMode: input.mode } : undefined),
    onSuccess: async (response, input) => {
      const invalidations = [
        queryClient.invalidateQueries({ queryKey: queryKeys.novels.all }),
        queryClient.invalidateQueries({ queryKey: ["tasks"] }),
      ];
      if (cockpitNovelId) {
        invalidations.push(
          queryClient.invalidateQueries({ queryKey: queryKeys.novels.directorBookAutomation(cockpitNovelId) }),
        );
      }
      await Promise.all(invalidations);
      const feedback = resolveWorkflowContinuationFeedback(response.data, {
        mode: input.mode,
      });
      if (feedback.tone === "error") {
        toast.error(feedback.message);
        return;
      }
      toast.success(feedback.message);
    },
    onError: (error, input) => {
      toast.error(
        error instanceof Error
          ? error.message
          : input.mode === "auto_execute_range"
            ? uiI18n.t("presentation.couldNotContinueAutomaticExecutionOfTheCurrentChapter", {ns: "novelList"})
            : uiI18n.t("presentation.couldNotContinueAutoDirector", {ns: "novelList"}),
      );
    },
  });

  const allNovels = novelListQuery.data?.data?.items ?? [];
  const totalPages = novelListQuery.data?.data?.totalPages ?? 1;
  const totalNovels = novelListQuery.isSuccess ? novelListQuery.data.data?.total : undefined;
  const selectedCockpitNovel = allNovels.find((item) => item.id === cockpitNovelId) ?? null;
  const cockpitProjection = cockpitProjectionQuery.data?.data?.projection ?? null;

  const currentLocale = uiI18n.resolvedLanguage === "en" ? "en" : "zh-CN";
  const novels = useMemo(() => {
    if (!demo || sort !== "updated") return allNovels;
    const preferredSampleId = currentLocale === "en" ? "demo-sample-novel-en" : "demo-sample-novel-zh";
    const rank = (id: string) => {
      if (!id.startsWith("demo-sample-novel-")) return 0;
      return id === preferredSampleId ? 1 : 2;
    };
    return allNovels.slice().sort((left, right) => rank(left.id) - rank(right.id));
  }, [allNovels, currentLocale, demo, sort]);
  const serverWorkbenchSummary = novelListQuery.data?.data?.workbenchSummary;
  const summary = useMemo(
    () => serverWorkbenchSummary
      ? buildNovelListSummaryItems(serverWorkbenchSummary)
      : buildNovelListSummary(allNovels),
    [allNovels, serverWorkbenchSummary],
  );

  useEffect(() => {
    if (totalNovels !== undefined && page > totalPages) updateFilters({page: totalPages});
  }, [page, totalPages, totalNovels, updateFilters]);

  const handleDelete = (novelId: string, title: string) => {
    deleteNovelMutation.reset();
    setDeleteTarget({ id: novelId, title });
  };

  const handleCopyCoverPath = async (localPath: string) => {
    const copied = await copyCoverLocalPath(localPath);
    if (!copied) {
      toast.error(uiI18n.t("presentation.couldNotCopyCoverPath", { ns: "novelList" }));
      return;
    }
    toast.success(uiI18n.t("presentation.coverPathCopied", { ns: "novelList" }));
  };

  const openNovelEditor = (novelId: string) => {
    const novel = allNovels.find((item) => item.id === novelId);
    if (!novel) {
      navigate(`/novels/${novelId}/edit`);
      return;
    }
    navigate(getNovelWorkspaceHref(novel));
  };

  const handleViewChange = (nextView: "shelf" | "workbench") => {
    window.localStorage.setItem("novel-list-view", nextView);
    updateFilters({view: nextView});
  };

  const coverNovel = coverNovelId ? allNovels.find((item) => item.id === coverNovelId) ?? null : null;
  const continueNovels = useMemo(
    () => sort === "updated" ? novels.filter(isNovelInContinueSection).slice(0, 3) : [],
    [novels, sort],
  );
  const coverBasicForm = useMemo<NovelBasicFormState | null>(() => {
    if (!coverNovel) return null;
    const base = createDefaultNovelBasicFormState(coverNovel.writingLanguage);
    return {
      ...base,
      title: coverNovel.title,
      penName: coverNovel.penName ?? "",
      description: coverNovel.description ?? "",
      targetAudience: coverNovel.targetAudience ?? "",
      bookSellingPoint: coverNovel.bookSellingPoint ?? "",
      competingFeel: coverNovel.competingFeel ?? "",
      first30ChapterPromise: coverNovel.first30ChapterPromise ?? "",
      status: coverNovel.status,
      writingMode: coverNovel.writingMode,
      projectMode: coverNovel.projectMode ?? base.projectMode,
      writingPlatformPreference: coverNovel.writingPlatform ?? base.writingPlatformPreference,
      narrativePov: coverNovel.narrativePov ?? base.narrativePov,
      pacePreference: coverNovel.pacePreference ?? base.pacePreference,
      styleTone: coverNovel.styleTone ?? "",
      emotionIntensity: coverNovel.emotionIntensity ?? base.emotionIntensity,
      aiFreedom: coverNovel.aiFreedom ?? base.aiFreedom,
      postGenerationStyleReviewEnabled: coverNovel.postGenerationStyleReviewEnabled,
      defaultChapterLength: coverNovel.defaultChapterLength ?? base.defaultChapterLength,
      estimatedChapterCount: coverNovel.estimatedChapterCount ?? base.estimatedChapterCount,
      projectStatus: coverNovel.projectStatus ?? base.projectStatus,
      storylineStatus: coverNovel.storylineStatus ?? base.storylineStatus,
      outlineStatus: coverNovel.outlineStatus ?? base.outlineStatus,
      resourceReadyScore: coverNovel.resourceReadyScore ?? base.resourceReadyScore,
    };
  }, [coverNovel]);

  const handleCockpitAction = (
    projection: DirectorBookAutomationProjection,
    action: DirectorBookAutomationAction,
  ) => {
    const taskId = action.commandPayload?.taskId ?? action.target.taskId ?? projection.latestTask?.id;
    if (taskId && isDirectorCockpitContinuationAction(action)) {
      continueWorkflowMutation.mutate({
        taskId,
        mode: getDirectorCockpitContinuationMode(action),
      });
      return;
    }
    setCockpitNovelId(null);
    navigate(getDirectorCockpitActionHref(projection, action));
  };

  return (
    <div className="space-y-5">
      <NovelListHeader
        page={page}
        totalPages={totalPages}
        totalNovels={totalNovels}
        recoveryCandidateCount={recoveryCandidateCount}
        filtered={filtered}
        summary={summary}
        onOpenRecovery={openRecoveryDialog}
        view={view}
        onViewChange={handleViewChange}
      />

      {demo ? (
        <DemoShowcaseBanner featuredNovel={novels[0] ?? null} />
      ) : (
        <FirstNovelJourneyStrip />
      )}
      <NovelListFilterBar
        status={status}
        writingMode={writingMode}
        onStatusChange={status => updateFilters({status})}
        onWritingModeChange={writingMode => updateFilters({writingMode})}
        view={view}
        onViewChange={handleViewChange}
        totalNovels={totalNovels}
        recoveryCandidateCount={recoveryCandidateCount}
        onOpenRecovery={openRecoveryDialog}
        search={searchInput}
        onSearchChange={value => setSearchDraft({ base: search, value })}
        narrativeForm={narrativeForm}
        onNarrativeFormChange={narrativeForm => updateFilters({narrativeForm})}
        sort={sort}
        onSortChange={sort => updateFilters({sort})}
      />

      {novelListQuery.isPending ? (
        <NovelListSkeleton view={view} />
      ) : novelListQuery.isError ? (
        <Card>
          <CardHeader>
            <CardTitle>{uiI18n.t("couldNotLoadTheNovelList", {ns: "novelList"})}</CardTitle>
            <CardDescription>{uiI18n.t("couldNotLoadTheProjectListPleaseTryAgain", {ns: "novelList"})}</CardDescription>
          </CardHeader>
          <CardContent>
            <Button onClick={() => void novelListQuery.refetch()}>{uiI18n.t("reload", {ns: "novelList"})}</Button>
          </CardContent>
        </Card>
      ) : novels.length === 0 ? (
        <NovelListEmptyState
          filtered={filtered}
          onClearFilters={() => {
            setSearchDraft(null);
            updateFilters({search: "", status: "all", writingMode: "all", narrativeForm: "all"});
          }}
        />
      ) : (
        <>
          {view === "shelf" ? (
            <div className="space-y-6">
              {continueNovels.length > 0 ? (
                <section className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-base font-semibold tracking-tight">{uiI18n.t("continueWriting", { ns: "novelList" })}</h2>
                  </div>
                  <div className="grid w-full grid-cols-1 gap-4 lg:grid-cols-2 2xl:grid-cols-3">
                    {continueNovels.map((novel) => (
                      <NovelContinueCard
                        key={`continue-${novel.id}`}
                        novel={novel}
                        onManageCover={demo ? undefined : setCoverNovelId}
                        onCopyCoverPath={demo ? undefined : (localPath) => { void handleCopyCoverPath(localPath); }}
                        onDownload={demo ? undefined : setExportNovel}
                        onDelete={handleDelete}
                      />
                    ))}
                  </div>
                </section>
              ) : null}
              <section className="space-y-3">
                <h2 className="text-base font-semibold tracking-tight">{uiI18n.t("myWorks", { ns: "novelList" })}</h2>
                <div className="grid w-full grid-cols-[repeat(auto-fill,minmax(192px,1fr))] gap-5">
                  {novels.filter((novel) => !continueNovels.some((item) => item.id === novel.id)).map((novel) => (
                    <NovelShelfCard
                      key={novel.id}
                      novel={novel}
                      onManageCover={demo ? undefined : setCoverNovelId}
                      onCopyCoverPath={demo ? undefined : (localPath) => { void handleCopyCoverPath(localPath); }}
                      onDownload={demo ? undefined : setExportNovel}
                      onDelete={handleDelete}
                    />
                  ))}
                </div>
              </section>
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {novels.map((novel) => (
                <NovelProjectCard
                  aiUsageAvailable={novelListQuery.data?.data?.aiUsageAvailable}
                  key={novel.id}
                  novel={novel}
                  continuePendingTaskId={continueWorkflowMutation.isPending
                    ? continueWorkflowMutation.variables?.taskId ?? null
                    : null}
                  downloadPendingNovelId={downloadNovelMutation.isPending
                    ? downloadNovelMutation.variables?.novelId ?? null
                    : null}
                  deletePendingNovelId={deleteNovelMutation.isPending ? deleteNovelMutation.variables ?? null : null}
                  onOpenNovel={openNovelEditor}
                  onOpenCockpit={setCockpitNovelId}
                  onContinueWorkflow={continueWorkflowMutation.mutate}
                  onDownload={demo ? undefined : setExportNovel}
                  onDelete={handleDelete}
                />
              ))}
            </div>
          )}
          <NovelListPagination
            page={page}
            totalPages={totalPages}
            isFetching={novelListQuery.isFetching}
            onPageChange={page => updateFilters({page})}
          />
        </>
      )}

      <Dialog open={Boolean(deleteTarget)} onOpenChange={open => {
        if (!open && !deleteNovelMutation.isPending) setDeleteTarget(null);
      }}>
        <AppDialogContent
          title={uiI18n.t("deleteWork", {ns: "novelList"})}
          description={uiI18n.t("deleteWarning", {ns: "novelList"})}
          className="max-w-md"
          footerClassName="gap-2"
          footer={<>
            <Button variant="outline" disabled={deleteNovelMutation.isPending} onClick={() => setDeleteTarget(null)}>
              {uiI18n.t("cancelDelete", {ns: "novelList"})}
            </Button>
            <Button variant="destructive" disabled={!deleteTarget || deleteNovelMutation.isPending}
              onClick={() => deleteTarget && deleteNovelMutation.mutate(deleteTarget.id)}>
              {uiI18n.t("deleteWork", {ns: "novelList"})}
            </Button>
          </>}
        >
          <p className="break-words font-medium">{deleteTarget?.title}</p>
          <ul className="mt-3 list-disc space-y-2 pl-5 text-sm">
            <li>{uiI18n.t("deleteContent", {ns: "novelList"})}</li>
            <li>{uiI18n.t("deleteHistory", {ns: "novelList"})}</li>
          </ul>
          <p className="mt-3 text-sm text-muted-foreground">{uiI18n.t("deleteKeep", {ns: "novelList"})}</p>
          {deleteNovelMutation.isError && <p role="alert" className="mt-3 text-sm text-destructive">{deleteNovelMutation.error.message}</p>}
        </AppDialogContent>
      </Dialog>

      <Dialog open={Boolean(exportNovel)} onOpenChange={(open) => { if (!open) setExportNovel(null); }}>
        <AppDialogContent title={uiI18n.t("exportWork", {ns: "novelList"})} description={uiI18n.t("chooseADownloadFormatFor", {ns: "novelList", value1: uiTextValue((exportNovel?.novelTitle ?? ""), "template")})} className="max-w-md">
          <div className="mb-4 space-y-2 border-b pb-4">
            <Button disabled={downloadDraftMutation.isPending} onClick={() => { if (exportNovel) downloadDraftMutation.mutate(exportNovel); }}>
              {downloadDraftMutation.isPending ? uiI18n.t("preparingSavedDraft", {ns: "novelList"}) : uiI18n.t("downloadSavedDraft", {ns: "novelList"})}
            </Button>
            <p className="text-sm leading-6 text-muted-foreground">{uiI18n.t("savedDraftNoAi", {ns: "novelList"})}</p>
          </div>
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              {([ ["txt", uiI18n.t("presentation.txtManuscript", {ns: "novelList"})], ["zip", uiI18n.t("presentation.zipByChapter", {ns: "novelList"})], ["markdown", "Markdown"], ["json", "JSON"] ] as const).map(([format, label]) => (
                <Button key={format} variant="outline" disabled={downloadNovelMutation.isPending}
                  onClick={() => { if (exportNovel) downloadNovelMutation.mutate({ ...exportNovel, format }); }}>
                  {downloadNovelMutation.isPending && downloadNovelMutation.variables.format === format ? uiI18n.t("exporting2", {ns: "novelList"}) : label}
                </Button>
              ))}
            </div>
            <p className="text-xs leading-5 text-muted-foreground">{uiI18n.t("exportFormatHint", {ns: "novelList"})}</p>
          </div>
        </AppDialogContent>
      </Dialog>

      {coverNovel && coverBasicForm ? (
        <NovelCoverDialog
          open={Boolean(coverNovelId)}
          novelId={coverNovel.id}
          basicForm={coverBasicForm}
          genreOptions={[]}
          storyModeOptions={[]}
          worldOptions={[]}
          onOpenChange={(open) => {
            if (!open) {
              setCoverNovelId(null);
              void queryClient.invalidateQueries({ queryKey: queryKeys.novels.all });
            }
          }}
        />
      ) : null}

      <Dialog
        open={Boolean(cockpitNovelId)}
        onOpenChange={(open) => {
          if (!open) {
            setCockpitNovelId(null);
          }
        }}
      >
        <AppDialogContent
          className="max-w-2xl"
          title={uiI18n.t("aiCockpit", {ns: "novelList"})}
          description={
            selectedCockpitNovel?.title
              ? uiI18n.t("viewAiProgressAndNextStepsFor", {ns: "novelList", title: uiTextValue((selectedCockpitNovel.title), "template")})
              : uiI18n.t("viewAiProgressAndNextStepsForThisNovel", {ns: "novelList"})
          }
        >
          {cockpitProjectionQuery.isPending ? (
            <div className="rounded-lg border p-3 text-sm text-muted-foreground">{uiI18n.t("loadingAiStatusForThisNovel", {ns: "novelList"})}</div>
          ) : cockpitProjectionQuery.isError ? (
            <div className="rounded-lg border p-3">
              <div className="text-sm text-muted-foreground">{uiI18n.t("couldNotLoadAiStatusForThisNovelPlease", {ns: "novelList"})}</div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="mt-3"
                onClick={() => void cockpitProjectionQuery.refetch()}
              >{uiI18n.t("reload2", {ns: "novelList"})}</Button>
            </div>
          ) : cockpitProjection ? (
            <AICockpit
              projection={cockpitProjection}
              mode="focusedNovel"
              isActionPending={continueWorkflowMutation.isPending}
              onAction={handleCockpitAction}
              onOpenNovel={(projection) => {
                setCockpitNovelId(null);
                navigate(projection.focusNovel.href);
              }}
            />
          ) : (
            <AICockpit fallbackSummary={uiI18n.t("presentation.thisNovelHasNoAiExecutionTaskNeedingAttention", {ns: "novelList"})} />
          )}
        </AppDialogContent>
      </Dialog>
    </div>
  );
}
