import { useRef, useState } from "react";
import type { AuditionCommand, AuditionEntry, AuditionView } from "@ai-novel/shared/types/novel/modelAudition";
import { Button } from "@/components/ui/button";
import { useTranslation } from "@/i18n";
import { LaterClues, type ChosenClue, type ClueChapter } from "./LaterClues";
import { RechallengeReview } from "./RechallengeReview";
import { ReceiptLine } from "./BlindScenes";

interface Navigation {
  entries: AuditionEntry[];
  busy: boolean;
  open: (id: string) => void;
}

export function OpenProblems({ entries, busy, open }: Navigation) {
  const { t } = useTranslation("directorNext");
  const problems = entries.filter((item) => item.revisit && !item.challengeOf
    && item.state !== "running" && item.state !== "blind");
  if (!problems.length) return null;
  return (
    <details>
      <summary className="cursor-pointer font-medium">
        {t("readerStudio.audition.challenge.list", { total: problems.length })}
      </summary>
      <ul className="mt-1 max-h-56 divide-y divide-border/60 overflow-y-auto">
        {problems.map((item) => (
          <li key={item.id}>
            <button type="button" disabled={busy} onClick={() => open(item.id)}
              className="w-full rounded-sm px-1 py-2 text-left hover:bg-muted focus-visible:outline-primary disabled:opacity-60">
              <span className="text-xs text-muted-foreground">
                {t("readerStudio.audition.challenge.after", { order: item.chapterOrder })}
              </span>
              <span className="line-clamp-2 break-words">{item.question}</span>
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}

interface Props extends Navigation {
  novelId: string;
  chapters: readonly ClueChapter[];
  view: AuditionView;
  submit: (command: AuditionCommand) => void;
}

function ChallengeBrief({ view, submit, busy, novelId, chapters, entries }: Omit<Props, "open">) {
  const { t } = useTranslation("directorNext");
  const [guidance, setGuidance] = useState("");
  const [avoid, setAvoid] = useState("");
  const brief = useRef<HTMLDetailsElement>(null);
  const [selected, setSelected] = useState<ChosenClue>();
  const outOfScope = !!selected && !chapters.some((ch) => ch.id === selected.ref.chapterId && ch.order === selected.order);
  const combined = [guidance.trim(), selected?.text.trim()].filter(Boolean).join("\n");
  const invalid = outOfScope || (!!selected && !selected.text.trim()) || combined.length > 1600 || avoid.trim().length > 2400;
  const rejected = view.source.selection?.routes.filter((route) => route.decision === "rejected") ?? [];
  const reason = view.outcome?.vote === "neither" ? view.outcome.reason : "";
  const material = [
    ...rejected.map((route) => ({ label: route.label, text: route.summary.trim() || route.label })),
    ...(reason ? [{ label: t("readerStudio.audition.ballot.neither"), text: reason }] : []),
  ];
  const field = "mt-1 block w-full rounded-md border border-input bg-background p-2";
  return (
    <>
      {!selected && chapters.length > 0 && (
        <LaterClues novelId={novelId} trialId={view.id} chapters={chapters} busy={busy}
          previous={entries.find((item) => item.id === view.id)?.lastClueCheck} choose={(clue) => {
            setSelected(clue);
            if (brief.current) brief.current.open = true;
          }} />
      )}
      <details ref={brief}>
        <summary className="cursor-pointer font-semibold text-primary">{t("readerStudio.audition.challenge.new")}</summary>
        <fieldset className="mt-2 space-y-3" disabled={busy}>
          <p className="text-muted-foreground">{t("readerStudio.audition.challenge.help")}</p>
          <label className="block">{t("readerStudio.audition.challenge.goal")}
            <textarea className={field} rows={2} maxLength={1600} value={guidance}
              onChange={(event) => setGuidance(event.target.value)} />
          </label>
          {selected && (
            <div className="space-y-2">
              {outOfScope ? <p role="alert">{t("readerStudio.audition.clues.changed")}</p> : (
                <label className="block">{t("readerStudio.audition.clues.edit", { order: selected.order })}
                  <textarea className={field} rows={3} value={selected.text}
                    onChange={(event) => setSelected({ ...selected, text: event.target.value })} />
                </label>
              )}
              <Button size="sm" variant="outline" disabled={busy} onClick={() => setSelected(undefined)}>
                {t("readerStudio.audition.clues.remove")}
              </Button>
            </div>
          )}
          {combined.length > 1600 && <p role="alert" className="text-destructive">{t("readerStudio.audition.clues.long")}</p>}
          {material.length > 0 && (
            <details>
              <summary className="cursor-pointer">{t("readerStudio.audition.challenge.material")}</summary>
              <ul className="divide-y divide-border/60">
                {material.map(({ label, text }, index) => (
                  <li key={index} className="space-y-1 py-2">
                    <p className="break-words font-medium">{label}</p>
                    <p className="max-h-36 overflow-y-auto whitespace-pre-wrap break-words">{text}</p>
                    <Button size="sm" variant="outline" disabled={busy || !text.trim() || avoid.includes(text)}
                      onClick={() => setAvoid([avoid, text].filter(Boolean).join("\n"))}>
                      {t("readerStudio.audition.challenge.copy")}
                    </Button>
                  </li>
                ))}
              </ul>
            </details>
          )}
          <label className="block">{t("readerStudio.audition.challenge.avoid")}
            <textarea className={field} rows={3} value={avoid} onChange={(event) => setAvoid(event.target.value)} />
          </label>
          {avoid.trim().length > 2400 && <p role="alert" className="text-destructive">{t("readerStudio.audition.challenge.tooLong")}</p>}
          <Button size="sm" disabled={busy || invalid}
            onClick={() => submit({
              action: "challenge", id: view.id, version: view.version, guidance: combined, avoid: avoid.trim(), clue: selected?.ref,
            })}>
            {t("readerStudio.audition.challenge.prepare")}
          </Button>
        </fieldset>
      </details>
    </>
  );
}

export function SceneChallenges({ view, entries, open, submit, busy, novelId, chapters }: Props) {
  const { t, i18n } = useTranslation("directorNext");
  if (view.state === "blind" || view.state === "running") return null;
  if (view.challengeOf) {
    const original = entries.find((row) => row.id === view.challengeOf);
    return (
      <div className="space-y-2">
        <p className="text-muted-foreground">{t("readerStudio.audition.challenge.excluded")}</p>
        {view.clueChapterOrder && <p>{t("readerStudio.audition.clues.from", { order: view.clueChapterOrder })}</p>}
        {view.guidance && <p className="whitespace-pre-wrap break-words"><strong>{t("readerStudio.audition.challenge.goal")}</strong>{"\n"}{view.guidance}</p>}
        {view.avoid && <p className="whitespace-pre-wrap break-words"><strong>{t("readerStudio.audition.challenge.avoid")}</strong>{"\n"}{view.avoid}</p>}
        {view.draft && (
          <article className="space-y-2 bg-muted/30 p-3">
            <h4 className="font-semibold">{t("readerStudio.audition.challenge.draft")}</h4>
            <p className="whitespace-pre-wrap break-words text-base leading-8">{view.draft.text}</p>
            <ReceiptLine receipt={view.draft.receipt} />
          </article>
        )}
        {view.rechallengeId && view.draft && (
          <RechallengeReview key={view.id} novelId={novelId} view={view} busy={busy} submit={submit}
            previous={original?.state === "revealed" ? original.id : undefined} />
        )}
        {original && (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => open(original.id)}>
            {t("readerStudio.audition.challenge.back")}
          </Button>
        )}
      </div>
    );
  }
  const past = entries.filter((item) => item.challengeOf === view.id);
  if (!view.revisit && !view.resolved && !past.length) return null;
  return (
    <section className="space-y-2 border-t border-border/60 pt-3">
      {view.resolved && <p role="status">{t("readerStudio.audition.challenge.resolved")}</p>}
      {view.revisit && <ChallengeBrief view={view} busy={busy} submit={submit} novelId={novelId} chapters={chapters} entries={entries} />}
      {past.length > 0 && (
        <details>
          <summary className="cursor-pointer">{t("readerStudio.audition.challenge.attempts", { total: past.length })}</summary>
          <ul className="divide-y divide-border/60">
            {past.map((row) => (
              <li key={row.id}>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => open(row.id)}>
                  {new Date(row.createdAt).toLocaleString(i18n.language)} · {t(`readerStudio.audition.state.${row.state}`)}
                </Button>
              </li>
            ))}
          </ul>
        </details>
      )}
      {view.revisit && (
        <Button variant="outline" size="sm" disabled={busy}
          onClick={() => submit({ action: "resolve", id: view.id, version: view.version })}>
          {t("readerStudio.audition.challenge.resolve")}
        </Button>
      )}
    </section>
  );
}
