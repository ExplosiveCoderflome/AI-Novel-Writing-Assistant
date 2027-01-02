import { useState } from "react";
import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { StoryBranchSession } from "@ai-novel/shared/types/novel";
import { auditionTasks, type AuditionCommand, type AuditionSource, type AuditionTask, type AuditionView } from "@ai-novel/shared/types/novel/modelAudition";
import { changeModelAudition, getModelAudition, listModelAuditions } from "@/api/novel/modelAudition";
import { undoNovelSecondDraftReceipt } from "@/api/novel";
import { toast } from "@/components/ui/toast";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { localizeMessage, presentErrorMessage, useTranslation } from "@/i18n";
import { ModelRechallenge } from "./ModelRechallenge";
import { SceneAdoption } from "./SceneAdoption";
import type { ClueChapter } from "./LaterClues";
import { OpenProblems, SceneChallenges } from "./SceneChallenges";
import { AuditionInsightsPanel } from "./AuditionInsightsPanel";
import { AuditionRecord, NewBrief } from "./AuditionRecord";
import { AuditionSetup } from "./AuditionSetup";
import { BlindScenes, ReceiptLine } from "./BlindScenes";

interface Props {
  novelId: string;
  onApplied?: () => Promise<void> | void;
  chapter?: { id: string; order: number };
  clueChapters?: readonly ClueChapter[];
  question: string;
  session: StoryBranchSession | null;
  preferredBranchId: string | null;
}

function CaptureTask({ chapter, question, session, preferredBranchId, save, busy }: Props & {
  save: (source: AuditionSource) => void;
  busy: boolean;
}) {
  const { t } = useTranslation("directorNext");
  const [note, setNote] = useState("");
  const [task, setTask] = useState<AuditionTask>("scene");
  const [rejected, setRejected] = useState<string[]>([]);
  return (
    <div className="space-y-3">
      <p>{t("readerStudio.audition.captureHint")}</p>
      <div className="space-y-1">
        <p className="font-medium">{t("readerStudio.audition.taskLabel")}</p>
        <Select aria-label={t("readerStudio.audition.taskLabel")} value={task} disabled={busy}
          onValueChange={(next) => setTask(auditionTasks.find((item) => item === next) ?? task)}
          options={auditionTasks.map((item) => ({ value: item, label: t(`readerStudio.audition.task.${item}`) }))}
        />
      </div>
      {session && session.routes.map((route) => (
        <label key={route.branchId} className="flex items-start gap-2">
          {route.branchId === preferredBranchId ? (
            <span className="font-semibold text-primary">{t("readerStudio.audition.preferred")}</span>
          ) : (
            <>
              <input type="checkbox" className="mt-1" checked={rejected.includes(route.branchId)}
                onChange={(e) => setRejected(e.target.checked ? [...rejected, route.branchId] : rejected.filter((id) => id !== route.branchId))} />
              <span>{t("readerStudio.audition.reject")}</span>
            </>
          )}
          <span className="break-words">{route.label}</span>
        </label>
      ))}
      <textarea value={note} maxLength={800} onChange={(event) => setNote(event.target.value)}
        className="min-h-16 w-full rounded-md border border-input bg-background p-2"
        aria-label={t("readerStudio.audition.note")} placeholder={t("readerStudio.audition.note")} />
      <Button size="sm" variant="outline" disabled={busy || !chapter || !question || question.length > 1600}
        onClick={() => chapter && save({
          chapterId: chapter.id, chapterOrder: chapter.order, question, note, task,
          selection: session && session.forkChapterId === chapter.id ? {
            baselineHash: session.baselineChapterHash,
            routes: session.routes.map((route) => ({
              label: route.label, summary: route.summary, trialSceneDraft: route.trialSceneDraft,
              decision: preferredBranchId === route.branchId ? "preferred"
                : rejected.includes(route.branchId) ? "rejected" : "unmarked",
            })),
          } : undefined,
        })}>{t("readerStudio.audition.save")}</Button>
      {question.length > 1600 && <p role="alert">{t("readerStudio.audition.tooLong")}</p>}
    </div>
  );
}

