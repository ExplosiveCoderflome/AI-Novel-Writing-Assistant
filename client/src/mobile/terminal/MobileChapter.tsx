import { authorFeedback, createUiMessageError, useFeedbackState } from "../../i18n/index.ts";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { ApiResponse } from "@ai-novel/shared/types/api";
import type { Chapter } from "@ai-novel/shared/types/novel";
import type { NovelChapterCatalog } from "@ai-novel/shared/types/novelChapterCatalog";
import { updateNovelChapter } from "@/api/novel";
import { useChapterDraft } from "@/pages/novels/components/chapterEditor/document";
import { Button } from "@/components/ui/button";

export function MobileChapter({ novelId, chapter, canEdit }: { novelId: string; chapter: Chapter; canEdit: boolean }) {
  useUiTranslation("mobile");
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useFeedbackState();
  const queryClient = useQueryClient();
  const draft = useChapterDraft({ novelId, chapter, busy: saving });
  const scrollStorageKey = `ai-novel:mobile-scroll:v1:${novelId}:${chapter.id}`;

  useEffect(() => {
    let savedScroll = 0;
    try {
      savedScroll = Number(sessionStorage.getItem(scrollStorageKey) ?? 0);
    } catch {
      savedScroll = 0;
    }
    let frame: number | null = null;
    let position = 0;
    const persistScroll = () => {
      frame = null;
      try { sessionStorage.setItem(scrollStorageKey, String(position)); } catch { /* best effort */ }
    };
    const rememberScroll = () => {
      position = Math.round(window.scrollY);
      if (frame === null) frame = window.requestAnimationFrame(persistScroll);
    };
    const restoreFrame = window.requestAnimationFrame(() => {
      window.scrollTo?.(0, Number.isFinite(savedScroll) ? savedScroll : 0);
      window.addEventListener("scroll", rememberScroll, { passive: true });
    });
    return () => {
      window.cancelAnimationFrame(restoreFrame);
      window.removeEventListener("scroll", rememberScroll);
      // The next chapter may already have changed the viewport during unmount.
      if (frame !== null) {
        window.cancelAnimationFrame(frame);
        persistScroll();
      }
    };
  }, [scrollStorageKey]);

  useEffect(() => {
    if (draft.isDirty) setSaved(false);
  }, [draft.isDirty]);

  async function save() {
    if (!canEdit) return;
    setSaving(true);
    setSaved(false);
    setError("");
    const content = draft.contentDraft;
    try {
      const response = await updateNovelChapter(novelId, chapter.id, {
        content,
        expectedUpdatedAt: draft.savedUpdatedAt,
        expectedContent: draft.savedContent,
      });
      if (!response.data) throw createUiMessageError(authorFeedback("proseSave"));
      draft.acknowledgeSave(content, response.data);
      queryClient.setQueryData(["mobileChapter", novelId, chapter.id], response);
      queryClient.setQueryData<ApiResponse<NovelChapterCatalog> | undefined>(
        ["mobileNovelCatalog", novelId],
        (previous) => {
          if (!previous?.data) return previous;
          const nextHasContent = Boolean(response.data?.content?.trim());
          const nextUpdatedAt = String(response.data?.updatedAt ?? "");
          const nextChapters = previous.data.chapters.map((item) => (
            item.id === chapter.id
              ? { ...item, hasContent: nextHasContent, updatedAt: nextUpdatedAt || item.updatedAt }
              : item
          ));
          return {
            ...previous,
            data: {
              ...previous.data,
              writtenChapterCount: nextChapters.filter((item) => item.hasContent).length,
              chapters: nextChapters,
            },
          };
        },
      );
      setSaved(true);
      setEditing(false);
      void queryClient.invalidateQueries({ queryKey: ["mobileNovelCatalog", novelId] });
    } catch (err) {
      setError(err instanceof Error ? err : authorFeedback("proseSave"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <article className="space-y-4 border-t pt-5">
      <h2 className="text-lg font-semibold">
        <UiText namespace="mobile" messageKey="chapterOrderWithTitle" values={{ order: chapter.order, title: chapter.title }} />
      </h2>
      <p className="text-xs text-muted-foreground">
        {chapter.content?.trim()
          ? uiI18n.t("characterCount", { ns: "mobile", length: uiTextValue(chapter.content.length, "template") })
          : uiI18n.t("manuscriptPendingGeneration", { ns: "mobile" })}
      </p>
      {saved && !draft.isDirty ? <p role="status" className="text-sm text-muted-foreground">{uiI18n.t("manuscriptSaved", { ns: "mobile" })}</p> : null}
      {!canEdit && draft.isDirty ? (
        <details className="text-sm">
          <summary>{uiI18n.t("revisionLocalDraft", { ns: "mobile" })}</summary>
          <div className="whitespace-pre-wrap break-words">{draft.contentDraft}</div>
        </details>
      ) : null}
      {canEdit && (draft.restored || draft.isDirty) ? <p role="status" className="text-sm text-muted-foreground">{uiI18n.t("unsavedLocalDraftNotice", { ns: "mobile" })}</p> : null}
      {draft.storageError ? <p role="alert" className="text-sm text-destructive">{uiI18n.t("localDraftSaveFailed", { ns: "mobile" })}</p> : null}
      {canEdit && draft.hasExternalChange ? (
        <div role="alert" className="space-y-2 text-sm text-destructive">
          <p>{uiI18n.t("savedManuscriptChanged", { ns: "mobile" })}</p>
          <Button variant="outline" onClick={() => { if (window.confirm(uiI18n.t("replaceDraft", { ns: "interaction" }))) draft.loadSavedVersion(); }}>
            {uiI18n.t("loadSavedManuscript", { ns: "mobile" })}
          </Button>
        </div>
      ) : null}
      {canEdit && editing ? (
        <>
          <textarea
            aria-label={uiI18n.t("chapterManuscript", { ns: "mobile" })}
            className="min-h-[60dvh] w-full rounded-md border bg-background p-3 text-base leading-8 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            value={draft.contentDraft}
            disabled={saving}
            onChange={(event) => draft.setContentDraft(event.target.value)}
          />
          {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
          <div className="sticky bottom-20 flex gap-3 bg-background py-3">
            <Button onClick={() => void save()} disabled={saving || !draft.isDirty || draft.hasExternalChange}>
              {saving ? uiI18n.t("savingEllipsis", { ns: "mobile" }) : uiI18n.t("saveManuscript", { ns: "mobile" })}
            </Button>
            <Button variant="ghost" disabled={saving} onClick={() => setEditing(false)}>
              {uiI18n.t("backToReading", { ns: "mobile" })}
            </Button>
          </div>
        </>
      ) : (
        <>
          <div className="whitespace-pre-wrap break-words text-base leading-8">
            {chapter.content || uiI18n.t("readAfterAiSaves", { ns: "mobile" })}
          </div>
          {canEdit ? (
            <Button variant="outline" onClick={() => setEditing(true)}>
              {uiI18n.t("quickEdit", { ns: "mobile" })}
            </Button>
          ) : null}
        </>
      )}
    </article>
  );
}
