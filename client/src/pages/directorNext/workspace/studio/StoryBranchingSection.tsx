import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { GitBranch, Loader2 } from "lucide-react";
import type { StoryBranchSession } from "@ai-novel/shared/types/novel";
import { discardNovelBranchDraft, exploreNovelStoryBranches, getNovelBranchDraft } from "@/api/novel";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { toast } from "@/components/ui/toast";
import { presentErrorMessage, useTranslation } from "@/i18n";
import { AuthorPreferenceCandidateBanner, useManualEditPreferenceProposal } from "@/components/chapterEditing";
import { buildRouteChoiceSignal } from "@/lib/authorPreferences/authorSignals";
import { readableChapter, type WorkspaceChapter } from "../model";
import { BranchSceneEditor } from "./BranchSceneEditor";
import { StudioEmptyState } from "./StudioEmptyState";
import { SceneAudition } from "./audition/SceneAudition";
import { StudioFeatureIntro } from "./StudioFeatureIntro";

interface StoryBranchingSectionProps {
  novelId: string;
  chapters: readonly WorkspaceChapter[];
  preview?: boolean;
  clueThrough?: number | "latest";
  initialPrefill?: {
    forkAfterChapterOrder: number;
    authorQuestion: string;
    nonce: number;
  } | null;
  onApplied?: () => Promise<void> | void;
  onOpenProductionFlow?: () => void;
  onOpenPreferences?: () => void;
}

