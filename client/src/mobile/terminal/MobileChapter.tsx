import { authorFeedback, createUiMessageError, useFeedbackState } from "../../i18n/index.ts";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { Chapter } from "@ai-novel/shared/types/novel";
import { updateNovelChapter } from "@/api/novel";
import { useChapterDraft } from "@/pages/novels/components/chapterEditor/document";
import { Button } from "@/components/ui/button";

export function MobileChapter({ novelId, chapter }: { novelId: string; chapter: Chapter }) {
  useUiTranslation("mobile");
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useFeedbackState();
  const queryClient = useQueryClient();
  const draft = useChapterDraft({ novelId, chapter, busy: saving });
  async function save() {
    setSaving(true); setError("");
    const content = draft.contentDraft;
    try {
      const response = await updateNovelChapter(novelId, chapter.id, { content, expectedUpdatedAt: draft.savedUpdatedAt, expectedContent: draft.savedContent });
      if (!response.data) throw createUiMessageError(authorFeedback("proseSave"));
      draft.acknowledgeSave(content, response.data);
      await queryClient.invalidateQueries({ queryKey: ["mobileNovel", novelId] });
      setEditing(false);
    } catch (error) { setError(error instanceof Error ? error : authorFeedback("proseSave")); }
    finally { setSaving(false); }
  }
  return <article className="space-y-4 border-t pt-5">
    <h2 className="text-lg font-semibold"><UiText namespace="mobile" messageKey="chapterOrderWithTitle" values={{order: (chapter.order), title: (chapter.title)}} /></h2>
    <p className="text-xs text-muted-foreground">{chapter.content?.trim() ? uiI18n.t("characterCount", {ns: "mobile", length: uiTextValue((chapter.content.length), "template")}) : uiI18n.t("manuscriptPendingGeneration", {ns: "mobile"})}</p>
    {draft.restored || draft.isDirty ? <p role="status" className="text-sm text-muted-foreground">{uiI18n.t("unsavedLocalDraftNotice", {ns: "mobile"})}</p> : null}
    {draft.storageError ? <p role="alert" className="text-sm text-destructive">{uiI18n.t("localDraftSaveFailed", {ns: "mobile"})}</p> : null}
    {draft.hasExternalChange ? <div role="alert" className="space-y-2 text-sm text-destructive"><p>{uiI18n.t("savedManuscriptChanged", {ns: "mobile"})}</p><Button variant="outline" onClick={() => { if (window.confirm(uiI18n.t("replaceDraft", { ns: "interaction" }))) draft.loadSavedVersion(); }}>{uiI18n.t("loadSavedManuscript", {ns: "mobile"})}</Button></div> : null}
    {editing ? <>
      <textarea aria-label={uiI18n.t("chapterManuscript", {ns: "mobile"})} className="min-h-[60dvh] w-full rounded-md border bg-background p-3 text-base leading-8 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" value={draft.contentDraft} disabled={saving} onChange={event => draft.setContentDraft(event.target.value)} />
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      <div className="sticky bottom-20 flex gap-3 bg-background py-3"><Button onClick={() => void save()} disabled={saving || !draft.isDirty || draft.hasExternalChange}>{saving ? uiI18n.t("savingEllipsis", {ns: "mobile"}) : uiI18n.t("saveManuscript", {ns: "mobile"})}</Button><Button variant="ghost" disabled={saving} onClick={() => setEditing(false)}>{uiI18n.t("backToReading", {ns: "mobile"})}</Button></div>
    </> : <><div className="whitespace-pre-wrap break-words text-base leading-8">{chapter.content || uiI18n.t("readAfterAiSaves", {ns: "mobile"})}</div><Button variant="outline" onClick={() => setEditing(true)}>{uiI18n.t("quickEdit", {ns: "mobile"})}</Button></>}
  </article>;
}
