import type { RuleEntry } from "../writingFormulaRulePresentation";

export function RuleEntries({ entries }: { entries: RuleEntry[] }) {
  return (
    <dl className="divide-y divide-border/60 rounded-lg bg-muted/30 px-3">
      {entries.map((entry) => (
        <div key={entry.key} className="min-w-0 py-2.5">
          <dt className="text-xs font-medium tracking-[0.08em] text-muted-foreground">
            {entry.label}
          </dt>
          <dd className="mt-1 whitespace-pre-line break-words text-sm leading-6 text-foreground">
            {entry.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}
