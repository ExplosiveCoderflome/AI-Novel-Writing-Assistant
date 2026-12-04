import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export type AssetLibraryTone = "neutral" | "info" | "success" | "warning" | "danger";

export interface AssetLibraryStatusItem {
  key: string;
  label: string;
  value: string | number;
  detail?: string;
  icon?: LucideIcon;
  tone?: AssetLibraryTone;
}

const toneClass: Record<AssetLibraryTone, string> = {
  neutral: "bg-muted/35 text-foreground",
  info: "bg-info/[0.07] text-info",
  success: "bg-success/[0.07] text-success",
  warning: "bg-warning/[0.08] text-warning",
  danger: "bg-destructive/[0.07] text-destructive",
};

export default function AssetLibraryStatusGrid(props: { items: AssetLibraryStatusItem[] }) {
  useUiTranslation("assetLibrary");
  return (
    <section aria-label={uiI18n.t("assetStatus", {ns: "assetLibrary"})} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {props.items.map((item) => {
        const Icon = item.icon;
        return (
          <div
            key={item.key}
            className={cn("rounded-md px-4 py-3 transition-colors duration-150", toneClass[item.tone ?? "neutral"])}
          >
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs font-medium text-muted-foreground">{item.label}</span>
              {Icon ? <Icon className="h-4 w-4 opacity-85" aria-hidden="true" /> : null}
            </div>
            <div className="mt-1.5 text-xl font-semibold tabular-nums leading-none text-current">{item.value}</div>
            {item.detail ? (
              <p className="mt-1.5 text-xs leading-5 text-muted-foreground">{item.detail}</p>
            ) : null}
          </div>
        );
      })}
    </section>
  );
}
