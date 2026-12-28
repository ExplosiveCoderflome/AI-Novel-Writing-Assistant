import { useEffect, useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, FileDiff, Loader2, RotateCcw, Sparkles } from "lucide-react";
import type {
  SafeChapterRewritePreviewResult,
  SecondDraftUndoReceipt,
} from "@ai-novel/shared/types/novel";
import {
  applyNovelSecondDraftProposals,
  generateSafeWholeChapterRewrite,
  previewSafeWholeChapterRewrite,
  undoNovelSecondDraftReceipt,
} from "@/api/novel";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { toast } from "@/components/ui/toast";
import { localizeMessage, presentErrorMessage, useTranslation } from "@/i18n";
import { useLLMStore } from "@/store/llmStore";
import { readableChapter, type WorkspaceChapter } from "../model";

export interface SafeChapterRewriteLifecycleState {
  isBusy: boolean;
  hasPendingPreview: boolean;
  hasUndoReceipt: boolean;
}

interface SafeChapterRewriteBoxProps {
  novelId: string;
  chapters: readonly WorkspaceChapter[];
  preview?: boolean;
  /** Bind directly to the currently open chapter (used inside the unified chapter editor). */
  fixedChapter?: { id: string; order: number; title: string };
  /** Compact panel styling for embedding inside the chapter editor side panel. */
  compact?: boolean;
  /** Prevent overwriting unsaved manual edits currently open in the editor. */
  isEditorDirty?: boolean;
  /** @deprecated Prefer onRewriteApplied / onRewriteUndone to avoid mis-labeling undo as modified. */
  onChapterMutated?: () => Promise<void> | void;
  /** Called after a rewrite is confirmed and applied. */
  onRewriteApplied?: () => Promise<void> | void;
  /** Called after undo restores the previous saved prose. */
  onRewriteUndone?: () => Promise<void> | void;
  /** Reports generate/confirm busy state and unapplied preview / undo receipt for leave guards. */
  onLifecycleStateChange?: (state: SafeChapterRewriteLifecycleState) => void;
}

