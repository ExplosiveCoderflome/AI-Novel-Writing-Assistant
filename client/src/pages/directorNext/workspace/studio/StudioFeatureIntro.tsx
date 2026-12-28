import type { LucideIcon } from "lucide-react";
import { Loader2 } from "lucide-react";

export interface StudioFeatureIntroProps {
  icon: LucideIcon;
  title: string;
  summary: string;
  running?: boolean;
  runningHint?: string;
  sections: {
    purposeTitle: string;
    purposeItems: readonly string[];
    benefitsTitle: string;
    benefitsItems: readonly string[];
    workflowTitle: string;
    workflowSteps: readonly string[];
  };
  footnote?: string;
}

/**
 * Quiet, borderless editorial introduction shown below a studio command bar
 * before results exist (or while the first run is executing), replacing empty canvas
 * with clear author-facing guidance on purpose, benefits, and expected outputs.
 */
export function StudioFeatureIntro({
  icon: Icon,
  title,
  summary,
  running = false,
  runningHint,
  sections,
  footnote,
}: StudioFeatureIntroProps) {
  return (
    <section className="space-y-5 rounded-xl bg-muted/25 px-5 py-6 sm:px-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <div className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <Icon className="size-4" aria-hidden="true" />
          </div>
          <div className="min-w-0 space-y-1">
            <h3 className="text-sm font-semibold text-foreground">{title}</h3>
            <p className="max-w-2xl text-xs leading-5 text-muted-foreground">{summary}</p>
          </div>
        </div>
        {running && runningHint ? (
          <div
            role="status"
            className="inline-flex items-center gap-2 rounded-lg bg-primary/10 px-3 py-1.5 text-xs font-medium text-primary"
          >
            <Loader2 className="size-3.5 shrink-0 animate-spin" aria-hidden="true" />
            <span>{runningHint}</span>
          </div>
        ) : null}
      </div>

      <div className="grid gap-6 border-t border-border/50 pt-5 md:grid-cols-3">
        <div className="space-y-2.5">
          <h4 className="text-xs font-semibold text-foreground">{sections.purposeTitle}</h4>
          <ul className="space-y-2">
            {sections.purposeItems.map((item, idx) => (
              <li key={idx} className="flex items-start gap-2 text-xs leading-5 text-muted-foreground">
                <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-primary/55" aria-hidden="true" />
                <span className="min-w-0 flex-1">{item}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="space-y-2.5">
          <h4 className="text-xs font-semibold text-foreground">{sections.benefitsTitle}</h4>
          <ul className="space-y-2">
            {sections.benefitsItems.map((item, idx) => (
              <li key={idx} className="flex items-start gap-2 text-xs leading-5 text-muted-foreground">
                <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500/70" aria-hidden="true" />
                <span className="min-w-0 flex-1">{item}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="space-y-2.5">
          <h4 className="text-xs font-semibold text-foreground">{sections.workflowTitle}</h4>
          <ol className="space-y-2">
            {sections.workflowSteps.map((step, idx) => (
              <li key={idx} className="flex items-start gap-2 text-xs leading-5 text-muted-foreground">
                <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full bg-background/80 text-[10px] font-semibold tabular-nums text-foreground/80">
                  {idx + 1}
                </span>
                <span className="min-w-0 flex-1">{step}</span>
              </li>
            ))}
          </ol>
        </div>
      </div>

      {footnote ? (
        <p className="border-t border-border/45 pt-3.5 text-[11px] leading-5 text-muted-foreground">
          {footnote}
        </p>
      ) : null}
    </section>
  );
}
