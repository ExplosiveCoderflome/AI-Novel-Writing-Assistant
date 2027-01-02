import { useState } from "react";
import { auditionBallots, type AuditionView, type AuditionVote, type AuditionReceipt } from "@ai-novel/shared/types/novel/modelAudition";
import { Button } from "@/components/ui/button";
import { useTranslation } from "@/i18n";

export function ReceiptLine({ receipt }: { receipt: AuditionReceipt }) {
  const { t } = useTranslation("directorNext");
  const target = receipt.actual ?? receipt.target;
  return (
    <p className="break-words text-xs leading-5 text-muted-foreground tabular-nums">
      {receipt.actual ? t("readerStudio.audition.actual") : t("readerStudio.audition.requested")}
      {" "}{target.provider} / {target.model} · {t(`readerStudio.audition.receipt.${receipt.status}`)}
      {" · "}{t("readerStudio.audition.attempts", { attempts: receipt.attempts, ms: receipt.elapsedMs })}
      {" · "}{receipt.tokens ? t("readerStudio.audition.tokens", receipt.tokens) : t("readerStudio.audition.unknownUsage")}
      {" · "}{t("readerStudio.audition.unknownPrice")}
    </p>
  );
}

export function BlindScenes({ view, busy, onVote }: {
  view: AuditionView;
  busy: boolean;
  onVote: (vote: AuditionVote, reason: string) => void;
}) {
  const { t } = useTranslation("directorNext");
  const [reason, setReason] = useState("");
  const [choice, setChoice] = useState<AuditionVote>();
  const result = view.outcome;
  return (
    <div className="space-y-4">
      {!result && <p>{t("readerStudio.audition.blindHint")}</p>}
      {view.candidates?.map((text, index) => {
        const reading = result?.readings?.[index];
        return (
          <article key={index} className="space-y-2 border-t border-border/60 pt-3">
            <h4 className="font-semibold">{t(index ? "readerStudio.audition.b" : "readerStudio.audition.a")}</h4>
            <p className="whitespace-pre-wrap break-words text-base leading-8">{text}</p>
            {result && <ReceiptLine receipt={result.writers[index]} />}
            {reading && (
              <div className="space-y-1 bg-muted/40 p-3">
                <p className="font-medium">{t("readerStudio.audition.reading")}</p>
                {reading.quote && <><q>{reading.quote}</q><p>{reading.observation}</p></>}
                <ReceiptLine receipt={reading.receipt} />
              </div>
            )}
          </article>
        );
      })}
      {result ? (
        <div className="space-y-1">
          <p className="font-medium">{t("readerStudio.audition.yourChoice")} {result.vote === "withdrawn" ? t("readerStudio.audition.withdrawn") : t(`readerStudio.audition.ballot.${result.vote}`)}</p>
          {result.reason && <p className="whitespace-pre-wrap break-words">{result.reason}</p>}
          <p className="text-muted-foreground">{t("readerStudio.audition.unchanged")}</p>
        </div>
      ) : (
        <fieldset className="space-y-3" disabled={busy}>
          <legend className="font-medium">{t("readerStudio.audition.yourChoice")}</legend>
          <div className="flex flex-wrap gap-2">
            {auditionBallots.map((item) => (
              <Button key={item} type="button" variant={choice === item ? "secondary" : "outline"} size="sm"
                aria-pressed={choice === item} onClick={() => setChoice(item)}>
                {t(`readerStudio.audition.ballot.${item}`)}
              </Button>
            ))}
          </div>
          <textarea className="min-h-16 w-full rounded-md border border-input bg-background p-2"
            aria-label={t("readerStudio.audition.reason")} placeholder={t("readerStudio.audition.reason")}
            maxLength={800} value={reason} onChange={(event) => setReason(event.target.value)} />
          <Button size="sm" disabled={!choice || busy} onClick={() => choice && onVote(choice, reason)}>
            {t("readerStudio.audition.reveal")}
          </Button>
        </fieldset>
      )}
    </div>
  );
}