function FrozenTask({ view }: { view: AuditionView }) {
  const { t } = useTranslation("directorNext");
  const { source } = view;
  return (
    <>
      <p className="font-medium">{t("readerStudio.audition.frozen", { order: view.chapterOrder, language: view.language })} · {t(`readerStudio.audition.task.${source.task ?? "scene"}`)}</p>
      {view.reworked && <p className="text-muted-foreground">{t("readerStudio.audition.excludedRework")}</p>}
      <p className="whitespace-pre-wrap break-words">{view.question}</p>
      <details open={view.state === "saved"}>
        <summary className="cursor-pointer text-muted-foreground">
          {t(view.clipped ? "readerStudio.audition.clipped" : "readerStudio.audition.excerpt")}
        </summary>
        <p className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap break-words bg-muted/30 p-3 leading-6">{view.excerpt}</p>
      </details>
      {(source.note || source.selection) && view.state !== "blind" && (
        <details>
          <summary className="cursor-pointer text-muted-foreground">{t("readerStudio.audition.privateNotes")}</summary>
          {source.selection?.routes.map((route, index) => (
            <p key={index} className="mt-2 break-words">
              {t(`readerStudio.audition.selection.${route.decision}`)} · {route.label} · {route.summary}
              {route.trialSceneDraft && <span className="mt-1 block whitespace-pre-wrap">{route.trialSceneDraft}</span>}
            </p>
          ))}
          <p className="mt-2 whitespace-pre-wrap break-words">{source.note}</p>
        </details>
      )}
    </>
  );
}

