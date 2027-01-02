import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { BranchSceneTarget, SecondDraftUndoReceipt, StoryBranchSession } from "@ai-novel/shared/types/novel";
import { applyNovelBranchScene, getNovelBranchSceneTarget, undoNovelSecondDraftReceipt } from "@/api/novel";
import type { ApiHttpError } from "@/api/client";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { toast } from "@/components/ui/toast";
import { localizeMessage, presentErrorMessage, useTranslation } from "@/i18n";
import type { WorkspaceChapter } from "../model";

interface Props {
  session: StoryBranchSession;
  chapters: readonly WorkspaceChapter[];
  onApplied?: () => Promise<void> | void;
  onFinished: () => void;
}

export function BranchSceneEditor({ session, chapters, onApplied, onFinished }: Props) {
  const { t } = useTranslation("directorNext");
  const queryClient = useQueryClient();
  const { novelId, sessionId } = session;
  const routes = session.routes.filter((item) => item.trialSceneDraft?.trim());
  const targets = chapters.filter((chapter) => chapter.order > session.forkAfterChapterOrder);
  const [routeId, setRouteId] = useState(routes[0]?.branchId ?? "");
  const [chapterId, setChapterId] = useState(targets[0]?.id ?? "");
  const [target, setTarget] = useState<BranchSceneTarget | null>(null);
  const [offset, setOffset] = useState<number | null>(null);
  const [receipt, setReceipt] = useState<SecondDraftUndoReceipt | null>(null);
  const chosen = target?.paragraphs.find((entry) => entry.offset === offset);
  const route = routes.find((entry) => entry.branchId === routeId);
  const chapter = targets.find((entry) => entry.id === chapterId);
  const errorLabel = t("readerStudio.branching.saveError");
  const showError = (error: Error) => toast.error(presentErrorMessage(error) || errorLabel);

  async function refresh() {
    const results = await Promise.allSettled([
      ...["directorBookWorkspace", "director-book-history", "director-workspace-chapter-prose",
        "novel-v1-second-draft-session", "novel-v1-reader-memories", "novel-v1-understanding"].map((key) =>
        queryClient.invalidateQueries({ queryKey: [key, novelId] })),
      Promise.resolve().then(() => onApplied?.()),
    ]);
    if (results.some((result) => result.status === "rejected")) {
      toast.info(t("readerStudio.branching.refreshHint"));
    }
  }

  const preview = useMutation({
    mutationFn: async () => {
      const response = await getNovelBranchSceneTarget(novelId, {
        sessionId, branchId: routeId, targetChapterId: chapterId,
      });
      if (!response.success || !response.data) throw new Error(response.error || errorLabel);
      return response.data;
    },
    onSuccess: (data) => { setTarget(data); setOffset(null); },
    onError: showError,
  });
  const apply = useMutation({
    retry: false,
    mutationFn: async () => {
      if (!target || !chosen) throw new Error(errorLabel);
      const response = await applyNovelBranchScene(novelId, {
        sessionId, branchId: target.branchId, targetChapterId: target.targetChapterId,
        targetChapterOrder: target.targetChapterOrder, targetHash: target.targetHash,
        targetUpdatedAt: target.targetUpdatedAt, offset: chosen.offset, original: chosen.text, confirmed: true,
      });
      const result = response.data;
      const failed = result?.failedItems[0];
      if (!response.success || !result?.undoReceipt || !result.appliedIds.includes(sessionId)) {
        throw new Error(failed ? localizeMessage(failed.uiMessage, failed.reason) : response.error || errorLabel);
      }
      return { receipt: result.undoReceipt, warnings: result.warnings };
    },
    onSuccess: async (data) => {
      setReceipt(data.receipt);
      onFinished();
      for (const warning of data.warnings ?? []) toast.info(localizeMessage(warning.uiMessage, warning.message));
      await refresh();
    },
    onError: (error: ApiHttpError) => {
      if (error.status === 409 && error.code === "SECOND_DRAFT_LINKED_UPDATE_CONFLICT") {
        // The server rolled back. Keep the original version and offset for explicit reconfirmation.
        toast.error(t("readerStudio.branching.retrySelectedParagraph"));
        return;
      }
      setTarget(null);
      showError(error);
    },
  });
  const undo = useMutation({
    mutationFn: async () => {
      if (!receipt) throw new Error(errorLabel);
      const response = await undoNovelSecondDraftReceipt(novelId, { receipt });
      const blocked = response.data?.blockedItems[0];
      if (!response.success || !response.data?.restoredProposalIds.includes(sessionId)) {
        throw new Error(blocked ? localizeMessage(blocked.uiMessage, blocked.reason) : response.error || errorLabel);
      }
    },
    onSuccess: async () => {
      toast.success(t("readerStudio.branching.undone"));
      setReceipt(null);
      await refresh();
    },
    onError: showError,
  });
  if (receipt) {
    return (
      <div role="status" className="flex flex-wrap items-center gap-3 bg-muted/40 p-3 text-sm">
        <span>{t("readerStudio.branching.mergedToast", { order: receipt.entries[0].chapterOrder })}</span>
        <Button size="sm" variant="outline" disabled={undo.isPending || apply.isPending} onClick={() => undo.mutate()}>
          {t("readerStudio.branching.undo")}
        </Button>
      </div>
    );
  }
  if (session.status !== "draft" || !routes.length) return null;
  if (!targets.length) return <p className="text-sm text-muted-foreground">{t("readerStudio.branching.noMergeTargetChapter")}</p>;
  const busy = preview.isPending || apply.isPending;
  return (
    <section className="space-y-3">
      <h4 className="text-sm font-semibold">{t("readerStudio.branching.chooseTitle")}</h4>
      <div className="flex flex-wrap items-end gap-3">
        <label className="min-w-0 flex-1 basis-48 space-y-1 text-xs">
          <span>{t("readerStudio.branching.route")}</span>
          <Select value={routeId} disabled={busy} aria-label={t("readerStudio.branching.route")}
            options={routes.map((r) => ({ value: r.branchId, label: r.label }))}
            onValueChange={(value) => { setRouteId(value); setTarget(null); }} />
        </label>
        <label className="min-w-0 flex-1 basis-48 space-y-1 text-xs">
          <span>{t("readerStudio.branching.chapter")}</span>
          <Select value={chapterId} disabled={busy} aria-label={t("readerStudio.branching.chapter")}
            options={targets.map((c) => ({ value: c.id, label: t("readerStudio.reader.chapterTitleLine", { order: c.order, title: c.title }) }))}
            onValueChange={(value) => { setChapterId(value); setTarget(null); }} />
        </label>
        <Button variant="outline" size="sm" disabled={busy || !route || !chapter}
          onClick={() => { setTarget(null); preview.mutate(); }}>
          {t("readerStudio.branching.previewMergeAction")}
        </Button>
      </div>
      {target && chapter?.order === target.targetChapterOrder && route ? (
        <div className="space-y-3 text-sm leading-6">
          <fieldset disabled={busy}>
            <legend className="mb-2 text-muted-foreground">{t("readerStudio.branching.pick")}</legend>
            <div className="max-h-64 space-y-1 overflow-y-auto">
              {target.paragraphs.map((item) => (
                <label key={item.offset} className="flex cursor-pointer items-start gap-2 rounded-md px-2 py-1 hover:bg-muted has-[:checked]:bg-accent has-[:checked]:text-accent-foreground">
                  <input type="radio" name={sessionId} className="mt-1.5 shrink-0 accent-primary"
                    checked={offset === item.offset} onChange={() => setOffset(item.offset)} />
                  <span className="whitespace-pre-wrap break-words">{item.text}</span>
                </label>
              ))}
            </div>
          </fieldset>
          {chosen ? (
            <>
              <div className="space-y-1">
                <p className="font-medium">{t("readerStudio.branching.before")}</p>
                <p className="whitespace-pre-wrap text-muted-foreground">{chosen.text}</p>
                <p className="font-medium">{t("readerStudio.branching.after")}</p>
                <p className="whitespace-pre-wrap">{target.trialScene}</p>
              </div>
              {route.requiredEarlierSetups.length ? (
                <p className="text-sm text-muted-foreground">
                  {t("readerStudio.branching.setupsLabel")}{t("readerStudio.punctuation.colon")}
                  {route.requiredEarlierSetups.join(t("readerStudio.punctuation.semicolon"))}
                </p>
              ) : null}
              <p className="text-xs text-muted-foreground">{t("readerStudio.branching.scope")}</p>
              <Button size="sm" disabled={busy || chosen.text === target.trialScene} onClick={() => apply.mutate()}>
                {t("readerStudio.branching.confirmMergeAction", { order: target.targetChapterOrder })}
              </Button>
            </>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
