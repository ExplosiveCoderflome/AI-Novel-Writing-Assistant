import { Languages } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { getLocale, setLocale, SUPPORTED_LOCALES, useTranslation, type UiLocale } from "@/i18n";

const LANGUAGE_LABELS: Record<UiLocale, string> = {
  "zh-CN": "简体中文",
  en: "English",
};

export default function LanguageSelect({compact = false}: {compact?: boolean}) {
  const {t} = useTranslation("settings");
  const currentLocale = getLocale();
  const selectControl = (
    <Select value={currentLocale} onValueChange={value => void setLocale(value as UiLocale)}>
      <SelectTrigger
        aria-label={t("language")}
        className={
          compact
            ? "min-h-9 h-auto w-auto min-w-[124px] shrink-0 whitespace-nowrap px-2.5 py-1.5 text-sm font-medium"
            : "min-h-10 h-auto w-full px-3 py-2 text-sm font-normal"
        }
      >
        <span className="flex min-w-0 items-center gap-1.5 whitespace-nowrap">
          <Languages className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <SelectValue>{LANGUAGE_LABELS[currentLocale]}</SelectValue>
        </span>
      </SelectTrigger>
      <SelectContent align="end" className="min-w-[136px]">
        {SUPPORTED_LOCALES.map(locale => (
          <SelectItem key={locale} value={locale} lang={locale}>{LANGUAGE_LABELS[locale]}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );

  if (compact) {
    return <div className="inline-flex shrink-0 items-center">{selectControl}</div>;
  }

  return (
    <div className="block space-y-2 text-sm font-medium">
      <span className="block">{t("language")}</span>
      {selectControl}
    </div>
  );
}