export function SafeChapterRewriteBox({
  novelId,
  chapters,
  preview = false,
  fixedChapter,
  compact = false,
  isEditorDirty = false,
  onChapterMutated,
  onRewriteApplied,
  onRewriteUndone,
  onLifecycleStateChange,
}: SafeChapterRewriteBoxProps) {
  const { t } = useTranslation("directorNext");
  const queryClient = useQueryClient();
  const llm = useLLMStore();

  const readableChapters = useMemo(
    () => chapters.filter(readableChapter).sort((a, b) => a.order - b.order),
    [chapters],
  );
  const [selectedChapterId, setSelectedChapterId] = useState<string>(() => fixedChapter?.id ?? readableChapters[0]?.id ?? "");
  const effectiveChapterId = fixedChapter
    ? fixedChapter.id
    : readableChapters.some((ch) => ch.id === selectedChapterId)
      ? selectedChapterId
      : (readableChapters[0]?.id ?? "");
  const [candidateContent, setCandidateContent] = useState("");
  const [reason, setReason] = useState("");
  const [previewData, setPreviewData] = useState<SafeChapterRewritePreviewResult | null>(null);
  const [undoReceipt, setUndoReceipt] = useState<SecondDraftUndoReceipt | null>(null);

  const previewMutation = useMutation({
    mutationFn: async () => {
      const response = await previewSafeWholeChapterRewrite(novelId, effectiveChapterId, {
        candidateContent,
        reason: reason.trim() || t("readerStudio.safeRewrite.defaultReason"),
      });
      if (!response.success || !response.data) {
        throw new Error(response.error || t("readerStudio.secondDraft.runError"));
      }
      return response.data;
    },
    onSuccess: (data) => {
      setPreviewData(data);
      setUndoReceipt(null);
    },
    onError: (error) => {
      toast.error(error instanceof Error ? presentErrorMessage(error) : t("readerStudio.secondDraft.runError"));
    },
  });

  const aiGenerateMutation = useMutation({
    mutationFn: async () => {
      const response = await generateSafeWholeChapterRewrite(novelId, effectiveChapterId, {
        reason: reason.trim() || t("readerStudio.safeRewrite.defaultReason"),
        provider: llm.provider,
        model: llm.model,
      });
      if (!response.success || !response.data) {
        throw new Error(response.error || t("readerStudio.secondDraft.runError"));
      }
      return response.data;
    },
    onSuccess: (data) => {
      setCandidateContent(data.candidate.candidateContent);
      setPreviewData(data);
      setUndoReceipt(null);
    },
    onError: (error) => {
      toast.error(error instanceof Error ? presentErrorMessage(error) : t("readerStudio.secondDraft.runError"));
    },
  });

  const confirmMutation = useMutation({
    mutationFn: async () => {
      if (!previewData) throw new Error(t("readerStudio.secondDraft.runError"));
      const response = await applyNovelSecondDraftProposals(novelId, {
        proposals: [previewData.proposal],
        label: `safe-rewrite:ch${previewData.candidate.chapterOrder}`,
      });
      if (!response.success || !response.data || response.data.appliedIds.length === 0) {
        const firstFailed = response.data?.failedItems?.[0];
        const failReason = firstFailed ? localizeMessage(firstFailed.uiMessage, firstFailed.reason) : undefined;
        throw new Error(failReason || response.error || t("readerStudio.secondDraft.runError"));
      }
      return response.data;
    },
    onSuccess: async (data) => {
      setPreviewData(null);
      setCandidateContent("");
      setReason("");
      if (data.undoReceipt) setUndoReceipt(data.undoReceipt);
      if (data.warnings?.length) {
        for (const warning of data.warnings) {
          toast.info(localizeMessage(warning.uiMessage, warning.message));
        }
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["directorBookWorkspace", novelId] }),
        queryClient.invalidateQueries({ queryKey: ["director-book-history", novelId] }),
        queryClient.invalidateQueries({ queryKey: ["director-workspace-chapter-prose", novelId] }),
        queryClient.invalidateQueries({ queryKey: ["novel-v1-second-draft-session", novelId] }),
      ]);
      await (onRewriteApplied ?? onChapterMutated)?.();
      toast.success(t("readerStudio.safeRewrite.appliedToast"));
    },
    onError: (error) => {
      toast.error(error instanceof Error ? presentErrorMessage(error) : t("readerStudio.secondDraft.runError"));
    },
  });

  const undoMutation = useMutation({
    mutationFn: async () => {
      if (!undoReceipt) throw new Error(t("readerStudio.secondDraft.runError"));
      const response = await undoNovelSecondDraftReceipt(novelId, { receipt: undoReceipt });
      if (!response.success || !response.data) {
        throw new Error(response.error || t("readerStudio.secondDraft.runError"));
      }
      return response.data;
    },
    onSuccess: async (data) => {
      if (data.restoredProposalIds.length > 0) {
        toast.success(t("readerStudio.safeRewrite.undoneToast"));
      }
      if (data.blockedItems.length > 0) {
        const firstBlocked = data.blockedItems[0];
        toast.error(t("readerStudio.secondDraft.undoBlocked", {
          count: data.blockedItems.length,
          reason: firstBlocked ? localizeMessage(firstBlocked.uiMessage, firstBlocked.reason) : "",
        }));
      }
      setUndoReceipt((prev) => {
        if (!prev) return null;
        const remaining = prev.entries.filter((entry) => !data.restoredProposalIds.includes(entry.proposalId));
        return remaining.length > 0 ? { ...prev, entries: remaining } : null;
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["directorBookWorkspace", novelId] }),
        queryClient.invalidateQueries({ queryKey: ["director-book-history", novelId] }),
        queryClient.invalidateQueries({ queryKey: ["director-workspace-chapter-prose", novelId] }),
        queryClient.invalidateQueries({ queryKey: ["novel-v1-second-draft-session", novelId] }),
      ]);
      await (onRewriteUndone ?? onChapterMutated)?.();
    },
    onError: (error) => {
      toast.error(error instanceof Error ? presentErrorMessage(error) : t("readerStudio.secondDraft.runError"));
    },
  });

  const busy = previewMutation.isPending || aiGenerateMutation.isPending || confirmMutation.isPending || undoMutation.isPending;

  useEffect(() => {
    onLifecycleStateChange?.({
      isBusy: busy,
      hasPendingPreview: Boolean(previewData) || Boolean(candidateContent.trim()),
      hasUndoReceipt: Boolean(undoReceipt),
    });
  }, [busy, previewData, candidateContent, undoReceipt, onLifecycleStateChange]);

  if (!fixedChapter && readableChapters.length === 0) {
    return null;
  }

  return (
    <section className={compact ? "space-y-3.5" : "space-y-4 border-t border-border/60 pt-6"}>
      <div className="space-y-1">
        <h3 className="text-sm font-semibold text-foreground">{t("readerStudio.safeRewrite.heading")}</h3>
        <p className="text-xs leading-5 text-muted-foreground">{t("readerStudio.safeRewrite.subtitle")}</p>
      </div>

      {compact ? (
        <div className="space-y-1 rounded-lg bg-muted/40 px-3 py-2.5 text-[11px] leading-5 text-muted-foreground">
          <div className="font-medium text-foreground">{t("readerStudio.unifiedEditor.polishVsRewriteHeading")}</div>
          <p>{t("readerStudio.unifiedEditor.polishVsRewritePolish")}</p>
          <p>{t("readerStudio.unifiedEditor.polishVsRewriteRewrite")}</p>
        </div>
      ) : null}

      {isEditorDirty ? (
        <div role="alert" className="rounded-lg bg-warning/10 px-3 py-2 text-xs text-warning">
          {t("readerStudio.unifiedEditor.safeRewriteDirtyGuard")}
        </div>
      ) : null}

      {undoReceipt ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-emerald-50/70 px-4 py-3 text-xs text-emerald-950 dark:bg-emerald-950/30 dark:text-emerald-100">
          <span>{t("readerStudio.safeRewrite.appliedToast")}</span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-8 gap-1.5 text-xs"
            disabled={undoMutation.isPending || isEditorDirty}
            onClick={() => undoMutation.mutate()}
          >
            <RotateCcw className="size-3.5" />
            <span>{t("readerStudio.safeRewrite.undoAction")}</span>
          </Button>
        </div>
      ) : null}

      <div className={`space-y-3 rounded-lg bg-muted/35 ${compact ? "p-3" : "p-4"}`}>
        <div className={fixedChapter ? "space-y-2.5" : "grid gap-3 sm:grid-cols-[14rem_minmax(0,1fr)]"}>
          {fixedChapter ? (
            <div className="text-xs font-medium text-foreground">
              {t("readerStudio.unifiedEditor.fixedChapterBadge", {
                order: fixedChapter.order,
                title: fixedChapter.title,
              })}
            </div>
          ) : (
            <div className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground">
              <span>{t("readerStudio.safeRewrite.chapterLabel")}</span>
              <Select
                size="md"
                aria-label={t("readerStudio.safeRewrite.chapterLabel")}
                value={effectiveChapterId}
                disabled={preview || busy}
                onValueChange={(next) => {
                  setSelectedChapterId(next);
                  setPreviewData(null);
                }}
                options={readableChapters.map((ch) => ({
                  value: ch.id,
                  label: t("readerStudio.reader.chapterTitleLine", { order: ch.order, title: ch.title }),
                }))}
              />
            </div>
          )}

          <label className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground">
            <span>{t("readerStudio.safeRewrite.reasonLabel")}</span>
            <input
              type="text"
              value={reason}
              disabled={preview || busy}
              onChange={(e) => {
                setReason(e.target.value);
                setPreviewData(null);
              }}
              placeholder={t("readerStudio.safeRewrite.reasonPlaceholder")}
              className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground"
            />
          </label>
        </div>

        <label className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground">
          <span>{t("readerStudio.safeRewrite.candidateLabel")}</span>
          <textarea
            rows={4}
            value={candidateContent}
            disabled={preview || busy}
            onChange={(e) => {
              setCandidateContent(e.target.value);
              setPreviewData(null);
            }}
            placeholder={t("readerStudio.safeRewrite.candidatePlaceholder")}
            className="rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
          />
        </label>

        <div className="flex flex-wrap justify-end gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-9 gap-1.5"
            disabled={preview || !effectiveChapterId || aiGenerateMutation.isPending}
            onClick={() => aiGenerateMutation.mutate()}
          >
            {aiGenerateMutation.isPending ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
            <span>
              {aiGenerateMutation.isPending
                ? t("readerStudio.safeRewrite.aiGenerating")
                : t("readerStudio.safeRewrite.aiGenerateAction")}
            </span>
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-9 gap-1.5"
            disabled={preview || !effectiveChapterId || !candidateContent.trim() || previewMutation.isPending}
            onClick={() => previewMutation.mutate()}
          >
            {previewMutation.isPending ? <Loader2 className="size-4 animate-spin" /> : <FileDiff className="size-4" />}
            <span>{t("readerStudio.safeRewrite.previewAction")}</span>
          </Button>
        </div>
      </div>

      {previewData ? (
        <div className="space-y-3 rounded-lg bg-primary/5 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-foreground">
              {t("readerStudio.safeRewrite.previewReady", { order: previewData.candidate.chapterOrder })}
            </span>
            <Button
              type="button"
              size="sm"
              className="h-8 gap-1.5 text-xs"
              disabled={confirmMutation.isPending || isEditorDirty}
              onClick={() => confirmMutation.mutate()}
            >
              {confirmMutation.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
              <span>{t("readerStudio.safeRewrite.confirmAction")}</span>
            </Button>
          </div>
          <div className="grid gap-3 text-xs sm:grid-cols-2">
            <div className="max-h-40 overflow-y-auto rounded-md bg-background/80 p-3">
              <div className="mb-1 font-medium text-muted-foreground">{t("readerStudio.secondDraft.beforeLabel")}</div>
              <p className="whitespace-pre-wrap leading-5 text-foreground/80">{previewData.candidate.previousContent}</p>
            </div>
            <div className="max-h-40 overflow-y-auto rounded-md bg-background p-3">
              <div className="mb-1 font-medium text-primary">{t("readerStudio.secondDraft.afterLabel")}</div>
              <p className="whitespace-pre-wrap leading-5 text-foreground">{previewData.candidate.candidateContent}</p>
            </div>
          </div>
          <div className="space-y-1 text-xs text-muted-foreground">
            <p className="font-medium text-foreground">{t("readerStudio.safeRewrite.impactHeading")}</p>
            {previewData.impactReport ? (
              <>
                <p>{t("readerStudio.safeRewrite.impactLayer1", { count: previewData.impactReport.layer1Invalidation.length })}</p>
                <p>{t("readerStudio.safeRewrite.impactLayer2", { count: previewData.impactReport.layer2FactualConflicts.length })}</p>
                <p>{t("readerStudio.safeRewrite.impactLayer3", { count: previewData.impactReport.layer3MotivationReview.length })}</p>
              </>
            ) : (
              <p>{t("readerStudio.safeRewrite.impactUnavailable")}</p>
            )}
          </div>
        </div>
      ) : null}
    </section>
  );
}
