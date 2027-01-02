import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { HistoryLearning } from "./HistoryLearning";
import { Sparkles } from "lucide-react";
import { inferPersonalMemoryKind, type LearnedObservation, type LearningDecision } from "@ai-novel/shared/types/novel/authorPersonalization";
import { decideMemoryObservation, listMemoryObservations } from "@/api/authorMemory";
import { queryKeys } from "@/api/queryKeys";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { presentErrorMessage, useTranslation } from "@/i18n";

function Observation({ item, autoUse }: { item: LearnedObservation; autoUse: boolean }) {
  const { t } = useTranslation("settingsPages");
  const client = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(item.ruleStatement);
  const review = useMutation({
    mutationFn: decideMemoryObservation, retry: false,
    onSuccess: async (_, choice) => {
      const key = choice.action === "dismiss" ? "dismissed" : choice.scope === "book" ? "savedHere"
        : autoUse ? "savedAuto" : "savedManual";
      toast.success(t(`authorMemory.learning.${key}`, { title: item.novelTitle }));
      client.setQueryData<LearnedObservation[]>(queryKeys.memoryObservations, (rows) => rows?.filter((row) => row.id !== item.id));
      await Promise.all([
        client.invalidateQueries({ queryKey: queryKeys.authorMemory }),
        client.invalidateQueries({ queryKey: ["novel-v1-preferences", item.novelId] }),
      ]);
    },
  });
  const decide = (choice: "book" | "author_long_term" | "dismiss") => {
    const identity = { id: item.id, novelId: item.novelId };
    const input: LearningDecision = choice === "dismiss"
      ? { ...identity, action: "dismiss" }
      : { ...identity, action: "confirm", scope: choice, statement: draft.trim() };
    review.mutate(input);
  };
  const disabled = review.isPending || !draft.trim();
  return (
    <li className="space-y-2 py-3">
      <p className="break-words text-xs leading-5 text-muted-foreground">
        {t(`authorMemory.kinds.${inferPersonalMemoryKind(item)}`)} · {item.novelTitle}
      </p>
      {editing ? (
        <textarea autoFocus aria-label={t("authorMemory.learning.correct")} rows={3} maxLength={600}
          disabled={review.isPending} value={draft} onChange={(e) => setDraft(e.target.value)}
          className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm leading-6" />
      ) : <p className="break-words text-sm font-medium leading-6">{item.ruleStatement}</p>}
      <ul className="flex flex-wrap gap-x-3 text-xs leading-5 text-muted-foreground">
        {item.evidence.map(({ source, chapterOrder }, index) => (
          <li key={index}>{t(`authorMemory.learning.${source}`, { order: chapterOrder })}</li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-1">
        <Button size="sm" disabled={disabled} onClick={() => decide("book")}>{t("authorMemory.learning.book")}</Button>
        <Button size="sm" variant="outline" disabled={disabled} onClick={() => decide("author_long_term")}>
          {t("authorMemory.learning.personal")}
        </Button>
        <Button size="sm" variant="ghost" disabled={review.isPending} onClick={() => {
          setDraft(item.ruleStatement);
          setEditing(!editing);
        }}>{editing ? t("authorMemory.cancelAction") : t("authorMemory.learning.correct")}</Button>
        <Button size="sm" variant="ghost" disabled={review.isPending} onClick={() => decide("dismiss")}>
          {t("authorMemory.learning.dismiss")}
        </Button>
      </div>
      {review.error && <p role="alert" className="text-sm text-destructive">{presentErrorMessage(review.error)}</p>}
    </li>
  );
}

export function MemoryObservations({ autoUse }: { autoUse: boolean }) {
  const { t } = useTranslation("settingsPages");
  const [expanded, setExpanded] = useState(false);
  const query = useQuery({ queryKey: queryKeys.memoryObservations, queryFn: listMemoryObservations, retry: false });
  const items = query.data ?? [];
  return (
    <section className="space-y-1.5" aria-label={t("authorMemory.learning.title")}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <Sparkles className="size-4 text-primary" aria-hidden />
          {t("authorMemory.learning.title")}
        </h2>
        <Button variant="ghost" size="sm" disabled={query.isFetching} onClick={() => void query.refetch()}>
          {t("authorMemory.learning.refresh")}
        </Button>
      </div>
      {query.isPending ? <p role="status" className="text-sm">{t("authorMemory.loading")}</p>
        : query.error ? <p role="alert" className="text-sm text-destructive">{t("authorMemory.learning.error")}</p>
        : !items.length ? <p className="text-sm leading-6 text-muted-foreground">{t("authorMemory.learning.empty")}</p>
        : <>
          <p className="text-xs leading-5 text-muted-foreground">
            {t("authorMemory.learning.pending")} {autoUse ? t("authorMemory.learning.on") : t("authorMemory.learning.off")}
          </p>
          <ul className="divide-y divide-border/50">
            {items.slice(0, expanded ? items.length : 2).map((item) =>
              <Observation key={item.id} item={item} autoUse={autoUse} />)}
          </ul>
          {items.length > 2 && !expanded && <Button variant="ghost" size="sm" onClick={() => setExpanded(true)}>
            {t("authorMemory.learning.more", { total: items.length - 2 })}
          </Button>}
        </>}
      <HistoryLearning />
    </section>
  );
}
