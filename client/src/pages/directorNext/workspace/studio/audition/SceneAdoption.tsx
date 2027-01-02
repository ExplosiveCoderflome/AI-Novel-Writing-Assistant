import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import type { AuditionAdoption, AuditionPassage, AuditionView } from "@ai-novel/shared/types/novel/modelAudition";
import { getAuditionPassage } from "@/api/novel/modelAudition";
import { Button } from "@/components/ui/button";
import { localizeMessage, presentErrorMessage, useTranslation } from "@/i18n";

interface Props {
  novelId: string;
  view: AuditionView;
  busy: boolean;
  adopt: (command: AuditionAdoption) => void;
  undo: () => void;
}

// Textarea selection offsets use LF, while the saved prose can contain CRLF.
function selectedProse(content: string, start: number, end: number) {
  let raw = 0;
  let from = 0;
  for (let offset = 0; offset < end; offset++) {
    if (offset === start) from = raw;
    raw += content.startsWith("\r\n", raw) ? 2 : 1;
  }
  return start === end ? "" : content.slice(from, raw);
}

function PassageComparison({ view, busy, adopt, passage }: Props & { passage: AuditionPassage }) {
  const { t } = useTranslation("directorNext");
  const [quote, setQuote] = useState("");
  const [candidate, setCandidate] = useState<"a" | "b" | undefined>(view.draft ? "a" : undefined);
  const [reviewed, setReviewed] = useState(false);
  const { chapterId, chapterOrder: order, targetHash, forkHash, content, changedExcerpt } = passage;
  const draft = view.draft?.text ?? (candidate && view.candidates?.[candidate === "a" ? 0 : 1]);
  const distinct = quote.trim() && content.indexOf(quote) === content.lastIndexOf(quote) && quote !== draft;
  return (
    <fieldset className="space-y-3" disabled={busy}>
      {changedExcerpt && (
        <div className="space-y-2 bg-muted/40 p-3">
          <p className="font-medium">{t("readerStudio.audition.changed")}</p>
          <p className="max-h-52 overflow-auto whitespace-pre-wrap break-words">{changedExcerpt}</p>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={reviewed} onChange={(event) => setReviewed(event.target.checked)} />
            {t("readerStudio.audition.reviewed")}
          </label>
        </div>
      )}
      <label className="block space-y-2">
        <span>{t("readerStudio.audition.selectRange", { order })}</span>
        <textarea readOnly value={content} rows={8}
          className="block w-full rounded-md border border-input bg-background p-3 leading-7"
          onSelect={({ currentTarget }) => {
            setQuote(selectedProse(content, currentTarget.selectionStart, currentTarget.selectionEnd));
          }} />
      </label>
      {!view.draft && (
        <>
          <p>{t("readerStudio.audition.selectDraft")}</p>
          <div className="flex flex-wrap gap-2">
            {(["a", "b"] as const).map((option) => (
              <Button key={option} size="sm" variant={candidate === option ? "secondary" : "outline"}
                aria-pressed={candidate === option} onClick={() => setCandidate(option)}>
                {t(`readerStudio.audition.${option}`)}
              </Button>
            ))}
          </div>
        </>
      )}
      {quote && !distinct && <p role="alert">{localizeMessage({ key: "serviceErrors:auditionQuote" })}</p>}
      {distinct && draft && candidate && (
        <>
          <p className="font-semibold">{t("readerStudio.audition.before")}</p>
          <p className="whitespace-pre-wrap break-words bg-muted/40 p-3">{quote}</p>
          <p className="font-semibold">{t("readerStudio.audition.after")}</p>
          <p className="whitespace-pre-wrap break-words bg-primary/5 p-3">{draft}</p>
          <Button size="sm" disabled={!!changedExcerpt && !reviewed}
            onClick={() => adopt({
              action: "adopt", id: view.id, version: view.version, confirmed: true, candidate,
              chapterId, forkHash, targetHash, quote, reviewedChangedFork: reviewed,
            })}>{t("readerStudio.audition.confirm", { order })}</Button>
        </>
      )}
    </fieldset>
  );
}

export function SceneAdoption(props: Props) {
  const { novelId, view, busy, undo } = props;
  const { t } = useTranslation("directorNext");
  const passage = useMutation({
    mutationFn: () => getAuditionPassage(novelId, view.id),
    retry: false,
  });
  const { adoption } = view;
  return (
    <div className="space-y-3">
      {adoption && (
        <p role="status">{t(view.draft && adoption.state === "undone" ? "readerStudio.audition.challenge.undone" : `readerStudio.audition.${adoption.state}`, {
          candidate: view.draft ? t("readerStudio.audition.challenge.draft") : t(`readerStudio.audition.${adoption.candidate}`), order: view.chapterOrder + 1,
        })}</p>
      )}
      {adoption?.receipt && (
        <Button size="sm" variant="outline" disabled={busy} onClick={undo}>{t("readerStudio.audition.undo")}</Button>
      )}
      {(!adoption || adoption.state === "undone") && (
        <>
          {passage.error && <p role="alert">{presentErrorMessage(passage.error)}</p>}
          {passage.data && <PassageComparison {...props} passage={passage.data} />}
          <Button size="sm" variant="outline" disabled={busy || passage.isPending}
            onClick={() => passage.data ? passage.reset() : passage.mutate()}>
            {t(passage.data ? "readerStudio.audition.close" : "readerStudio.audition.compare")}
          </Button>
        </>
      )}
    </div>
  );
}
