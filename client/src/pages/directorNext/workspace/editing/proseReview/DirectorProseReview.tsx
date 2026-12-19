import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RotateCcw } from "lucide-react";
import { proseParagraphs, type BatchProseReview } from "@ai-novel/shared/types/director/proseReview/discussion";
import { createDirectorCommandKey, submitDirectorCommand } from "@/api/directorNext";
import { queryKeys } from "@/api/queryKeys";
import { Button } from "@/components/ui/button";
import { AppDialogContent, Dialog } from "@/components/ui/dialog";
import type { WorkspaceChapter } from "../../model";
import { applyReviewSuggestions } from "../discussion/draft";
import { ReviewDiscussion } from "../discussion/ReviewDiscussion";
import { useReviewDraftSession } from "../useReviewDraftSession";
import {
  applyReviewUndoEntry,
  countChapterUndoEntries,
  createReviewUndoEntry,
  popChapterUndoEntry,
  pushReviewUndoEntry,
} from "../reviewUndoHistory";
import { ReviewDraftStatusBanner } from "../ReviewDraftStatusBanner";
import DirectorCharacterCandidates, { useDirectorCharacterCandidates } from "@/components/directorNext/characters/DirectorCharacterCandidates";
import {
  BatchStageSummaryCard,
  normalizeBatchStageSummaryRange,
  resolveProseReviewSafeClose,
} from "../../batchSummary";

interface Props {
  novelId: string;
  runId: string;
  expectedVersion: number;
  chapters: WorkspaceChapter[];
  hashes: Record<string, string>;
  nextRange: { from: number; to: number } | null;
  onClose: () => void;
  onConfirmed: () => void;
  onHandoffToBookEdit?: (prompt: string) => void;
}
export function DirectorProseReview(props: Props) {
  return <BatchReviewEditor key={JSON.stringify([props.novelId, props.runId])} {...props} />;
}