export function SceneAudition(props: Props) {
  const { t, i18n } = useTranslation("directorNext");
  const { novelId } = props;
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState("");
  const [forgetting, setForgetting] = useState(false);
  const key = ["model-auditions", novelId];
  const chapters = props.clueChapters ?? [];
  const latest = chapters[chapters.length - 1];
  const entries = useQuery({
    queryKey: key, queryFn: () => listModelAuditions(novelId), enabled: open || (latest?.order ?? 0) > 2,
  });
  const trial = useQuery({
    queryKey: [...key, current],
    queryFn: () => getModelAudition(novelId, current),
    enabled: open && !!current, retry: false,
    refetchInterval: (q) => q.state.data?.state === "running" ? 1800 : false,
  });
  async function refreshManuscript() {
    await Promise.all([
      ...["directorBookWorkspace", "director-book-history", "director-workspace-chapter-prose", "novel-v1-second-draft-session"]
        .map((prefix) => queryClient.invalidateQueries({ queryKey: [prefix, novelId] })),
      props.onApplied?.(),
    ]);
  }
  const undo = useMutation({
    mutationFn: async (view: AuditionView) => {
      const receipt = view.adoption?.receipt;
      if (!receipt) throw new Error(t("readerStudio.audition.unavailable"));
      const response = await undoNovelSecondDraftReceipt(novelId, { receipt });
      const blocked = response.data?.blockedItems[0];
      if (!response.success || !response.data?.restoredProposalIds.includes(receipt.entries[0].proposalId)) {
        throw new Error(localizeMessage(blocked?.uiMessage, blocked?.reason || response.error || t("readerStudio.audition.unavailable")));
      }
    },
    retry: false,
    onSuccess: refreshManuscript,
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
  });
  const action = useMutation({
    mutationFn: (command: AuditionCommand) => changeModelAudition(novelId, command),
    retry: false,
    onSuccess: (result, command) => {
      if (result) queryClient.setQueryData([...key, result.id], result);
      else if (command.action === "forget") queryClient.removeQueries({ queryKey: [...key, command.id] });
      setForgetting(false);
      setCurrent(result?.id ?? "");
      if (command.action === "adopt") {
        result?.warnings?.forEach((warning) => toast.info(localizeMessage(warning)));
        return refreshManuscript();
      }
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
  });
  const stop = useMutation({
    mutationFn: (view: AuditionView) => changeModelAudition(novelId, {
      action: "cancel", id: view.id, version: view.version,
    }),
    retry: false,
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
  });
  const view = trial.data;
  const running = view?.state === "running" || (action.isPending && (action.variables.action === "start" || action.variables.action === "solve"));
  const error = action.error ?? undo.error ?? stop.error ?? trial.error ?? entries.error;
  const sending = useIsMutating({ mutationKey: ["rechallenge", novelId] }) > 0;
  const busy = sending || action.isPending || stop.isPending || undo.isPending || running;
  function openEntry(id: string) {
    setCurrent(id);
    setForgetting(false);
    action.reset();
    stop.reset();
    undo.reset();
  }
  const hasAttempts = entries.data?.some((row) => row.challengeOf === current);
  const eligible = latest ? entries.data?.filter((row) => row.revisit && !row.challengeOf && !row.resolved
    && row.state !== "blind" && row.state !== "running" && latest.order > row.chapterOrder + 1) : [];
  const unchecked = eligible?.find((row) => row.lastClueCheck?.chapterId !== latest?.id || row.lastClueCheck?.order !== latest?.order);
  const problem = unchecked ?? eligible?.find((row) => row.lastClueCheck?.found);
  return (
    <section className="space-y-3 text-sm leading-6">
      <Button size="sm" variant="outline" aria-expanded={open} disabled={sending} onClick={() => setOpen(!open)}>
        {t(open ? "readerStudio.audition.collapse" : "readerStudio.audition.title")}
      </Button>
      {!open && latest && problem && !running && view?.state !== "blind" && (
        <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
          <span>{t(unchecked ? "readerStudio.audition.clues.notice" : "readerStudio.audition.clues.found",
            { later: latest.order, earlier: problem.chapterOrder })}</span>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => {
            openEntry(problem.id);
            setOpen(true);
          }}>{t("readerStudio.audition.clues.review")}</Button>
        </div>
      )}
      {open && (
        <div className="space-y-3">
          <p className="text-muted-foreground">{t("readerStudio.audition.summary")}</p>
          {!!entries.data?.length && !running && view?.state !== "blind" && <AuditionInsightsPanel novelId={novelId} />}
          {!running && view?.state !== "blind" && entries.data?.some((row) => row.rechallengeId
            || (row.revisit && !row.reworked && !row.challengeOf && row.state !== "running" && row.state !== "blind")) && (
            <ModelRechallenge key={novelId} novelId={novelId} entries={entries.data} busy={busy} open={openEntry} />
          )}
          {!running && view?.state !== "blind" && (
            <OpenProblems entries={entries.data ?? []} busy={busy} open={openEntry} />
          )}
          <Select aria-label={t("readerStudio.audition.history")} value={current}
            disabled={sending || action.isPending || stop.isPending || undo.isPending} onValueChange={openEntry}
            options={[
              { value: "", label: t("readerStudio.audition.new") },
              ...(entries.data ?? []).map((row) => ({
                value: row.id,
                label: [
                  ...(row.revisit ? [t("readerStudio.audition.bookmarked")] : []),
                  ...(row.resolved ? [t("readerStudio.audition.challenge.resolved")] : []),
                  ...(row.challengeOf ? [t("readerStudio.audition.challenge.single")] : []),
                  new Date(row.createdAt).toLocaleString(i18n.language),
                  t(`readerStudio.audition.state.${row.id === view?.id ? view.state : row.state}`),
                  ...(row.reworked ? [t("readerStudio.audition.reworked")] : []),
                  row.question.slice(0, 50),
                ].join(" · "),
              })),
            ]}
          />
          {error && (
            <div role="alert" className="flex flex-wrap items-center gap-2 text-destructive">
              {presentErrorMessage(error)}
              <Button size="sm" variant="outline" onClick={() => {
                action.reset(); stop.reset(); undo.reset(); void queryClient.invalidateQueries({ queryKey: key });
              }}>{t("readerStudio.audition.reload")}</Button>
            </div>
          )}
          {!current ? (
            <CaptureTask {...props} key={props.session?.sessionId ?? props.chapter?.id}
              busy={busy} save={(source) => action.mutate({ action: "save", source })} />
          ) : !view ? (
            !error && <p role="status">{t("readerStudio.audition.loading")}</p>
          ) : running ? (
            <div role="status" className="space-y-2">
              <p>{t("readerStudio.audition.running")}</p>
              <Button variant="outline" size="sm" disabled={stop.isPending} onClick={() => stop.mutate(view)}>
                {t("readerStudio.audition.stop")}
              </Button>
            </div>
          ) : (
            <div key={view.id} className="space-y-3">
              <FrozenTask view={view} />
              <SceneChallenges view={view} entries={entries.data ?? []} busy={busy} novelId={novelId}
                chapters={chapters.filter((ch) => ch.order > view.chapterOrder + 1 && ch.id !== view.source.chapterId)}
                open={openEntry} submit={action.mutate} />
              {view.state === "saved" && <AuditionSetup novelId={novelId} view={view} busy={busy} start={action.mutate} />}
              {view.candidates && <BlindScenes view={view} busy={busy}
                onVote={(vote, reason) => action.mutate({ action: "vote", id: view.id, version: view.version, vote, reason })} />}
              {view.voteChanged && <p className="text-muted-foreground">{t("readerStudio.audition.notBlind")}</p>}
              {(view.outcome || view.draft) && (
                <SceneAdoption key={view.version + String(action.isError)} novelId={novelId} view={view} busy={busy}
                  adopt={action.mutate} undo={() => undo.mutate(view)} />
              )}
              {["failed", "cancelled", "interrupted"].includes(view.state) && (
                <div role="status">
                  <p>{t(`readerStudio.audition.state.${view.state}`)} · {t("readerStudio.audition.incomplete")}</p>
                  {view.unsuccessful?.map((receipt, index) => <ReceiptLine key={index} receipt={receipt} />)}
                </div>
              )}
              {view.state !== "saved" && view.state !== "blind" && (
                <AuditionRecord key={view.version} view={view} busy={busy} submit={action.mutate} />
              )}
              {!view.challengeOf && view.state !== "blind" && <NewBrief view={view} busy={busy} submit={action.mutate} />}
              <div className="flex flex-wrap items-center gap-2">
                {view.state !== "saved" && view.state !== "blind" && (
                  <Button size="sm" disabled={busy} variant="outline"
                    onClick={() => action.mutate({ action: "retry", id: view.id, version: view.version })}>
                    {t(view.challengeOf ? "readerStudio.audition.challenge.again"
                      : view.reworked ? "readerStudio.audition.againNew" : "readerStudio.audition.again")}
                  </Button>
                )}
                {!view.challengeOf && view.state !== "blind" && (
                  <Button size="sm" variant="ghost" disabled={busy} aria-pressed={!!view.revisit}
                    onClick={() => action.mutate({ action: "bookmark", id: view.id, version: view.version, revisit: !view.revisit })}>
                    {t(view.resolved ? "readerStudio.audition.challenge.reopen"
                      : view.revisit ? "readerStudio.audition.unbookmark" : "readerStudio.audition.bookmark")}
                  </Button>
                )}
                <Button variant="ghost" size="sm" disabled={busy} onClick={() => setForgetting(!forgetting)}>
                  {t(forgetting ? "readerStudio.audition.keep" : "readerStudio.audition.forget")}
                </Button>
                {forgetting && hasAttempts && <p>{t("readerStudio.audition.challenge.keepAttempts")}</p>}
                {forgetting && view.adoption?.state === "adopted" && <p>{t("readerStudio.audition.forgetNotice")}</p>}
                {forgetting && (
                  <Button size="sm" disabled={busy} variant="destructive"
                    onClick={() => action.mutate({ action: "forget", id: view.id, version: view.version })}>
                    {t("readerStudio.audition.confirmForget")}
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
