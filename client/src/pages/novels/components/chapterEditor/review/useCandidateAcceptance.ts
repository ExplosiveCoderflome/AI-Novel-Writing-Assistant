import { useMutation } from "@tanstack/react-query";
import type { ChapterEditorCandidate } from "@ai-novel/shared/types/novel";
import { applySelectedChapterEditorDiff, groupChapterEditorDiffChanges, insertChapterContinuation, replaceChapterSelection } from "@ai-novel/shared/types/chapterEditor/document";
import { createNovelSnapshot, updateNovelChapter } from "@/api/novel";
import { createUiMessageError, i18n, presentErrorMessage } from "@/i18n";
import { toast } from "@/components/ui/toast";
import type { ChapterEditorSessionState } from "../chapterEditorTypes";

export function useCandidateAcceptance(input: {
  novelId: string;
  chapter?: { id: string; order: number };
  session: ChapterEditorSessionState;
  candidate: ChapterEditorCandidate | null;
  selectedChangeIds: ReadonlySet<string>;
  content: string;
  sourceSnapshot?: string;
  savedUpdatedAt: string;
  savedContent: string;
  acknowledgeSave: (expectedDraftContent: string, saved: { content?: string | null; updatedAt: string }) => void;
  onAccepted: (result: { nextContent: string; savedUpdatedAt: string; fullyAccepted: boolean }) => Promise<void>;
}) {
  return useMutation({
    mutationFn: async () => {
      const { chapter, candidate, session, selectedChangeIds } = input;
      const sourceContent = input.content;
      if (!chapter || !candidate || !session.targetRange || session.status !== "ready") {
        throw createUiMessageError({ key: "chapterEditor:noCandidate" });
      }
      if (selectedChangeIds.size === 0) throw createUiMessageError({ key: "chapterEditor:selectChangesFirst" });
      if (input.sourceSnapshot !== sourceContent) throw createUiMessageError({ key: "chapterEditor:regenerateAfterEdit" });
      const replacement = applySelectedChapterEditorDiff(session.targetRange.text, candidate.content, candidate.diffChunks, selectedChangeIds);
      const nextContent = session.mode === "continuation"
        ? insertChapterContinuation(sourceContent, session.targetRange.from, replacement)
        : replaceChapterSelection(sourceContent, session.targetRange, replacement);
      if (nextContent === sourceContent) throw createUiMessageError({ key: "chapterEditor:noContentChange" });
      const snapshot = await createNovelSnapshot(input.novelId, {
        triggerType: "manual", label: `chapter-editor:${chapter.order}:${session.scope}:${Date.now()}`,
      });
      if (!snapshot.success || !snapshot.data?.id) {
        throw createUiMessageError({ key: "chapterEditor:reviewSnapshotUnconfirmed" });
      }
      const response = await updateNovelChapter(input.novelId, chapter.id, {
        content: nextContent, expectedUpdatedAt: input.savedUpdatedAt, expectedContent: input.savedContent,
      });
      const saved = response.data;
      if (!response.success || saved?.id !== chapter.id || !saved.updatedAt || saved.content !== nextContent) {
        throw createUiMessageError({ key: "chapterEditor:reviewSaveUnconfirmed" });
      }
      const fullyAccepted = groupChapterEditorDiffChanges(candidate.diffChunks).every((change) => selectedChangeIds.has(change.id));
      return { sourceContent, nextContent, saved, fullyAccepted };
    },
    onSuccess: async ({ sourceContent, nextContent, saved, fullyAccepted }) => {
      const savedUpdatedAt = String(saved.updatedAt);
      input.acknowledgeSave(sourceContent, { content: nextContent, updatedAt: savedUpdatedAt });
      await input.onAccepted({ nextContent, savedUpdatedAt, fullyAccepted });
      toast.success(i18n.t("changesSaved", { ns: "chapterEditor" }));
    },
    onError: (error) => toast.error(error instanceof Error ? presentErrorMessage(error) : i18n.t("applyCandidateFailed", { ns: "chapterEditor" })),
  });
}
