import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { GitBranch, Loader2, Merge, ShieldAlert } from "lucide-react";
import type { StoryBranchMergePreview, StoryBranchSession } from "@ai-novel/shared/types/novel";
import {
  exploreNovelStoryBranches,
  mergeNovelStoryBranchScene,
  previewNovelStoryBranchMerge,
} from "@/api/novel";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { presentErrorMessage, useTranslation } from "@/i18n";
import { useLLMStore } from "@/store/llmStore";
import { readableChapter, type WorkspaceChapter } from "../model";

interface StoryBranchingSectionProps {
  novelId: string;
  chapters: readonly WorkspaceChapter[];
  preview?: boolean;
  initialPrefill?: {
    forkAfterChapterOrder: number;
    authorQuestion: string;
    nonce: number;
  } | null;
}

export function resolveDefaultMergeTargetChapterId(
  readableChapters: readonly WorkspaceChapter[],
  forkOrder: number,
  previewTargetOrders?: readonly number[],
): string {
  const afterFork = readableChapters.filter((ch) => ch.order > forkOrder);
  if (afterFork.length === 0) return "";
  if (previewTargetOrders && previewTargetOrders.length > 0) {
    const exactPreview = afterFork.find((ch) => ch.order === previewTargetOrders[0]);
    if (exactPreview) return exactPreview.id;
  }
  const nextChapter = afterFork.find((ch) => ch.order === forkOrder + 1);
  if (nextChapter) return nextChapter.id;
  return afterFork[0]?.id ?? "";
}

