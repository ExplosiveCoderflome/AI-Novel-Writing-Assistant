import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { auditionLimits, type AuditionEntry } from "@ai-novel/shared/types/novel/modelAudition";
import {
  maxRechallengeQuestions, type RechallengeBoard, type RechallengeRequest, type RechallengeRun,
} from "@ai-novel/shared/types/novel/modelRechallenge";
import { getRechallengeBoard, latestRechallenge, startRechallenge } from "@/api/novel/modelAudition";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { presentErrorMessage, useTranslation } from "@/i18n";
import { useSettingsModal } from "@/pages/settings/settingsModalState";
import { modelLabel } from "./ModelRecommendations";

interface Props {
  novelId: string;
  busy: boolean;
  entries: AuditionEntry[];
  open: (id: string) => void;
}

function PickProblems({ board, busy, send }: {
  board: RechallengeBoard;
  busy: boolean;
  send: (request: RechallengeRequest) => void;
}) {
  const { t } = useTranslation("directorNext");
  const { openSettings } = useSettingsModal();
  const [choice, setChoice] = useState("");
  const [ids, setIds] = useState<string[]>([]);
  const [limit, setLimit] = useState<RechallengeRequest["outputLimit"]>(1024);
  const [review, setReview] = useState(false);
  const models = board.targets.map((target, index) => ({
    value: String(index), target,
    problems: board.problems.filter((problem) =>
      !problem.tried.some((m) => m.provider === target.provider && m.model === target.model)),
  })).filter((option) => option.problems.length);
  const writer = models.find(({ target }) =>
    target.provider === board.writer?.provider && target.model === board.writer.model);
  const model = models.find((option) => option.value === choice) ?? writer ?? models[0];
  const settings = (
    <Button size="sm" variant="ghost" disabled={busy} onClick={() => openSettings({ tab: "routing", taskType: "writer" })}>
      {t("readerStudio.audition.settings")}
    </Button>
  );
  if (!model) {
    return (
      <div className="space-y-1">
        <p>{t(!board.targets.length ? "readerStudio.audition.rechallenge.noModels" : "readerStudio.audition.rechallenge.none")}</p>
        {settings}
      </div>
    );
  }
  const selected = model.problems.filter((item) => ids.includes(item.id));
  const total = selected.length;
  const totalOutputLimit = total * limit;
  return (
    <div className="space-y-2">
      {review ? (
        <p className="break-words font-semibold">{modelLabel(model.target)}</p>
      ) : (
        <>
          <p className="text-muted-foreground">{t("readerStudio.audition.rechallenge.help", { max: maxRechallengeQuestions })}</p>
          {board.writer && (
            <p className="break-words">{t("readerStudio.audition.rechallenge.current", {
              model: modelLabel(board.writer), total: writer?.problems.length ?? 0,
            })}</p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-1">
            <span className="font-medium">{t("readerStudio.audition.rechallenge.writer")}</span>
            {settings}
          </div>
          <Select aria-label={t("readerStudio.audition.rechallenge.writer")} value={model.value} disabled={busy}
            options={models.map(({ value, target, problems }) => ({
              value, label: t("readerStudio.audition.rechallenge.available", { model: modelLabel(target), total: problems.length }),
            }))}
            onValueChange={(value) => { setChoice(value); setIds([]); }} />
        </>
      )}
      <ul className="max-h-80 divide-y divide-border/60 overflow-y-auto">
        {(review ? selected : model.problems).map((item) => (
          <li key={item.id} className="space-y-1 py-2">
            <label className="flex items-start gap-2">
              {!review && <input type="checkbox" className="mt-1.5 accent-primary" checked={ids.includes(item.id)}
                disabled={busy || (!ids.includes(item.id) && total >= maxRechallengeQuestions)}
                onChange={(event) => setIds(event.target.checked ? [...ids, item.id] : ids.filter((id) => id !== item.id))} />}
              <span className="min-w-0 whitespace-pre-wrap break-words">
                <span className="block text-xs text-muted-foreground">{t("readerStudio.audition.frozen", {
                  order: item.chapterOrder, language: item.language,
                })}</span>
                {item.question}
              </span>
            </label>
            <details className={review ? "" : "pl-5"}>
              <summary className="cursor-pointer text-muted-foreground">{t("readerStudio.audition.excerpt")}</summary>
              <p className="mt-1 whitespace-pre-wrap break-words bg-muted/30 p-2">{item.excerpt}</p>
            </details>
          </li>
        ))}
      </ul>
      {!review && (
        <div className="flex flex-wrap items-center gap-2">
          <span>{t("readerStudio.audition.limit")}</span>
          <Select className="w-28" aria-label={t("readerStudio.audition.limit")} value={String(limit)} disabled={busy}
            options={auditionLimits.map((n) => ({ value: String(n), label: String(n) }))}
            onValueChange={(value) => setLimit(auditionLimits.find((n) => String(n) === value) ?? limit)} />
        </div>
      )}
      <p role="status" className="font-medium tabular-nums">
        {t("readerStudio.audition.rechallenge.budget", { total, limit, tokens: totalOutputLimit })}
      </p>
      {review ? (
        <>
          <p>{t("readerStudio.audition.rechallenge.notice")}</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setReview(false)}>
              {t("readerStudio.audition.rechallenge.edit")}
            </Button>
            <Button size="sm" disabled={busy || !total} onClick={() => send({
              confirmed: true, revision: board.revision, target: model.target, outputLimit: limit, totalOutputLimit,
              problems: selected.map((item) => item.id),
            })}>{t("readerStudio.audition.rechallenge.send")}</Button>
          </div>
        </>
      ) : (
        <Button size="sm" disabled={busy || !total} onClick={() => setReview(true)}>
          {t("readerStudio.audition.rechallenge.check")}
        </Button>
      )}
    </div>
  );
}

function Results({ run, entries, busy, open }: Pick<Props, "entries" | "busy" | "open"> & { run: RechallengeRun }) {
  const { t, i18n } = useTranslation("directorNext");
  return (
    <section className="space-y-1 bg-muted/30 p-3">
      <p className="break-words font-semibold">{modelLabel(run.target)} · {new Date(run.startedAt).toLocaleString(i18n.language)}</p>
      <p role="status">{t(`readerStudio.audition.rechallenge.status.${run.status}`)}</p>
      <ul className="divide-y divide-border/60">
        {run.items.map((item) => {
          const entry = entries.find((e) => e.id === item.attemptId && e.rechallengeId === run.id);
          const problem = entry ?? entries.find((e) => e.id === item.problemId);
          return (
            <li key={item.problemId} className="space-y-1 py-2">
              <p className="line-clamp-2 break-words">
                {t("readerStudio.audition.challenge.after", { order: item.chapterOrder })} · {problem?.question}
              </p>
              <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
                <span>{t(`readerStudio.audition.rechallenge.item.${item.state}`)}</span>
                {item.requests != null && <span>{t("readerStudio.audition.rechallenge.calls", { total: item.requests })}</span>}
                {item.tokens != null && <span>{t("readerStudio.audition.rechallenge.usage", { total: item.tokens })}</span>}
                {entry?.reviewDecision && <span className="font-medium text-foreground">
                  {t(`readerStudio.audition.rechallenge.${entry.reviewDecision}`)}
                </span>}
                {entry?.state === "drafted" && (
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => open(entry.id)}>
                    {t("readerStudio.audition.rechallenge.read")}
                  </Button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Panel({ novelId, entries, busy, open }: Props) {
  const { t } = useTranslation("directorNext");
  const client = useQueryClient();
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const key = ["model-auditions", novelId];
  const board = useQuery({
    queryKey: [...key, "rechallenge"], queryFn: () => getRechallengeBoard(novelId), retry: false,
  });
  const send = useMutation({
    mutationKey: ["rechallenge", novelId], retry: false,
    mutationFn: ({ request, signal }: { request: RechallengeRequest; signal: AbortSignal }) =>
      startRechallenge(novelId, request, signal),
    onSettled: () => client.invalidateQueries({ queryKey: key }),
  });
  const previous = board.data?.latest;
  const polling = send.isPending || previous?.status === "running";
  const progress = useQuery({
    queryKey: [...key, "rechallenge-progress"], queryFn: () => latestRechallenge(novelId),
    enabled: polling, refetchInterval: polling ? 1500 : false, retry: false,
  });
  useEffect(() => {
    if (!send.isPending && previous?.status === "running" && progress.data?.id === previous.id
      && progress.data.status !== "running") {
      void client.invalidateQueries({ queryKey: ["model-auditions", novelId] });
    }
  }, [client, novelId, previous, progress.data, send.isPending]);
  const latest = polling && progress.data && (!previous || progress.data.startedAt >= previous.startedAt)
    ? progress.data : previous;
  const last = send.isPending && latest?.id === previous?.id && previous?.status !== "running" ? undefined : latest;
  const cancelled = send.variables?.signal.aborted;
  const error = board.error ?? (polling ? progress.error : null) ?? (cancelled ? null : send.error);
  return (
    <div className="space-y-3">
      {error && <p role="alert" className="text-destructive">{presentErrorMessage(error)}</p>}
      {last && <Results run={last} entries={entries} busy={busy || polling} open={open} />}
      {send.isPending && !last && <p role="status">{t("readerStudio.audition.rechallenge.status.running")}</p>}
      {board.isPending && <p role="status">{t("readerStudio.audition.loading")}</p>}
      {send.isPending ? (
        <Button size="sm" variant="outline" onClick={() => controller.current?.abort()}>
          {t("readerStudio.audition.rechallenge.stop")}
        </Button>
      ) : (
        <Button size="sm" variant="ghost" disabled={board.isFetching} onClick={() => {
          send.reset();
          void client.invalidateQueries({ queryKey: key });
        }}>{t("readerStudio.audition.reload")}</Button>
      )}
      {board.data && !polling && !board.isError && (
        <PickProblems key={board.data.revision} board={board.data} busy={busy || board.isFetching}
          send={(request) => {
            controller.current = new AbortController();
            send.mutate({ request, signal: controller.current.signal });
          }} />
      )}
    </div>
  );
}

export function ModelRechallenge(props: Props) {
  const { t } = useTranslation("directorNext");
  const [expanded, setExpanded] = useState(false);
  return (
    <section className="space-y-2">
      <Button size="sm" variant="outline" aria-expanded={expanded} disabled={props.busy}
        onClick={() => setExpanded(!expanded)}>
        {t(expanded ? "readerStudio.audition.rechallenge.close" : "readerStudio.audition.rechallenge.title")}
      </Button>
      {expanded && <Panel {...props} open={(id) => { setExpanded(false); props.open(id); }} />}
    </section>
  );
}