function BatchReviewEditor({
  novelId,
  runId,
  expectedVersion,
  chapters,
  hashes,
  nextRange,
  onClose,
  onConfirmed,
  onHandoffToBookEdit,
}: Props) {
  useUiTranslation("directorNext");
  const queries = useQueryClient();
  const [opened] = useState(() =>
    chapters.map((chapter) => ({ chapter, hash: hashes[chapter.id], form: proseParagraphs(chapter.content!) })),
  );
  const chapterBaselines = useMemo(
    () =>
      opened.map(({ chapter, hash, form }) => ({
        id: chapter.id,
        order: chapter.order,
        title: chapter.title,
        sourceHash: hash,
        fields: form.fields,
      })),
    [opened],
  );
  const proseSectionRef = useRef<HTMLDivElement>(null);
  const {
    selected, setSelected, drafts, setDrafts, messages, setMessages, setRestoredChapterIds,
    undoStack, setUndoStack, saveState, setSaveState, persistDraftNow, endSession,
    pending, hasConflicts, chapterInConflict, banner,
  } = useReviewDraftSession({
    novelId, chapters: chapterBaselines, pane: proseSectionRef,
    scope: `prose_review:${runId}`, firstChapterId: opened[0].chapter.id,
  });
  const [next] = useState(nextRange);
  const [discard, setDiscard] = useState(false);
  const [pendingHandoffPrompt, setPendingHandoffPrompt] = useState<string | null>(null);
  const request = useRef({ body: "", key: "" });
  const current = opened.find((row) => row.chapter.id === selected)!;
  const draft = drafts[selected] ?? current.form.fields;
  const chapterUndoCount = countChapterUndoEntries(undoStack, selected);
  function handleUndoLastStep() {
    const popped = popChapterUndoEntry(undoStack, selected);
    if (!popped.entry) return;
    setUndoStack(popped.nextStack);
    setRestoredChapterIds([]);
    setDrafts((prev) => {
      const restored = applyReviewUndoEntry(prev[selected], current.form.fields, popped.entry!);
      const nextDrafts = { ...prev };
      if (restored) {
        nextDrafts[selected] = restored;
      } else {
        delete nextDrafts[selected];
      }
      return nextDrafts;
    });
  }
  const mutation = useMutation({
    mutationFn: async (continueWriting: boolean) => {
      if (hasConflicts) throw new Error(uiI18n.t("reviewDraft.resolveBeforeConfirm", { ns: "directorNext" }));
      const review: BatchProseReview = {
        chapters: opened.map(({ chapter, hash, form }) => {
          const content = form.render(drafts[chapter.id] ?? form.fields);
          return { chapterId: chapter.id, baseHash: hash, ...(content !== chapter.content ? { content } : {}) };
        }),
        ...(continueWriting && next ? { nextRange: next } : {}),
      };
      const body = JSON.stringify(review);
      if (body !== request.current.body) request.current = { body, key: createDirectorCommandKey() };
      return submitDirectorCommand({
        type: "resolve_gate",
        runId,
        expectedVersion,
        proseReview: review,
        decision: review.chapters.some((row) => row.content !== undefined) ? "confirm_after_edit" : "confirm",
        idempotencyKey: request.current.key,
      });
    },
    onSuccess: async () => {
      endSession();
      await Promise.all(
        [
          ["directorBookWorkspace", novelId],
          queryKeys.directorNext.summary(novelId),
          queryKeys.directorNext.detail(novelId),
        ].map((queryKey) => queries.invalidateQueries({ queryKey })),
      );
      onClose();
      onConfirmed();
    },
  });
  const busy = mutation.isPending;
  const candidates = useDirectorCharacterCandidates(runId, true).data?.data;
  const blockingReviews = candidates?.reviews.filter(review => review.blocking &&
    opened.some(({chapter}) => chapter.id === review.chapterId) && review.items.some(item => item.status === "pending")) ?? [];
  const needsCharacters = !busy && blockingReviews.length > 0;
  const charactersPanel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (needsCharacters) charactersPanel.current?.focus();
  }, [needsCharacters]);
  function requestSafeClose(handoffPrompt?: string) {
    const decision = resolveProseReviewSafeClose({
      busy,
      hasUnsavedDraft: pending,
      hasStaleConflicts: hasConflicts,
      saveStatus: saveState.status,
      flushDraftNow: persistDraftNow,
    });
    if (decision.action === "blocked_busy") return;
    if (decision.persistedResult) {
      if (decision.persistedResult.ok) {
        setSaveState({ status: "saved", savedAt: decision.persistedResult.savedAt });
      } else {
        setSaveState({
          status: "error",
          ...decision.persistedResult,
        });
      }
    }
    if (decision.action === "prompt_discard") {
      setPendingHandoffPrompt(handoffPrompt ?? null);
      setDiscard(true);
      return;
    }
    setPendingHandoffPrompt(null);
    onClose();
    if (handoffPrompt) {
      onHandoffToBookEdit?.(handoffPrompt);
    }
  }
  function close() {
    requestSafeClose();
  }
  const nextLabel = next && (next.from === next.to ? uiI18n.t("proseChapter68d33e", {ns:"directorNext", from:next.from}) : uiI18n.t("proseChapters", {ns:"directorNext", from:next.from,to:next.to}));
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <AppDialogContent
        title={uiI18n.t("proseDiscussAndConfirmThisManuscriptBatch", {ns: "directorNext"})}
        description={uiI18n.t("proseChooseAChapterToReadAndDiscussAccepted", {ns: "directorNext"})}
        className="lg:h-[min(48rem,90dvh)] lg:max-w-6xl"
        bodyClassName="grid gap-5 lg:grid-cols-2 lg:overflow-hidden"
        footer={
          discard ? (
            <>
              <span className="mr-auto text-sm">{uiI18n.t("proseDiscardTheseEdits", {ns: "directorNext"})}</span>
              <Button variant="ghost" onClick={() => { setDiscard(false); setPendingHandoffPrompt(null); }}>{uiI18n.t("finalReviewContinue", {ns: "directorNext"})}</Button>
              <Button variant="outline" onClick={() => {
                const promptToHandoff = pendingHandoffPrompt;
                setPendingHandoffPrompt(null);
                endSession();
                onClose();
                if (promptToHandoff) onHandoffToBookEdit?.(promptToHandoff);
              }}>{uiI18n.t("finalReviewDiscardClose", {ns: "directorNext"})}</Button>
            </>
          ) : (
            <>
              <Button variant="ghost" disabled={busy} onClick={close}>{uiI18n.t("finalReviewBack", {ns: "directorNext"})}</Button>
              {next && (
                <Button variant="outline" disabled={busy || needsCharacters || hasConflicts} onClick={() => mutation.mutate(false)}>{uiI18n.t("proseConfirmThisBatchOnly", {ns: "directorNext"})}</Button>
              )}
              <Button disabled={busy || needsCharacters || hasConflicts} onClick={() => mutation.mutate(Boolean(next))}>
                {busy ? uiI18n.t("proseSavingAndSyncingTheManuscript", {ns: "directorNext"}) : nextLabel ? uiI18n.t("proseConfirmAndContinueWriting", {ns: "directorNext", nextLabel: uiTextValue((nextLabel), "template")}) : uiI18n.t("proseConfirmThisManuscriptBatch", {ns: "directorNext"})}
              </Button>
            </>
          )
        }
      >
        <div ref={proseSectionRef} className="min-w-0 space-y-4 lg:overflow-y-auto lg:pr-3">
          <ReviewDraftStatusBanner {...banner} disabled={busy || discard} />
          {opened.length > 0 ? (
            <BatchStageSummaryCard
              novelId={novelId}
              runId={runId}
              range={
                normalizeBatchStageSummaryRange({
                  from: Math.min(...opened.map(({ chapter }) => chapter.order)),
                  to: Math.max(...opened.map(({ chapter }) => chapter.order)),
                }).range
              }
              compact
              onSelectChapterOrder={(order) => {
                const match = opened.find(({ chapter }) => chapter.order === order);
                if (match) setSelected(match.chapter.id);
              }}
              onHandoffToBookEdit={
                onHandoffToBookEdit
                  ? (prompt) => {
                      requestSafeClose(prompt);
                    }
                  : undefined
              }
            />
          ) : null}
          {needsCharacters && candidates && (
            <div ref={charactersPanel} tabIndex={-1}>
              <DirectorCharacterCandidates page={{...candidates, reviews: blockingReviews}} runId={runId}
                novelId={novelId} proseReview onResolved={() => mutation.reset()}/>
            </div>
          )}
          {mutation.isError && !needsCharacters && (
            <p role="alert" className="text-sm text-destructive">
              {mutation.error.message}
            </p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            {opened.length > 1 ? (
              <label className="grid min-w-0 flex-1 gap-1 text-sm">
                {uiI18n.t("finalReviewSelectChapter", {ns: "directorNext"})}<select
                  className="rounded-md border border-input bg-background px-3 py-2"
                  value={selected}
                  disabled={busy}
                  onChange={(e) => setSelected(e.target.value)}
                >
                  {opened.map(({ chapter }) => (
                    <option key={chapter.id} value={chapter.id}><UiText namespace="directorNext" messageKey="finalReviewChapterHeading" values={{order: (chapter.order), title: (chapter.title)}} /></option>
                  ))}
                </select>
              </label>
            ) : (
              <h3 className="font-medium"><UiText namespace="directorNext" messageKey="finalReviewChapterHeading" values={{order: (current.chapter.order), title: (current.chapter.title)}} /></h3>
            )}
            {chapterUndoCount > 0 ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 shrink-0 px-2.5 text-xs"
                disabled={busy || discard}
                onClick={handleUndoLastStep}
              >
                <RotateCcw className="mr-1 size-3" aria-hidden="true" />
                {uiI18n.t("finalReviewUndoLastStep", {
                  ns: "directorNext",
                  length: chapterUndoCount,
                })}
              </Button>
            ) : null}
          </div>
          {Object.entries(draft).map(([key, value]) => (
            <div key={key} data-paragraph-key={key} className="space-y-1">
              <p className="whitespace-pre-wrap break-words leading-8">{value}</p>
              {value !== current.form.fields[key] && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy || discard}
                  onClick={() => {
                    setRestoredChapterIds([]);
                    const currentChapterDraft = drafts[selected] ?? current.form.fields;
                    const nextChapterDraft = { ...currentChapterDraft, [key]: current.form.fields[key] };
                    const undoEntry = createReviewUndoEntry({
                      chapterId: selected,
                      currentFields: currentChapterDraft,
                      nextFields: nextChapterDraft,
                      kind: "undo_paragraph",
                    });
                    setUndoStack((prev) => pushReviewUndoEntry(prev, undoEntry));
                    setDrafts((prev) => ({
                      ...prev,
                      [selected]: nextChapterDraft,
                    }));
                  }}
                ><UiText namespace="directorNext" messageKey="finalReviewUndoParagraph" values={{key: (key)}} /></Button>
              )}
            </div>
          ))}
        </div>
        <ReviewDiscussion
          key={selected}
          novelId={novelId}
          runId={runId}
          version={expectedVersion}
          scope={{ type: "chapter_batch_closed", bodyHash: current.hash }}
          subject={{ id: selected, title: uiI18n.t("finalReviewChapterHeading", {ns:"directorNext", order:current.chapter.order,title:current.chapter.title}) }}
          fieldLabels={current.form.labels}
          base={current.form.fields}
          draft={draft}
          disabled={busy || discard || chapterInConflict}
          message={messages[selected] ?? ""}
          onMessage={(value) => {
            setRestoredChapterIds([]);
            setMessages((prev) => ({ ...prev, [selected]: value }));
          }}
          onAccept={(changes) => {
            if (chapterInConflict) return;
            setRestoredChapterIds([]);
            const currentChapterDraft = drafts[selected] ?? current.form.fields;
            const nextChapterDraft = applyReviewSuggestions(currentChapterDraft, current.form.fields, changes);
            const undoEntry = createReviewUndoEntry({
              chapterId: selected,
              currentFields: currentChapterDraft,
              nextFields: nextChapterDraft,
              kind: "accept_suggestions",
            });
            setUndoStack((prev) => pushReviewUndoEntry(prev, undoEntry));
            setDrafts((prev) => ({
              ...prev,
              [selected]: nextChapterDraft,
            }));
          }}
        />
      </AppDialogContent>
    </Dialog>
  );
}
