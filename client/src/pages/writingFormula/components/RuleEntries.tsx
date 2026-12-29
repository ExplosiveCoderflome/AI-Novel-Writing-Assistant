import type { RuleEntry } from "../writingFormulaRulePresentation";

export function RuleEntries({ entries }: { entries: RuleEntry[] }) {
  return (
    <div className="grid gap-2">
      {entries.map((entry) => (
        <div key={entry.key} className="rounded-xl border bg-white px-3 py-3">
          <div className="text-xs font-medium uppercase tracking-[0.16em] text-slate-500">{entry.label}</div>
          <div className="mt-1 whitespace-pre-line text-sm leading-6 text-slate-700">{entry.value}</div>
        </div>
      ))}
    </div>
  );
}
