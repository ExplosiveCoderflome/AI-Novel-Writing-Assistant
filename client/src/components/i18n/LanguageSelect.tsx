import { Languages } from "lucide-react";
import { getLocale, setLocale, useTranslation, type UiLocale } from "@/i18n";

export default function LanguageSelect({compact = false}: {compact?: boolean}) {
  const {t} = useTranslation("settings");
  return (
    <label className={compact ? "flex shrink-0 items-center gap-1.5" : "block space-y-2 text-sm font-medium"}>
      <span className={compact ? "sr-only" : "block"}>{t("language")}</span>
      {compact ? <Languages className="h-4 w-4 text-muted-foreground" aria-hidden="true" /> : null}
      <select
        aria-label={t("language")}
        value={getLocale()}
        onChange={event => void setLocale(event.target.value as UiLocale)}
        className={compact ? "h-9 max-w-28 rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" : "h-10 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"}
      >
        <option value="zh-CN" lang="zh-CN">简体中文</option>
        <option value="en" lang="en">English</option>
      </select>
    </label>
  );
}
