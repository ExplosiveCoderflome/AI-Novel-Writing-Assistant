import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { getChapterEditorWorkspace, getNovelDetail } from "@/api/novel";
import { queryKeys } from "@/api/queryKeys";
import { Button } from "@/components/ui/button";
import { AppDialogContent, Dialog } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import ChapterEditorShell from "@/pages/novels/components/chapterEditor/ChapterEditorShell";

export function DirectorChapterEditor({ novelId, chapterId, onClose, onSaved, initialImpact, onImpactApplied }: {
  novelId: string; chapterId: string; onClose: () => void; onSaved: () => Promise<void>;
  initialImpact?: {key: string; paragraph: number; before: string; instruction: string} | null;
  onImpactApplied?: () => void | Promise<void>;
}) {
  useUiTranslation("directorNext");
  const editingState = useRef({ isDirty: false, isBusy: false, hasCandidate: false });
  const detailQuery = useQuery({
    queryKey: queryKeys.novels.detail(novelId), queryFn: () => getNovelDetail(novelId),
    refetchOnWindowFocus: false,
  });
  const workspaceQuery = useQuery({
    queryKey: queryKeys.novels.chapterEditorWorkspace(novelId, chapterId),
    queryFn: () => getChapterEditorWorkspace(novelId, chapterId), staleTime: 5 * 60 * 1000,
    refetchOnWindowFocus: false, refetchOnReconnect: false,
  });
  const chapter = detailQuery.data?.data?.chapters.find(row => row.id === chapterId);
  function requestClose() {
    const state = editingState.current;
    if (state.isBusy) {
      toast.error("请等待当前操作完成后再离开正文编辑。");
      return;
    }
    if ((state.isDirty || state.hasCandidate) && !window.confirm("未保存的修改可从草稿恢复，未采纳的 AI 候选将被关闭。要离开正文编辑吗？")) return;
    onClose();
  }
  return <Dialog open onOpenChange={open => { if (!open) requestClose(); }}>
    <AppDialogContent title={chapter ? uiI18n.t("editManuscriptChapterTitle", {ns: "directorNext", order: uiTextValue((chapter.order), "template"), title: uiTextValue((chapter.title), "template")}) : uiI18n.t("editManuscript", {ns: "directorNext"})}
      description={uiI18n.t("chapterEditorUsageHint", {ns: "directorNext"})}
      className="left-0 top-0 h-dvh max-h-dvh w-full max-w-none translate-x-0 translate-y-0 rounded-none border-0"
      bodyClassName="flex min-h-0 flex-col overflow-hidden p-3 sm:p-4"
      onInteractOutside={event => event.preventDefault()}>
      {detailQuery.isError ? <div role="alert" className="space-y-3 py-8 text-sm"><p>{uiI18n.t("chapterLoadFailedMessage", {ns: "directorNext"})}</p><Button onClick={() => void detailQuery.refetch()}>{uiI18n.t("reloadChapterButton", {ns: "directorNext"})}</Button></div>
        : !chapter ? <p className="py-8 text-sm text-muted-foreground">{detailQuery.isLoading ? uiI18n.t("loadingChapterStatus", {ns: "directorNext"}) : uiI18n.t("chapterNotFoundMessage", {ns: "directorNext"})}</p>
          : <ChapterEditorShell key={chapter.id} novelId={novelId} chapter={chapter}
            workspace={workspaceQuery.data?.data ?? null}
            workspaceStatus={workspaceQuery.isLoading ? "loading" : workspaceQuery.isError ? "error" : "ready"}
            backLabel="返回正文阅读" onBack={onClose} onChapterSaved={onSaved}
            initialImpact={initialImpact} onImpactApplied={onImpactApplied}
            onEditingStateChange={state => { editingState.current = state; }}
            onRefreshWorkspace={() => { void workspaceQuery.refetch(); }} isRefreshingWorkspace={workspaceQuery.isFetching}/>
      }
    </AppDialogContent>
  </Dialog>;
}
