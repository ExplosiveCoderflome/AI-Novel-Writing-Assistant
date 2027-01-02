import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AuditionEntry } from "@ai-novel/shared/types/novel/modelAudition";
import { clueOutputLimit, type ClueReference, type ScanClue } from "@ai-novel/shared/types/novel/laterClues";
import { previewLaterClues, scanLaterClues } from "@/api/novel/modelAudition";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { presentErrorMessage, useTranslation } from "@/i18n";
import { useSettingsModal } from "@/pages/settings/settingsModalState";
import { modelLabel } from "./ModelRecommendations";

export type ClueChapter = { id: string; order: number };
export type ChosenClue = { ref: ClueReference; order: number; text: string };

interface Props {
  novelId: string;
  trialId: string;
  previous?: AuditionEntry["lastClueCheck"];
  chapters: readonly ClueChapter[];
  busy: boolean;
  choose: (clue: ChosenClue) => void;
}

export function LaterClues({ novelId, trialId, chapters, busy, choose, previous }: Props) {
  const { t } = useTranslation("directorNext");
  const { openSettings } = useSettingsModal();
  const client = useQueryClient();
  const [scope, setScope] = useState<{ chapterId: string; part: number }>();
  const active = chapters.find((ch) => ch.id === scope?.chapterId);
  const latest = chapters[chapters.length - 1];
  const queryKey = ["model-auditions", novelId, "clues", trialId, scope?.chapterId, scope?.part];
  const preview = useQuery({
    queryKey,
    enabled: !!active,
    queryFn: () => previewLaterClues(novelId, trialId, scope!),
    retry: false,
    gcTime: 0,
    refetchInterval: (query) => query.state.data?.busy ? 4000 : false,
  });
  const scan = useMutation({
    mutationFn: (request: ScanClue) => scanLaterClues(novelId, trialId, request),
    retry: false,
    onSuccess: () => client.invalidateQueries({ queryKey: ["model-auditions", novelId], exact: true }),
    onSettled: (_data, _error, request) => client.invalidateQueries({
      queryKey: ["model-auditions", novelId, "clues", trialId, request.chapterId, request.part],
    }),
  });
  if (!latest) return null;
  const disabled = busy || scan.isPending;
  const data = preview.data;
  const change = (chapterId: string, part: number) => {
    scan.reset();
    setScope({ chapterId, part });
  };
  if (!active || !scope) {
    return (
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" disabled={disabled} onClick={() => change(latest.id, 0)}>
          {t("readerStudio.audition.clues.open", { order: latest.order })}
        </Button>
        {previous && chapters.some((ch) => ch.id === previous.chapterId && ch.order === previous.order) && (
          <Button variant="ghost" size="sm" disabled={disabled} onClick={() => change(previous.chapterId, previous.part)}>
            {t("readerStudio.audition.clues.reopen", { order: previous.order, part: previous.part + 1 })}
          </Button>
        )}
      </div>
    );
  }
  return (
    <section className="space-y-3 border-t border-border/60 pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="font-semibold">{t("readerStudio.audition.clues.title")}</h4>
        <Button size="sm" variant="ghost" disabled={disabled} onClick={() => setScope(undefined)}>
          {t("readerStudio.audition.clues.close")}
        </Button>
      </div>
      <Select aria-label={t("readerStudio.audition.clues.chapter")} disabled={disabled} value={active.id}
        onValueChange={(id) => change(id, 0)}
        options={[...chapters].reverse().map((item) => ({
          value: item.id, label: t("readerStudio.audition.clues.source", { order: item.order }),
        }))} />
      {scope.part > 0 && !data && (
        <Button size="sm" variant="outline" onClick={() => change(active.id, 0)}>{t("readerStudio.audition.clues.first")}</Button>
      )}
      {preview.isPending && <p role="status">{t("readerStudio.audition.loading")}</p>}
      {preview.error || (data && data.chapterOrder !== active.order) ? (
        <p role="alert" className="text-destructive">
          {preview.error ? presentErrorMessage(preview.error) : t("readerStudio.audition.clues.changed")}
          <Button size="sm" variant="ghost" onClick={() => void preview.refetch()}>{t("readerStudio.audition.reload")}</Button>
        </p>
      ) : data && (
        <>
          {data.parts > 1 && (
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="outline" disabled={disabled || !data.part}
                onClick={() => change(active.id, data.part - 1)}>{t("readerStudio.audition.clues.prev")}</Button>
              <span>{t("readerStudio.audition.clues.part", { current: data.part + 1, total: data.parts })}</span>
              <Button size="sm" variant="outline" disabled={disabled || data.part + 1 >= data.parts}
                onClick={() => change(active.id, data.part + 1)}>{t("readerStudio.audition.clues.next")}</Button>
            </div>
          )}
          <div className="max-h-52 overflow-y-auto whitespace-pre-wrap break-words bg-muted/30 p-3 leading-7" tabIndex={0}>
            {data.passage}
          </div>
          {scan.error && <p className="text-destructive" role="alert">{presentErrorMessage(scan.error)}</p>}
          {data.clues ? (
            data.clues.length ? (
              <div className="space-y-2">
                <p className="text-muted-foreground">{t("readerStudio.audition.clues.caution")}</p>
                {data.clues.map((clue, index) => (
                  <article className="space-y-2 border-t border-border/60 pt-2" key={clue.quote}>
                    <h5 className="font-medium">{t("readerStudio.audition.clues.quote", { order: active.order })}</h5>
                    <blockquote className="whitespace-pre-wrap break-words text-base leading-7">{clue.quote}</blockquote>
                    <p className="break-words">{clue.connection}</p>
                    <p className="break-words font-medium">{clue.suggestion}</p>
                    <Button size="sm" variant="outline" disabled={disabled || preview.isFetching} onClick={() => choose({
                      ref: { ...scope, revision: data.revision, index }, order: active.order, text: clue.suggestion,
                    })}>{t("readerStudio.audition.clues.use")}</Button>
                  </article>
                ))}
              </div>
            ) : <p role="status">{t("readerStudio.audition.clues.none")}</p>
          ) : scan.isPending || data.busy ? (
            <p role="status">{t("readerStudio.audition.clues.pending")}</p>
          ) : data.planner ? (
            <>
              <p className="break-words">{t("readerStudio.audition.clues.disclosure", {
                model: modelLabel(data.planner), limit: clueOutputLimit,
              })}</p>
              <Button size="sm" disabled={disabled || preview.isFetching} onClick={() => scan.mutate({
                ...scope, revision: data.revision, confirmed: true,
              })}>{t("readerStudio.audition.clues.confirm")}</Button>
            </>
          ) : (
            <Button size="sm" variant="outline" onClick={() => openSettings({ tab: "routing", taskType: "planner" })}>
              {t("readerStudio.audition.recommendation.configure")}
            </Button>
          )}
        </>
      )}
    </section>
  );
}
