import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { historyReviewLimit } from "@ai-novel/shared/types/novel/authorPersonalization";
import { listTrialBooks, previewTrialChoices, reviewTrialChoices } from "@/api/authorMemory";
import { queryKeys } from "@/api/queryKeys";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { presentErrorMessage, useTranslation } from "@/i18n";

function HistoryPreview({ novelId, busy }: { novelId: string; busy: (next: boolean) => void }) {
  const { t } = useTranslation("settingsPages");
  const client = useQueryClient();
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const preview = useMutation({ mutationFn: () => previewTrialChoices(novelId), retry: false, gcTime: 0 });
  const current = preview.data;
  const review = useMutation({
    mutationFn: async (signal: AbortSignal) => {
      if (!current || current.state !== "ready") throw new Error(t("authorMemory.learning.error"));
      return reviewTrialChoices(novelId, { revision: current.revision, confirmed: true, limit: historyReviewLimit }, signal);
    },
    retry: false, gcTime: 0,
    onSuccess: () => client.invalidateQueries({ queryKey: queryKeys.memoryObservations }),
    onSettled: () => busy(false),
  });
  const error = preview.error ?? review.error;
  return (
    <div className="space-y-2">
      {!review.isPending && <Button variant="outline" size="sm" disabled={preview.isPending}
        onClick={() => { review.reset(); preview.mutate(); }}>
        {t("authorMemory.learning.preview")}
      </Button>}
      {error && <p role="alert" className="text-destructive">
        {review.variables?.aborted ? t("authorMemory.learning.stopped") : presentErrorMessage(error)}
      </p>}
      {current && current.state !== "ready" && <p role="status">{t(`authorMemory.learning.${current.state}`)}</p>}
      {current?.state === "ready" && current.planner && review.isIdle && (
        <>
          <p>{t("authorMemory.learning.sendNote", {
            model: current.planner.provider + " / " + current.planner.model, limit: historyReviewLimit,
          })}</p>
          <ol className="max-h-72 divide-y divide-border/60 overflow-y-auto bg-muted/30 px-3">
            {current.pairs.map((pair, index) => (
              <li key={index} className="space-y-1 break-words py-3">
                <strong>{t(`authorMemory.learning.${pair.source}`, { order: pair.chapterOrder })}</strong>
                <p className="whitespace-pre-wrap text-muted-foreground">{t("authorMemory.learning.before")} · {pair.beforeText}</p>
                <p className="whitespace-pre-wrap">{t("authorMemory.learning.after")} · {pair.afterText}</p>
              </li>
            ))}
          </ol>
          <Button size="sm" onClick={() => {
            busy(true);
            controller.current = new AbortController();
            review.mutate(controller.current.signal);
          }}>{t("authorMemory.learning.analyze")}</Button>
        </>
      )}
      {review.isPending && <Button size="sm" variant="outline" onClick={() => controller.current?.abort()}>
        {t("authorMemory.learning.stop")}
      </Button>}
      {review.data && <p role="status">
        {review.data.count ? t("authorMemory.learning.done", { total: review.data.count }) : t("authorMemory.learning.abstain")}
        {" "}{review.data.tokens != null && t("authorMemory.learning.tokens", { total: review.data.tokens })}
      </p>}
    </div>
  );
}

export function HistoryLearning() {
  const { t } = useTranslation("settingsPages");
  const [open, setOpen] = useState(false);
  const [book, setBook] = useState("");
  const [busy, setBusy] = useState(false);
  const books = useQuery({ queryKey: ["author-memory-trial-books"], queryFn: listTrialBooks, retry: false, gcTime: 0 });
  const selected = book || (books.data?.length === 1 ? books.data[0].id : "");
  return (
    <div className="space-y-2 pt-1 text-sm leading-6">
      {!!books.data?.length && !open && <p className="text-xs text-muted-foreground">
        {t("authorMemory.learning.available", { total: books.data.length })}
      </p>}
      <Button variant="ghost" size="sm" className="px-0 text-primary" disabled={busy}
        aria-expanded={open} onClick={() => setOpen(!open)}>{t("authorMemory.learning.history")}</Button>
      {open && (books.error ? <div role="alert">{presentErrorMessage(books.error)}
        <Button size="sm" variant="ghost" onClick={() => void books.refetch()}>{t("authorMemory.learning.refresh")}</Button>
      </div>
        : !books.data ? <p role="status">{t("authorMemory.loading")}</p>
        : !books.data.length ? <p>{t("authorMemory.learning.none")}</p>
        : <>
          <p className="text-muted-foreground">{t("authorMemory.learning.local")}</p>
          <Select value={selected} disabled={busy} aria-label={t("authorMemory.learning.bookPrompt")}
            options={[{ value: "", label: t("authorMemory.learning.bookPrompt") },
              ...books.data.map((item) => ({ value: item.id, label: item.title }))]} onValueChange={setBook} />
          {selected && <HistoryPreview key={selected} novelId={selected} busy={setBusy} />}
        </>)}
    </div>
  );
}
