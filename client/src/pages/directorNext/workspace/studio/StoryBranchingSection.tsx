import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { GitBranch, Loader2 } from "lucide-react";
import type { StoryBranchSession } from "@ai-novel/shared/types/novel";
import { exploreNovelStoryBranches } from "@/api/novel";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { presentErrorMessage, useTranslation } from "@/i18n";
import { useLLMStore } from "@/store/llmStore";
import { AuthorPreferenceCandidateBanner, useManualEditPreferenceProposal } from "@/components/chapterEditing";
import { buildRouteChoiceSignal } from "@/lib/authorPreferences/authorSignals";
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

export function StoryBranchingSection({
  novelId,
  chapters,
  preview = false,
  initialPrefill = null,
}: StoryBranchingSectionProps) {
  const { t } = useTranslation("directorNext");
  const llm = useLLMStore();

  const readableChapters = useMemo(
    () => chapters.filter(readableChapter).sort((a, b) => a.order - b.order),
    [chapters],
  );
  const [forkOrder, setForkOrder] = useState<number>(() => readableChapters[readableChapters.length - 1]?.order ?? 1);
  const preferenceProposal = useManualEditPreferenceProposal({
    novelId,
    chapterOrder: forkOrder,
    // Route choices affect what happens after the fork, so scene suggestions come from the next chapter.
    sceneChapterOrder: forkOrder + 1,
    enabled: !preview && novelId !== "preview",
  });
  const [question, setQuestion] = useState("");
  const [includeTrialScene, setIncludeTrialScene] = useState(true);
  const [session, setSession] = useState<StoryBranchSession | null>(null);
  const [preferredBranchId, setPreferredBranchId] = useState<string | null>(null);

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
      setPreferredBranchId(null);
    },
    onError: (error) => {
      toast.error(error instanceof Error ? presentErrorMessage(error) : t("readerStudio.branching.runError"));
    },
  });

  const preferRoute = (current: StoryBranchSession, branchId: string) => {
    const signal = buildRouteChoiceSignal(current, branchId);
    if (!signal) return;
    void preferenceProposal.recordSignal(signal);
    setPreferredBranchId(branchId);
  };

  if (readableChapters.length === 0) {
    return (
      <p className="rounded-lg bg-muted/40 px-4 py-6 text-sm text-muted-foreground">
        {t("readerStudio.reader.noReadableChapters")}
      </p>
    );
  }

  return (
    <div className="space-y-6">
      {!preview ? (
        <AuthorPreferenceCandidateBanner
          candidates={preferenceProposal.candidates}
          recentlyConfirmed={preferenceProposal.recentlyConfirmed}
          targets={preferenceProposal.scopeTargets}
          isConfirming={preferenceProposal.isConfirming}
          isRevoking={preferenceProposal.isRevoking}
          onConfirm={preferenceProposal.confirmCandidate}
          onDismiss={preferenceProposal.dismissCandidate}
          onRevoke={preferenceProposal.revokeConfirmedRule}
          onDismissConfirmed={preferenceProposal.dismissConfirmedNotice}
        />
      ) : null}
      <div className="space-y-1 rounded-md bg-muted/40 px-3.5 py-2.5 text-xs leading-5 text-muted-foreground">
        <p>{t("readerStudio.branching.intro")}</p>
        <p className="font-medium text-foreground/85">{t("readerStudio.branching.readOnlyNotice")}</p>
      </div>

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
          <div className="space-y-1">
            <p className="text-sm font-medium text-foreground">{session.comparisonSummary}</p>
            <p className="text-xs text-muted-foreground">{t("readerStudio.branching.readOnlyNotice")}</p>
          </div>
          <div className="divide-y divide-border/60">
            {session.routes.map((route) => (
              <article key={route.branchId} className="space-y-3 py-4">
                <h4 className="text-sm font-semibold text-foreground">{route.label}</h4>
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
                {!preview && session.routes.length > 1 ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-xs"
                      aria-pressed={preferredBranchId === route.branchId}
                      disabled={preferredBranchId === route.branchId}
                      onClick={() => preferRoute(session, route.branchId)}
                    >
                      {preferredBranchId === route.branchId
                        ? t("readerStudio.branching.preferredRoute")
                        : t("readerStudio.branching.preferRouteAction")}
                    </Button>
                    <span className="text-[11px] text-muted-foreground">{t("readerStudio.branching.preferRouteHint")}</span>
                  </div>
                ) : null}
              </article>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
