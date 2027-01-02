import { useState } from "react";
import {
  auditionBallots, auditionCurrencies, type AuditionBill, type AuditionCommand, type AuditionView,
} from "@ai-novel/shared/types/novel/modelAudition";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { useTranslation } from "@/i18n";

interface Props {
  view: AuditionView;
  busy: boolean;
  submit: (command: AuditionCommand) => void;
}

const field = "block w-full rounded-md border border-input bg-background p-2";

export function AuditionRecord({ view, busy, submit }: Props) {
  const { t } = useTranslation("directorNext");
  const { outcome, bill } = view;
  const [vote, setVote] = useState(outcome?.vote);
  const [reason, setReason] = useState(outcome?.reason ?? "");
  const [note, setNote] = useState(view.source.note);
  const [time, setTime] = useState(String(view.editingMinutes ?? ""));
  const [amount, setAmount] = useState(bill ? String(bill.micros / 1_000_000) : "");
  const [currency, setCurrency] = useState<AuditionBill["currency"]>(bill?.currency ?? "CNY");
  const minutes = time.trim() === "" ? null : Number(time);
  const micros = amount.trim() === "" ? null : Math.round(Number(amount) * 1_000_000);
  const valid = (minutes == null || (/^\d+$/.test(time.trim()) && minutes <= 100000))
    && (micros == null || (/^(?:\d+|\d*\.\d{1,6})$/.test(amount.trim()) && micros <= 1e12));
  const changed = vote !== outcome?.vote || reason.trim() !== (outcome?.reason ?? "") || note.trim() !== view.source.note
    || minutes !== (view.editingMinutes ?? null) || micros !== (bill?.micros ?? null) || (!!bill && currency !== bill.currency);
  return (
    <details>
      <summary className="cursor-pointer font-medium">{t("readerStudio.audition.record")}</summary>
      <fieldset className="mt-2 space-y-3" disabled={busy}>
        {outcome && (
          <>
            <Select aria-label={t("readerStudio.audition.yourChoice")} value={vote} disabled={busy}
              options={[
                ...auditionBallots.map((item) => ({ value: item, label: t(`readerStudio.audition.ballot.${item}`) })),
                { value: "withdrawn", label: t(outcome.vote === "withdrawn" ? "readerStudio.audition.withdrawn" : "readerStudio.audition.withdraw") },
              ]}
              onValueChange={(value) => setVote(value === "withdrawn" ? value : auditionBallots.find((v) => v === value))}
            />
            {vote !== outcome.vote && <p role="status">{t("readerStudio.audition.changedVote")}</p>}
            <label className="block">{t("readerStudio.audition.reason")}
              <textarea className={field} value={reason} maxLength={800} onChange={(e) => setReason(e.target.value)} />
            </label>
          </>
        )}
        <label className="block">{t("readerStudio.audition.note")}
          <textarea className={field} value={note} maxLength={800} onChange={(e) => setNote(e.target.value)} />
        </label>
        <p className="text-muted-foreground">{t("readerStudio.audition.optionalCost")}</p>
        <div className="flex flex-wrap items-end gap-3">
          <label className="min-w-36 flex-1">{t("readerStudio.audition.minutes")}
            <input className={field} inputMode="numeric" maxLength={6} value={time} onChange={(e) => setTime(e.target.value)} />
          </label>
          <label className="min-w-36 flex-1">{t("readerStudio.audition.amount")}
            <input className={field} inputMode="decimal" maxLength={14} value={amount} onChange={(e) => setAmount(e.target.value)} />
          </label>
          <div className="min-w-24">
            <Select value={currency} aria-label={t("readerStudio.audition.currency")} disabled={busy}
              options={auditionCurrencies.map((item) => ({ label: item, value: item }))}
              onValueChange={(value) => setCurrency(auditionCurrencies.find((item) => item === value) ?? currency)}
            />
          </div>
        </div>
        {!valid && <p role="alert" className="text-destructive">{t("readerStudio.audition.invalidAmount")}</p>}
        <Button size="sm" disabled={!changed || !valid} onClick={() => submit({
          action: "amend", id: view.id, version: view.version, note, editingMinutes: minutes,
          bill: micros == null ? null : { currency, micros },
          decision: vote ? { vote, reason } : undefined,
        })}>{t("readerStudio.audition.saveRecord")}</Button>
      </fieldset>
    </details>
  );
}

export function NewBrief({ view, busy, submit }: Props) {
  const { t } = useTranslation("directorNext");
  const [question, setQuestion] = useState(view.question);
  return (
    <details>
      <summary className="cursor-pointer font-medium">{t("readerStudio.audition.rework")}</summary>
      <div className="mt-2 space-y-2">
        <p>{t("readerStudio.audition.newBrief")}</p>
        <p className="text-muted-foreground">{t("readerStudio.audition.excludedRework")}</p>
        <textarea rows={4} className={field} maxLength={1600} value={question} disabled={busy}
          aria-label={t("readerStudio.audition.newLabel")} onChange={(e) => setQuestion(e.target.value)} />
        <Button size="sm" variant="outline" disabled={busy || !question.trim() || question.trim() === view.question}
          onClick={() => submit({ action: "rework", id: view.id, version: view.version, question: question.trim() })}>
          {t("readerStudio.audition.saveNew")}
        </Button>
      </div>
    </details>
  );
}