export function StoryBranchingSection({
  novelId,
  chapters,
  preview = false,
  initialPrefill = null,
}: StoryBranchingSectionProps) {
  const { t } = useTranslation("directorNext");
  const llm = useLLMStore();
  const queryClient = useQueryClient();

  const readableChapters = useMemo(
    () => chapters.filter(readableChapter).sort((a, b) => a.order - b.order),
    [chapters],
  );
  const [forkOrder, setForkOrder] = useState<number>(() => readableChapters[readableChapters.length - 1]?.order ?? 1);
  const [question, setQuestion] = useState("");
  const [includeTrialScene, setIncludeTrialScene] = useState(true);
  const [session, setSession] = useState<StoryBranchSession | null>(null);
  const [mergePreview, setMergePreview] = useState<StoryBranchMergePreview | null>(null);
  const [targetChapterId, setTargetChapterId] = useState<string>(() => (
    resolveDefaultMergeTargetChapterId(
      readableChapters,
      readableChapters[readableChapters.length - 1]?.order ?? 1,
    )
  ));

  const mergeableChapters = useMemo(() => {
    const activeForkOrder = session?.forkAfterChapterOrder ?? forkOrder;
    return readableChapters.filter((ch) => ch.order > activeForkOrder);
  }, [forkOrder, readableChapters, session?.forkAfterChapterOrder]);

  const effectiveTargetChapterId = mergeableChapters.some((ch) => ch.id === targetChapterId)
    ? targetChapterId
    : resolveDefaultMergeTargetChapterId(
      readableChapters,
      session?.forkAfterChapterOrder ?? forkOrder,
      mergePreview?.targetChapterOrders,
    );

  const appliedQuestionNonceRef = useRef<number | null>(null);
  const appliedForkNonceRef = useRef<number | null>(null);

  useEffect(() => {
    if (!initialPrefill) return;
    if (appliedQuestionNonceRef.current !== initialPrefill.nonce) {
      appliedQuestionNonceRef.current = initialPrefill.nonce;
      if (initialPrefill.authorQuestion.trim()) {
        setQuestion(initialPrefill.authorQuestion.trim());
      }
    }
    if (
      appliedForkNonceRef.current !== initialPrefill.nonce
      && readableChapters.some((ch) => ch.order === initialPrefill.forkAfterChapterOrder)
    ) {
      appliedForkNonceRef.current = initialPrefill.nonce;
      const nextFork = initialPrefill.forkAfterChapterOrder;
      setForkOrder(nextFork);
      setSession((prev) => (prev && prev.forkAfterChapterOrder !== nextFork ? null : prev));
      setMergePreview(null);
      setTargetChapterId(resolveDefaultMergeTargetChapterId(readableChapters, nextFork));
    }
  }, [initialPrefill?.nonce, readableChapters]);

  const exploreMutation = useMutation({
    mutationFn: async () => {
      const response = await exploreNovelStoryBranches(novelId, {
        forkAfterChapterOrder: forkOrder,
        authorQuestion: question.trim(),
        projectionChapters: 5,
        includeTrialScene,
        provider: llm.provider,
        model: llm.model,
      });
      if (!response.success || !response.data) {
        throw new Error(response.error || t("readerStudio.branching.runError"));
      }
      return response.data;
    },
    onSuccess: (data) => {
      setSession(data);
      setMergePreview(null);
      setTargetChapterId(resolveDefaultMergeTargetChapterId(readableChapters, data.forkAfterChapterOrder));
    },
    onError: (error) => {
      toast.error(error instanceof Error ? presentErrorMessage(error) : t("readerStudio.branching.runError"));
    },
  });

  const previewMergeMutation = useMutation({
    mutationFn: async (params: { branchId: string; targetChapterId?: string }) => {
      if (!session) throw new Error(t("readerStudio.branching.runError"));
      const requestedTargetId = params.targetChapterId
        || effectiveTargetChapterId
        || resolveDefaultMergeTargetChapterId(
          readableChapters,
          session.forkAfterChapterOrder,
        );
      const response = await previewNovelStoryBranchMerge(novelId, {
        session,
        branchId: params.branchId,
        mode: "single_trial_scene",
        ...(requestedTargetId ? { targetChapterId: requestedTargetId } : {}),
      });
      if (!response.success || !response.data) {
        throw new Error(response.error || t("readerStudio.branching.runError"));
      }
      return response.data;
    },
    onSuccess: (data) => {
      setMergePreview(data);
      if (data.targetChapterId && mergeableChapters.some((ch) => ch.id === data.targetChapterId)) {
        setTargetChapterId(data.targetChapterId);
      } else {
        setTargetChapterId(resolveDefaultMergeTargetChapterId(
          readableChapters,
          session?.forkAfterChapterOrder ?? forkOrder,
          data.targetChapterOrders,
        ));
      }
    },
    onError: (error) => {
      toast.error(error instanceof Error ? presentErrorMessage(error) : t("readerStudio.branching.runError"));
    },
  });

  const mergeMutation = useMutation({
    mutationFn: async (branchId: string) => {
      if (!session) throw new Error(t("readerStudio.branching.runError"));
      const activePreview = mergePreview?.branchId === branchId ? mergePreview : null;
      const response = await mergeNovelStoryBranchScene(novelId, {
        session,
        branchId,
        targetChapterId: effectiveTargetChapterId,
        mode: "single_trial_scene",
        ...(activePreview?.targetChapterId === effectiveTargetChapterId && activePreview.targetChapterHash
          ? { expectedTargetChapterHash: activePreview.targetChapterHash }
          : {}),
      });
      if (!response.success || !response.data?.merged) {
        throw new Error(response.error || response.data?.reason || t("readerStudio.branching.runError"));
      }
      return response.data;
    },
    onSuccess: async () => {
      setMergePreview(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["directorBookWorkspace", novelId] }),
        queryClient.invalidateQueries({ queryKey: ["director-book-history", novelId] }),
        queryClient.invalidateQueries({ queryKey: ["director-workspace-chapter-prose", novelId] }),
      ]);
      toast.success(t("readerStudio.branching.mergedToast"));
    },
    onError: (error) => {
      toast.error(error instanceof Error ? presentErrorMessage(error) : t("readerStudio.branching.runError"));
    },
  });

  if (readableChapters.length === 0) {
    return (
      <p className="rounded-lg bg-muted/40 px-4 py-6 text-sm text-muted-foreground">
        {t("readerStudio.reader.noReadableChapters")}
      </p>
    );
  }

  return (
    <div className="space-y-6">
      <p className="rounded-md bg-muted/40 px-3.5 py-2.5 text-xs leading-5 text-muted-foreground">
        {t("readerStudio.branching.intro")}
      </p>

      <div className="space-y-3 rounded-lg bg-muted/35 p-4">
        <div className="grid gap-3 sm:grid-cols-[14rem_minmax(0,1fr)]">
          <label className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground">
            <span>{t("readerStudio.branching.forkChapterLabel")}</span>
            <select
              value={forkOrder}
              disabled={preview || exploreMutation.isPending}
              onChange={(e) => {
                appliedForkNonceRef.current = initialPrefill?.nonce ?? null;
                const nextFork = Number(e.target.value) || 1;
                setForkOrder(nextFork);
                setSession((prev) => (prev && prev.forkAfterChapterOrder !== nextFork ? null : prev));
                setMergePreview(null);
                setTargetChapterId(resolveDefaultMergeTargetChapterId(readableChapters, nextFork));
              }}
              className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground"
            >
              {readableChapters.map((ch) => (
                <option key={ch.id} value={ch.order}>
                  {t("readerStudio.reader.chapterTitleLine", { order: ch.order, title: ch.title })}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground">
            <span>{t("readerStudio.branching.questionLabel")}</span>
            <input
              type="text"
              value={question}
              disabled={preview || exploreMutation.isPending}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder={t("readerStudio.branching.questionPlaceholder")}
              className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
            <input
              type="checkbox"
              checked={includeTrialScene}
              disabled={preview || exploreMutation.isPending}
              onChange={(e) => setIncludeTrialScene(e.target.checked)}
              className="size-4 rounded border-input"
            />
            <span>{t("readerStudio.branching.includeTrialScene")}</span>
          </label>

          <Button
            type="button"
            size="sm"
            className="h-9 gap-1.5"
            disabled={preview || question.trim().length < 2 || exploreMutation.isPending}
            onClick={() => exploreMutation.mutate()}
          >
            {exploreMutation.isPending ? <Loader2 className="size-4 animate-spin" /> : <GitBranch className="size-4" />}
            <span>{exploreMutation.isPending ? t("readerStudio.branching.exploring") : t("readerStudio.branching.exploreAction")}</span>
          </Button>
        </div>
      </div>

      {session ? (
        <div className="space-y-4">
          <p className="text-sm font-medium text-foreground">{session.comparisonSummary}</p>
          <div className="divide-y divide-border/60">
            {session.routes.map((route) => {
              const activePreview = mergePreview?.branchId === route.branchId ? mergePreview : null;
              const previewMatchesTarget = Boolean(
                activePreview
                && (!activePreview.targetChapterId || activePreview.targetChapterId === effectiveTargetChapterId),
              );
              return (
                <article key={route.branchId} className="space-y-3 py-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-sm font-semibold text-foreground">{route.label}</h4>
                    {!preview ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-8 gap-1.5 text-xs"
                        disabled={previewMergeMutation.isPending}
                        onClick={() => previewMergeMutation.mutate({ branchId: route.branchId })}
                      >
                        <Merge className="size-3.5" />
                        <span>{t("readerStudio.branching.previewMergeAction")}</span>
                      </Button>
                    ) : null}
                  </div>
                  <p className="text-xs leading-5 text-foreground/90">{route.summary}</p>
                  <div className="grid gap-3 text-xs sm:grid-cols-2">
                    <div className="space-y-1">
                      <span className="font-medium text-emerald-700 dark:text-emerald-300">{t("readerStudio.branching.advantagesLabel")}</span>
                      <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">
                        {route.advantages.map((a, idx) => <li key={idx}>{a}</li>)}
                      </ul>
                    </div>
                    <div className="space-y-1">
                      <span className="font-medium text-amber-700 dark:text-amber-300">{t("readerStudio.branching.risksLabel")}</span>
                      <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">
                        {route.risksAndCosts.map((r, idx) => <li key={idx}>{r}</li>)}
                      </ul>
                    </div>
                  </div>
                  {route.requiredEarlierSetups.length > 0 ? (
                    <p className="text-xs text-amber-700 dark:text-amber-300">
                      <span className="font-medium">{t("readerStudio.branching.setupsLabel")}{t("readerStudio.punctuation.colon")}</span>
                      {route.requiredEarlierSetups.join(t("readerStudio.punctuation.semicolon"))}
                    </p>
                  ) : null}
                  {route.trialSceneDraft ? (
                    <div className="rounded-md bg-muted/35 p-3 text-xs leading-5 text-foreground/90">
                      <div className="mb-1 font-medium text-muted-foreground">{t("readerStudio.branching.trialSceneLabel")}</div>
                      <p className="whitespace-pre-wrap">{route.trialSceneDraft}</p>
                    </div>
                  ) : null}

                  {activePreview ? (
                    <div className="space-y-2.5 rounded-lg bg-primary/5 p-3.5 text-xs">
                      {!activePreview.baselineValid ? (
                        <p className="flex items-center gap-1.5 text-destructive">
                          <ShieldAlert className="size-4 shrink-0" />
                          <span>{activePreview.baselineError}</span>
                        </p>
                      ) : (
                        <>
                          {activePreview.prerequisiteWarnings.length > 0 ? (
                            <ul className="list-disc space-y-0.5 pl-4 text-amber-800 dark:text-amber-200">
                              {activePreview.prerequisiteWarnings.map((w, idx) => <li key={idx}>{w}</li>)}
                            </ul>
                          ) : null}
                          {mergeableChapters.length === 0 ? (
                            <p className="text-muted-foreground">{t("readerStudio.branching.noMergeTargetChapter")}</p>
                          ) : (
                            <div className="flex flex-wrap items-center gap-2">
                              <select
                                value={effectiveTargetChapterId}
                                disabled={previewMergeMutation.isPending || mergeMutation.isPending}
                                onChange={(e) => {
                                  const nextTargetId = e.target.value;
                                  setTargetChapterId(nextTargetId);
                                  if (nextTargetId && session) {
                                    previewMergeMutation.mutate({ branchId: route.branchId, targetChapterId: nextTargetId });
                                  }
                                }}
                                className="h-8 rounded-md border border-input bg-background px-2.5 text-xs text-foreground"
                              >
                                {mergeableChapters.map((ch) => (
                                  <option key={ch.id} value={ch.id}>
                                    {t("readerStudio.reader.chapterTitleLine", { order: ch.order, title: ch.title })}
                                  </option>
                                ))}
                              </select>
                              <Button
                                type="button"
                                size="sm"
                                className="h-8 text-xs"
                                disabled={!effectiveTargetChapterId || !previewMatchesTarget || previewMergeMutation.isPending || mergeMutation.isPending}
                                onClick={() => mergeMutation.mutate(route.branchId)}
                              >
                                {mergeMutation.isPending ? <Loader2 className="size-3.5 animate-spin" /> : null}
                                <span>{t("readerStudio.branching.confirmMergeAction")}</span>
                              </Button>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  ) : null}
                </article>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}
