import { useEffect, useState } from "react";
import { Loader2, Sparkles } from "lucide-react";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";

export function CandidateLoadingState({ description }: { description: string }) {
  useUiTranslation("chapterEditor");
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  useEffect(() => {
    setElapsedSeconds(0);
    const timer = window.setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <div role="status" aria-live="polite" className="space-y-4">
      <div className="space-y-2 rounded-xl bg-primary/[0.05] px-4 py-3.5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/12 text-primary">
              <Loader2 className="size-3.5 motion-safe:animate-spin" aria-hidden="true" />
            </span>
            <span className="truncate text-sm font-medium text-foreground">
              {uiI18n.t("generatingCandidatesTitle", { ns: "chapterEditor" })}
            </span>
          </div>
          {elapsedSeconds > 0 ? (
            <span className="shrink-0 rounded-full bg-background/80 px-2 py-0.5 text-[11px] font-medium tabular-nums text-muted-foreground">
              {uiI18n.t("generatingCandidatesElapsed", { ns: "chapterEditor", seconds: elapsedSeconds })}
            </span>
          ) : (
            <Sparkles className="size-3.5 shrink-0 text-primary/70 motion-safe:animate-pulse" aria-hidden="true" />
          )}
        </div>
        <p className="pl-8 text-xs leading-5 text-muted-foreground">{description}</p>
      </div>

      <div aria-hidden="true" className="space-y-3.5">
        <div className="space-y-2.5 rounded-xl bg-muted/30 p-4">
          <div className="h-3.5 w-28 rounded-md bg-muted-foreground/15 motion-safe:animate-pulse" />
          <div className="space-y-2 pt-1">
            <div className="h-2.5 w-full rounded bg-muted-foreground/10 motion-safe:animate-pulse" />
            <div className="h-2.5 w-11/12 rounded bg-muted-foreground/10 motion-safe:animate-pulse" />
            <div className="h-2.5 w-3/4 rounded bg-muted-foreground/10 motion-safe:animate-pulse" />
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <div className="h-8 w-20 rounded-md bg-muted/60 motion-safe:animate-pulse" />
          <div className="h-8 w-24 rounded-md bg-muted/45 motion-safe:animate-pulse" />
          <div className="h-8 w-20 rounded-md bg-muted/35 motion-safe:animate-pulse" />
        </div>

        <div className="space-y-2.5 rounded-xl bg-muted/25 p-4">
          <div className="h-3.5 w-24 rounded-md bg-muted-foreground/15 motion-safe:animate-pulse" />
          <div className="space-y-2 pt-0.5">
            <div className="h-2.5 w-10/12 rounded bg-muted-foreground/10 motion-safe:animate-pulse" />
            <div className="h-2.5 w-2/3 rounded bg-muted-foreground/10 motion-safe:animate-pulse" />
          </div>
        </div>
      </div>
    </div>
  );
}
