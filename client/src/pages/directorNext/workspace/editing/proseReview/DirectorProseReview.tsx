import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { proseParagraphs, type BatchProseReview } from "@ai-novel/shared/types/director/proseReview/discussion";
import { createDirectorCommandKey, submitDirectorCommand } from "@/api/directorNext";
import { queryKeys } from "@/api/queryKeys";
import { Button } from "@/components/ui/button";
import { AppDialogContent, Dialog } from "@/components/ui/dialog";
import type { WorkspaceChapter } from "../../model";
import { applyReviewSuggestions } from "../discussion/draft";
import { ReviewDiscussion } from "../discussion/ReviewDiscussion";
import {
  buildReviewDraftStorageKey,
  clearReviewDraftFromStorage,
  hasPendingReviewDraftContent,
  loadReviewDraftFromStorage,
  reconcileSavedReviewDraft,
  saveReviewDraftToStorage,
  type StaleReviewDraftConflict,
} from "../reviewDraftStorage";
import { ReviewDraftStatusBanner, type ReviewDraftSaveState } from "../ReviewDraftStatusBanner";
import DirectorCharacterCandidates, { useDirectorCharacterCandidates } from "@/components/directorNext/characters/DirectorCharacterCandidates";

interface Props {
  novelId: string;
  runId: string;
  expectedVersion: number;
  chapters: WorkspaceChapter[];
  hashes: Record<string, string>;
  nextRange: { from: number; to: number } | null;
  onClose: () => void;
  onConfirmed: () => void;
}
export function DirectorProseReview({
  novelId,
  runId,
  expectedVersion,
  chapters,
  hashes,
  nextRange,
  onClose,
  onConfirmed,
}: Props) {
  useUiTranslation("directorNext");
  const queries = useQueryClient();
  const [opened] = useState(() =>
    chapters.map((chapter) => ({ chapter, hash: hashes[chapter.id], form: proseParagraphs(chapter.content!) })),
  );
  const storageKey = useMemo(() => buildReviewDraftStorageKey(novelId, `prose_review:${runId}`), [novelId, runId]);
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
  const initialReconciled = useMemo(() => {
    const saved = loadReviewDraftFromStorage(storageKey);
    return saved ? reconcileSavedReviewDraft(saved, chapterBaselines) : null;
  }, [chapterBaselines, storageKey]);
  const [next] = useState(nextRange);
  const [selected, setSelected] = useState(() => initialReconciled?.selectedChapterId ?? opened[0].chapter.id);
  const [drafts, setDrafts] = useState<Record<string, Record<string, string>>>(
    () => initialReconciled?.compatibleDrafts ?? {},
  );
  const [messages, setMessages] = useState<Record<string, string>>(
    () => initialReconciled?.messages ?? {},
  );
  const [staleConflicts, setStaleConflicts] = useState<StaleReviewDraftConflict[]>(
    () => initialReconciled?.staleConflicts ?? [],
  );
  const [restoredCount, setRestoredCount] = useState<number>(
    () => initialReconciled?.restoredChapterCount ?? 0,
  );
  const [saveState, setSaveState] = useState<ReviewDraftSaveState>(() =>
    initialReconciled && (initialReconciled.restoredChapterCount > 0 || Object.values(initialReconciled.messages).some((t) => t.trim()))
      ? { status: "saved", savedAt: initialReconciled.savedAt }
      : { status: "idle" },
  );
  const [discard, setDiscard] = useState(false);
  const request = useRef({ body: "", key: "" });
  const current = opened.find((row) => row.chapter.id === selected)!;
  const draft = drafts[selected] ?? current.form.fields;
  const pending =
    opened.some(({ chapter, form }) => drafts[chapter.id] && form.render(drafts[chapter.id]) !== chapter.content) ||
    Object.values(messages).some((text) => text.trim());
  const baselineHashMap = useMemo(
    () => Object.fromEntries(chapterBaselines.map((item) => [item.id, item.sourceHash])),
    [chapterBaselines],
  );
  useEffect(() => {
    const hasContent = hasPendingReviewDraftContent(drafts, messages, chapterBaselines);
    if (!hasContent && staleConflicts.length === 0) {
      clearReviewDraftFromStorage(storageKey);
      setSaveState({ status: "idle" });
      return;
    }
    if (!hasContent) return;
    setSaveState({ status: "saving" });
    const timer = window.setTimeout(() => {
      const result = saveReviewDraftToStorage(
        storageKey,
        {
          schemaVersion: 1,
          novelId,
          scope: `prose_review:${runId}`,
          savedAt: new Date().toISOString(),
          selectedChapterId: selected,
          chapterBaselines: baselineHashMap,
          drafts,
          messages,
        },
        chapterBaselines,
      );
      if (result.ok) {
        setSaveState({ status: "saved", savedAt: result.savedAt });
      } else {
        setSaveState({ status: "error", error: result.error, copyableText: result.copyableText });
      }
    }, 350);
    return () => window.clearTimeout(timer);
  }, [baselineHashMap, chapterBaselines, drafts, messages, novelId, runId, selected, staleConflicts.length, storageKey]);
  useEffect(() => {
    if (!pending || saveState.status === "saved") return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [pending, saveState.status]);
  const mutation = useMutation({
    mutationFn: async (continueWriting: boolean) => {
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
      clearReviewDraftFromStorage(storageKey);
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
  function close() {
    if (!busy) {
      if (pending && saveState.status !== "saved") setDiscard(true);
      else onClose();
    }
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
              <Button variant="ghost" onClick={() => setDiscard(false)}>{uiI18n.t("finalReviewContinue", {ns: "directorNext"})}</Button>
              <Button variant="outline" onClick={() => { clearReviewDraftFromStorage(storageKey); onClose(); }}>{uiI18n.t("finalReviewDiscardClose", {ns: "directorNext"})}</Button>
            </>
          ) : (
            <>
              <Button variant="ghost" disabled={busy} onClick={close}>{uiI18n.t("finalReviewBack", {ns: "directorNext"})}</Button>
              {next && (
                <Button variant="outline" disabled={busy || needsCharacters} onClick={() => mutation.mutate(false)}>{uiI18n.t("proseConfirmThisBatchOnly", {ns: "directorNext"})}</Button>
              )}
              <Button disabled={busy || needsCharacters} onClick={() => mutation.mutate(Boolean(next))}>
                {busy ? uiI18n.t("proseSavingAndSyncingTheManuscript", {ns: "directorNext"}) : nextLabel ? uiI18n.t("proseConfirmAndContinueWriting", {ns: "directorNext", nextLabel: uiTextValue((nextLabel), "template")}) : uiI18n.t("proseConfirmThisManuscriptBatch", {ns: "directorNext"})}
              </Button>
            </>
          )
        }
      >
        <div className="min-w-0 space-y-4 lg:overflow-y-auto lg:pr-3">
          <ReviewDraftStatusBanner
            saveState={saveState}
            restoredCount={restoredCount}
            staleConflicts={staleConflicts}
            onKeepCurrentChapter={(chapterId) => {
              setStaleConflicts((prev) => prev.filter((item) => item.chapterId !== chapterId));
            }}
            onReapplyStaleDraft={(conflict) => {
              setDrafts((prev) => ({
                ...prev,
                [conflict.chapterId]: { ...conflict.currentFields, ...conflict.savedFields },
              }));
              setStaleConflicts((prev) => prev.filter((item) => item.chapterId !== conflict.chapterId));
            }}
            onClearRestoredDrafts={() => {
              setDrafts({});
              setMessages({});
              setStaleConflicts([]);
              setRestoredCount(0);
              clearReviewDraftFromStorage(storageKey);
              setSaveState({ status: "idle" });
            }}
          />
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
          {opened.length > 1 ? (
            <label className="grid gap-1 text-sm">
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
          {Object.entries(draft).map(([key, value]) => (
            <div key={key} className="space-y-1">
              <p className="whitespace-pre-wrap break-words leading-8">{value}</p>
              {value !== current.form.fields[key] && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy || discard}
                  onClick={() =>
                    setDrafts((prev) => ({
                      ...prev,
                      [selected]: { ...prev[selected], [key]: current.form.fields[key] },
                    }))
                  }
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
          disabled={busy || discard}
          message={messages[selected] ?? ""}
          onMessage={(value) => setMessages((prev) => ({ ...prev, [selected]: value }))}
          onAccept={(changes) =>
            setDrafts((prev) => ({
              ...prev,
              [selected]: applyReviewSuggestions(prev[selected] ?? current.form.fields, current.form.fields, changes),
            }))
          }
        />
      </AppDialogContent>
    </Dialog>
  );
}
