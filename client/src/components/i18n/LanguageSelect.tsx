import { ChevronDown, Languages } from "lucide-react";
import { getLocale, setLocale, useTranslation, type UiLocale } from "@/i18n";

export default function LanguageSelect({compact = false}: {compact?: boolean}) {
  const {t} = useTranslation("settings");
  const selectControl = (
    <span
      className={
        compact
          ? "relative inline-flex h-9 shrink-0 items-center rounded-md border border-input bg-background/90 transition-colors duration-150 hover:border-foreground/25 hover:bg-accent/40 focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/40"
          : "relative flex h-10 w-full items-center rounded-md border border-input bg-background transition-colors duration-150 hover:border-foreground/25 focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/40"
      }
    >
      <Languages
        className={compact ? "pointer-events-none ml-2.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" : "pointer-events-none ml-3 h-4 w-4 shrink-0 text-muted-foreground"}
        aria-hidden="true"
      />
      <select
        aria-label={t("language")}
        value={getLocale()}
        onChange={event => void setLocale(event.target.value as UiLocale)}
        className={
          compact
            ? "h-full w-full cursor-pointer appearance-none bg-transparent py-0 pl-1.5 pr-7 text-sm font-medium leading-normal text-foreground focus:outline-none"
            : "h-full w-full cursor-pointer appearance-none bg-transparent py-0 pl-2.5 pr-9 text-sm font-normal leading-normal text-foreground focus:outline-none"
        }
      >
        <option value="zh-CN" lang="zh-CN" className="bg-popover text-popover-foreground">简体中文</option>
        <option value="en" lang="en" className="bg-popover text-popover-foreground">English</option>
      </select>
      <ChevronDown
        className={compact ? "pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" : "pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"}
        aria-hidden="true"
      />
    </span>
  );

  return (
    <label className={compact ? "inline-flex shrink-0 items-center" : "block space-y-2 text-sm font-medium"}>
      <span className={compact ? "sr-only" : "block"}>{t("language")}</span>
      {selectControl}
    </label>
  );
}
