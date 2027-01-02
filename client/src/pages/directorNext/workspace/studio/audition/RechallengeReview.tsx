import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { AuditionCommand, AuditionView } from "@ai-novel/shared/types/novel/modelAudition";
import { getModelAudition } from "@/api/novel/modelAudition";
import { Button } from "@/components/ui/button";
import { presentErrorMessage, useTranslation } from "@/i18n";

function EarlierScenes({ novelId, id }: { novelId: string; id: string }) {
  const { t } = useTranslation("directorNext");
  const [show, setShow] = useState(false);
  const original = useQuery({
    queryKey: ["model-auditions", novelId, id], queryFn: () => getModelAudition(novelId, id),
    enabled: show, retry: false,
  });
  return (
    <>
      <Button size="sm" variant="outline" aria-expanded={show} onClick={() => setShow(!show)}>
        {t(show ? "readerStudio.audition.rechallenge.hide" : "readerStudio.audition.rechallenge.compare")}
      </Button>
      {show && original.isPending && <p role="status">{t("readerStudio.audition.loading")}</p>}
      {show && original.error && <p role="alert">{presentErrorMessage(original.error)}</p>}
      {show && !original.error && original.data?.state === "revealed" && original.data.candidates?.map((scene, index) => (
        <article key={index} className="space-y-1 py-1">
          <h4 className="font-semibold">{t("readerStudio.audition.rechallenge.earlier", { number: index + 1 })}</h4>
          <p className="whitespace-pre-wrap break-words text-base leading-8">{scene}</p>
        </article>
      ))}
    </>
  );
}

export function RechallengeReview({ novelId, view, previous, busy, submit }: {
  novelId: string;
  view: AuditionView;
  previous?: string;
  busy: boolean;
  submit: (command: AuditionCommand) => void;
}) {
  const { t } = useTranslation("directorNext");
  return (
    <div className="space-y-2">
      {previous && <EarlierScenes novelId={novelId} id={previous} />}
      <p className="text-muted-foreground">{t("readerStudio.audition.rechallenge.feedback")}</p>
      <div className="flex flex-wrap gap-2">
        {(["prefer", "keep", "undecided"] as const).map((decision) => (
          <Button key={decision} size="sm" disabled={busy} aria-pressed={view.reviewDecision === decision}
            variant={view.reviewDecision === decision ? "default" : "outline"}
            onClick={() => submit({ action: "review_rechallenge", id: view.id, version: view.version, decision })}>
            {t(`readerStudio.audition.rechallenge.${decision}`)}
          </Button>
        ))}
      </div>
    </div>
  );
}
