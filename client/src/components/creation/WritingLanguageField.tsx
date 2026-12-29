import { useId } from "react";
import { ChevronDown, Globe } from "lucide-react";
import { normalizeWritingLanguage, type WritingLanguage } from "@ai-novel/shared/types/novel";
import { useTranslation } from "@/i18n";

export function WritingLanguageField({
  value,
  onChange,
  variant = "default",
}: {
  value: WritingLanguage;
  onChange: (value: WritingLanguage) => void;
  variant?: "default" | "pill";
}) {
  const { t } = useTranslation("novelSetup");
  const id = useId();

  if (variant === "pill") {
    return (
      <div className="relative flex shrink-0 items-center rounded-md bg-background/65 ring-1 ring-border/70 transition hover:bg-muted/45 focus-within:ring-2 focus-within:ring-ring sm:min-w-[144px]">
        <label className="sr-only" htmlFor={id}>{t("presentation.writingLanguage")}</label>
        <Globe className="pointer-events-none absolute left-3 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <select
          id={id}
          aria-describedby={id + "-hint"}
          title={t("presentation.writingLanguageHint")}
          className="h-full w-full cursor-pointer appearance-none bg-transparent py-2 pl-9 pr-8 text-sm text-foreground outline-none"
          value={value}
          onChange={event => onChange(normalizeWritingLanguage(event.target.value))}
        >
          <option className="bg-popover text-popover-foreground" value="zh-CN">{t("presentation.writingChinese")}</option>
          <option className="bg-popover text-popover-foreground" value="en">{t("presentation.writingEnglish")}</option>
        </select>
        <ChevronDown className="pointer-events-none absolute right-2.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span id={id + "-hint"} className="sr-only">{t("presentation.writingLanguageHint")}</span>
      </div>
    );
  }

  return (
    <div className="min-w-0 space-y-1.5 text-left">
      <label className="block text-sm font-medium" htmlFor={id}>{t("presentation.writingLanguage")}</label>
      <select
        id={id}
        aria-describedby={id + "-hint"}
        className="h-10 w-full max-w-xs rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        value={value}
        onChange={event => onChange(normalizeWritingLanguage(event.target.value))}
      >
        <option className="bg-popover text-popover-foreground" value="zh-CN">{t("presentation.writingChinese")}</option>
        <option className="bg-popover text-popover-foreground" value="en">{t("presentation.writingEnglish")}</option>
      </select>
      <p id={id + "-hint"} className="text-xs leading-5 text-muted-foreground">{t("presentation.writingLanguageHint")}</p>
    </div>
  );
}
