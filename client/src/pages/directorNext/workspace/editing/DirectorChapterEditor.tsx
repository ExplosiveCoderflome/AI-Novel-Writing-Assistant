import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { getDirectorWorkspaceChapter } from "@/api/directorNext";
import { getChapterEditorWorkspace } from "@/api/novel";
import { queryKeys } from "@/api/queryKeys";
import { Button } from "@/components/ui/button";
import { AppDialogContent, Dialog } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import ChapterEditorShell from "@/pages/novels/components/chapterEditor/ChapterEditorShell";
import {
  resolveDirectorEditorLeaveAction,
  toEditorChapterFromWorkspaceProse,
  type DirectorEditorRevisionFocus,
} from "./directorChapterAdapter";

export function DirectorChapterEditor({
  novelId,
  chapterId,
  onClose,
  onSaved,
  initialImpact,
  initialRevisionFocus,
  onImpactApplied,
}: {
  novelId: string;
  chapterId: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
  initialImpact?: { key: string; paragraph: number; before: string; instruction: string } | null;
  initialRevisionFocus?: DirectorEditorRevisionFocus | null;
  onImpactApplied?: () => void | Promise<void>;
}) {
  useUiTranslation("directorNext");
  const editingState = useRef({ isDirty: false, isBusy: false, hasCandidate: false });
  const [confirmLeave, setConfirmLeave] = useState(false);

  // Scoped single-chapter load: avoids fetching the entire novel on long-form books.
  const chapterQuery = useQuery({
    queryKey: ["directorWorkspaceChapter", novelId, chapterId],
    queryFn: () => getDirectorWorkspaceChapter(novelId, chapterId),
    refetchOnWindowFocus: false,
  });
  const workspaceQuery = useQuery({
    queryKey: queryKeys.novels.chapterEditorWorkspace(novelId, chapterId),
    queryFn: () => getChapterEditorWorkspace(novelId, chapterId),
    staleTime: 5 * 60 * 1000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  const chapter = useMemo(() => {
    const prose = chapterQuery.data?.data;
    return prose ? toEditorChapterFromWorkspaceProse(novelId, prose) : undefined;
  }, [chapterQuery.data?.data, novelId]);

  function requestClose() {
    const action = resolveDirectorEditorLeaveAction(editingState.current);
    if (action === "blocked_busy") {
      toast.error(uiI18n.t("batchStageSummary.editorLeaveBusyNotice", { ns: "directorNext" }));
      return;
    }
    if (action === "confirm_leave") {
      setConfirmLeave(true);
      return;
    }
    setConfirmLeave(false);
    onClose();
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) requestClose(); }}>
      <AppDialogContent
        title={
          chapter
            ? uiI18n.t("editManuscriptChapterTitle", {
                ns: "directorNext",
                order: uiTextValue(chapter.order, "template"),
                title: uiTextValue(chapter.title, "template"),
              })
            : uiI18n.t("editManuscript", { ns: "directorNext" })
        }
        description={uiI18n.t("chapterEditorUsageHint", { ns: "directorNext" })}
        className="left-0 top-0 h-dvh max-h-dvh w-full max-w-none translate-x-0 translate-y-0 rounded-none border-0"
        bodyClassName="flex min-h-0 flex-col gap-3 overflow-hidden p-3 sm:p-4"
        onInteractOutside={(event) => event.preventDefault()}
      >
        {confirmLeave ? (
          <div
            role="alert"
            className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-sm text-amber-950 dark:text-amber-200"
          >
            <span>{uiI18n.t("batchStageSummary.editorConfirmLeaveMessage", { ns: "directorNext" })}</span>
            <div className="flex shrink-0 items-center gap-2">
              <Button size="sm" variant="ghost" onClick={() => setConfirmLeave(false)}>
                {uiI18n.t("continueEditingButton", { ns: "directorNext" })}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setConfirmLeave(false);
                  onClose();
                }}
              >
                {uiI18n.t("batchStageSummary.editorConfirmLeaveButton", { ns: "directorNext" })}
              </Button>
            </div>
          </div>
        ) : null}

        {chapterQuery.isError ? (
          <div role="alert" className="space-y-3 py-8 text-sm">
            <p>{uiI18n.t("chapterLoadFailedMessage", { ns: "directorNext" })}</p>
            <Button onClick={() => void chapterQuery.refetch()}>
              {uiI18n.t("reloadChapterButton", { ns: "directorNext" })}
            </Button>
          </div>
        ) : !chapter ? (
          <p className="py-8 text-sm text-muted-foreground">
            {chapterQuery.isLoading
              ? uiI18n.t("loadingChapterStatus", { ns: "directorNext" })
              : uiI18n.t("chapterNotFoundMessage", { ns: "directorNext" })}
          </p>
        ) : (
          <ChapterEditorShell
            key={chapter.id}
            novelId={novelId}
            chapter={chapter}
            workspace={workspaceQuery.data?.data ?? null}
            workspaceStatus={workspaceQuery.isLoading ? "loading" : workspaceQuery.isError ? "error" : "ready"}
            backLabel={uiI18n.t("batchStageSummary.editorBackToReading", { ns: "directorNext" })}
            onBack={requestClose}
            onChapterSaved={async () => {
              await chapterQuery.refetch();
              await onSaved();
            }}
            initialImpact={initialImpact}
            initialRevisionFocus={initialRevisionFocus}
            onImpactApplied={onImpactApplied}
            onEditingStateChange={(state) => {
              editingState.current = state;
            }}
            onRefreshWorkspace={() => {
              void workspaceQuery.refetch();
            }}
            isRefreshingWorkspace={workspaceQuery.isFetching}
          />
        )}
      </AppDialogContent>
    </Dialog>
  );
}