export function StoryBranchingSection({
  novelId,
  chapters,
  preview = false,
  clueThrough = "latest",
  initialPrefill = null,
  onApplied,
  onOpenProductionFlow,
  onOpenPreferences,
}: StoryBranchingSectionProps) {
  const { t } = useTranslation("directorNext");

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
        saveDraft: true,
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

  const manageDraft = useMutation({
    mutationFn: async (discardId: string | null) => {
      if (discardId) {
        const result = await discardNovelBranchDraft(novelId, discardId);
        if (!result.success || !result.data?.discarded) throw new Error(result.error || t("readerStudio.branching.saveError"));
        return null;
      }
      const result = await getNovelBranchDraft(novelId);
      if (!result.success) throw new Error(result.error || t("readerStudio.branching.runError"));
      if (!result.data) throw new Error(t("readerStudio.branching.noDraft"));
      return result.data;
    },
    onSuccess: (current) => {
      setSession(current);
      setPreferredBranchId(null);
      if (current) {
        setForkOrder(current.forkAfterChapterOrder);
        setQuestion(current.authorQuestion);
        setIncludeTrialScene(current.routes.some((route) => Boolean(route.trialSceneDraft?.trim())));
      }
    },
    onError: (error) => toast.error(presentErrorMessage(error)),
  });
  const busy = exploreMutation.isPending || manageDraft.isPending;
  const preferRoute = (current: StoryBranchSession, branchId: string) => {
    const signal = buildRouteChoiceSignal(current, branchId);
    if (!signal) return;
    void preferenceProposal.recordSignal(signal);
    setPreferredBranchId(branchId);
  };

  if (readableChapters.length === 0) {
    return (
      <StudioEmptyState
        icon={GitBranch}
        title={t("readerStudio.emptyState.branchingTitle")}
        description={t("readerStudio.emptyState.branchingDescription")}
        preview={preview}
        onOpenProductionFlow={onOpenProductionFlow}
        onOpenPreferences={onOpenPreferences}
      />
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
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-[14rem_minmax(0,1fr)]">
          <div className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground">
            <span>{t("readerStudio.branching.forkChapterLabel")}</span>
            <Select
              size="md"
              aria-label={t("readerStudio.branching.forkChapterLabel")}
              value={String(forkOrder)}
              disabled={preview || busy}
              onValueChange={(next) => {
                appliedForkNonceRef.current = initialPrefill?.nonce ?? null;
                const nextFork = Number(next) || 1;
                setForkOrder(nextFork);
                setSession((prev) => (prev && prev.forkAfterChapterOrder !== nextFork ? null : prev));
              }}
              options={readableChapters.map((ch) => ({
                value: String(ch.order),
                label: t("readerStudio.reader.chapterTitleLine", { order: ch.order, title: ch.title }),
              }))}
            />
          </div>

          <label className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground">
            <span>{t("readerStudio.branching.questionLabel")}</span>
            <input
              type="text"
              value={question}
              disabled={preview || busy}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder={t("readerStudio.branching.questionPlaceholder")}
              className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/40 pt-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
            <label className="flex cursor-pointer items-center gap-2 text-xs text-foreground/85">
              <input
                type="checkbox"
                checked={includeTrialScene}
                disabled={preview || busy}
                onChange={(e) => setIncludeTrialScene(e.target.checked)}
                className="size-4 rounded border-input"
              />
              <span>{t("readerStudio.branching.includeTrialScene")}</span>
            </label>
            <span className="text-xs text-muted-foreground">{t("readerStudio.branching.readOnlyNotice")}</span>
          </div>

          <Button
            type="button"
            size="sm"
            className="h-8 gap-1.5 px-3 text-xs"
            disabled={preview || question.trim().length < 2 || busy}
            onClick={() => exploreMutation.mutate()}
          >
            {exploreMutation.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <GitBranch className="size-3.5" />}
            <span>{exploreMutation.isPending ? t("readerStudio.branching.exploring") : t("readerStudio.branching.exploreAction")}</span>
          </Button>
          {!preview && !session ? (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => manageDraft.mutate(null)}>
              {t("readerStudio.branching.reopen")}
            </Button>
          ) : null}
          {!preview && session?.savedDraft && session.status === "draft" ? (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => manageDraft.mutate(session.sessionId)}>
              {t("readerStudio.branching.discard")}
            </Button>
          ) : null}
        </div>
      </div>

      {!preview && novelId !== "preview" && (
        <SceneAudition
          key={novelId}
          novelId={novelId}
          onApplied={onApplied}
          chapter={readableChapters.find((ch) => ch.order === forkOrder)}
          clueChapters={readableChapters.filter((ch) => clueThrough === "latest" || ch.order <= clueThrough)}
          question={question.trim()}
          session={session?.novelId === novelId && session.forkAfterChapterOrder === forkOrder
            && session.authorQuestion.trim() === question.trim() ? session : null}
          preferredBranchId={preferredBranchId}
        />
      )}

      {!session ? (
        <StudioFeatureIntro
          icon={GitBranch}
          title={t("readerStudio.featureIntro.branching.title")}
          summary={t("readerStudio.featureIntro.branching.summary")}
          running={exploreMutation.isPending}
          runningHint={t("readerStudio.featureIntro.branching.runningHint", {
            order: forkOrder,
          })}
          sections={{
            purposeTitle: t("readerStudio.featureIntro.purposeHeading"),
            purposeItems: [
              t("readerStudio.featureIntro.branching.purpose1"),
              t("readerStudio.featureIntro.branching.purpose2"),
              t("readerStudio.featureIntro.branching.purpose3"),
            ],
            benefitsTitle: t("readerStudio.featureIntro.benefitsHeading"),
            benefitsItems: [
              t("readerStudio.featureIntro.branching.benefit1"),
              t("readerStudio.featureIntro.branching.benefit2"),
              t("readerStudio.featureIntro.branching.benefit3"),
            ],
            workflowTitle: t("readerStudio.featureIntro.workflowHeading"),
            workflowSteps: [
              t("readerStudio.featureIntro.branching.step1"),
              t("readerStudio.featureIntro.branching.step2"),
              t("readerStudio.featureIntro.branching.step3"),
            ],
          }}
          footnote={t("readerStudio.featureIntro.branching.footnote")}
        />
      ) : (
        <div className="space-y-4">
          <div className="space-y-1">
            <p className="text-sm font-semibold text-foreground">{session.comparisonSummary}</p>
            <p className="text-xs text-muted-foreground">{session.authorQuestion}</p>
          </div>
          <div className="divide-y divide-border">
            {session.routes.map((route) => (
              <article key={route.branchId} className="space-y-3 py-4">
                <div className="space-y-3">
                  <h4 className="text-sm font-semibold text-foreground">{route.label}</h4>
                  <p className="text-xs leading-5 text-foreground/90">{route.summary}</p>
                  <div className="space-y-2.5 text-xs">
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
                    <p className="rounded-md bg-amber-500/8 px-2.5 py-1.5 text-xs text-amber-800 dark:text-amber-200">
                      <span className="font-medium">{t("readerStudio.branching.setupsLabel")}{t("readerStudio.punctuation.colon")}</span>
                      {route.requiredEarlierSetups.join(t("readerStudio.punctuation.semicolon"))}
                    </p>
                  ) : null}
                  {route.trialSceneDraft ? (
                    <div className="rounded-lg bg-muted/25 p-3 text-xs leading-5 text-foreground/90">
                      <div className="mb-1 font-medium text-muted-foreground">{t("readerStudio.branching.trialSceneLabel")}</div>
                      <p className="whitespace-pre-wrap">{route.trialSceneDraft}</p>
                    </div>
                  ) : null}
                </div>
                {!preview && session.routes.length > 1 ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant={preferredBranchId === route.branchId ? "secondary" : "outline"}
                      className="h-7 px-2.5 text-xs"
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
          {!preview && session.savedDraft && session.novelId === novelId ? (
            <BranchSceneEditor key={session.sessionId} session={session} chapters={readableChapters}
              onApplied={onApplied} onFinished={() => setSession((current) =>
                current?.sessionId === session.sessionId ? { ...current, status: "merged", mainlineUntouched: false } : current
              )} />
          ) : null}
        </div>
      )}
    </div>
  );
}
