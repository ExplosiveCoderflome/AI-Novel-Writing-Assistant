import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import { ChevronRight } from "lucide-react";
import type {ReactNode} from "react";

export function SavedFields({fields, lead = false, empty, labelFor}: {fields: [string, string | null | undefined, ReactNode?][]; lead?: boolean; empty?: string; labelFor?: (field: string) => string}) {
  useUiTranslation("directorNext");
  const saved = fields.filter(([,value]) => value?.trim());
  if (!saved.length) return <p className="text-sm leading-7 text-muted-foreground">{empty ?? uiI18n.t("profileNoDetailedSettingsHaveBeenSavedForThis", {ns:"directorNext"})}</p>;
  return <dl className="grid grid-cols-1 gap-x-8 gap-y-4 [@container_(min-width:56rem)]:grid-cols-2">
    {saved.map(([label,value,formattedValue], index) => {
      const primary = lead && index === 0;
      return <div key={label} className={primary ? "col-span-full min-w-0" : "min-w-0"}>
        <dt className="text-xs font-medium text-muted-foreground">{labelFor ? labelFor(label) : label}</dt>
        <dd className={`mt-1 max-w-[46em] whitespace-pre-wrap break-words ${primary ? "text-base font-medium leading-7 text-foreground" : "text-sm leading-7 text-foreground/85"}`}>{formattedValue ?? value}</dd>
      </div>;
    })}
  </dl>;
}

export function SavedList({label, items, variant = "list"}: {label: string; items?: string[]; variant?: "list" | "chips"}) {
  useUiTranslation("directorNext");
  const saved = items?.filter(item => item?.trim()) ?? [];
  if (!saved.length) return null;
  if (variant === "chips") {
    return <div className="space-y-2">
      <h4 className="text-xs font-medium text-muted-foreground">{label}</h4>
      <div className="flex flex-wrap gap-1.5">
        {saved.map((item, index) => <span key={index} className="inline-flex items-center rounded-full bg-background/80 px-2.5 py-0.5 text-xs font-medium text-foreground/85">{item}</span>)}
      </div>
    </div>;
  }
  return <div className="space-y-2"><h4 className="text-xs font-medium text-muted-foreground">{label}</h4>
    <ul className="list-disc space-y-1.5 pl-5 text-sm leading-7 text-foreground/85">{saved.map((item,index) => <li key={index}>{item}</li>)}</ul>
  </div>;
}

export function AssetSection({title, count, open = false, children}: {title: string; count?: number; open?: boolean; children: ReactNode}) {
  useUiTranslation("directorNext");
  return <details open={open} className="group py-3.5"><summary className="flex -mx-2 cursor-pointer list-none items-center gap-2 rounded-lg px-2 py-2 text-base font-semibold text-foreground transition-colors hover:bg-muted/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
    {title}{count !== undefined ? <span className="inline-flex items-center rounded-full bg-muted px-2 py-0.5 text-xs font-normal tabular-nums text-muted-foreground"><UiText namespace="directorNext" messageKey="assetItemCountLabel" values={{valueCount: (count)}} /></span> : null}
    <ChevronRight aria-hidden="true" className="ml-auto size-4 shrink-0 text-muted-foreground transition-transform duration-150 group-open:rotate-90" />
  </summary><div className="mt-4 space-y-4">{children}</div></details>;
}

export function NamedAsset({name, badge, children}: {name: string; badge?: string; children: ReactNode}) {
  useUiTranslation("directorNext");
  return <div className="space-y-3 rounded-xl bg-muted/25 p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h4 className="text-sm font-semibold text-foreground">{name}</h4>
      {badge ? <span className="inline-flex items-center rounded-full bg-background/80 px-2 py-0.5 text-xs font-medium text-muted-foreground">{badge}</span> : null}
    </div>
    {children}
  </div>;
}
