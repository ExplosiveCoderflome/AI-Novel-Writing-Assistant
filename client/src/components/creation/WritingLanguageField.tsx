import { useId } from "react";
import { normalizeWritingLanguage, type WritingLanguage } from "@ai-novel/shared/types/novel";
import { useTranslation } from "@/i18n";

export function WritingLanguageField({ value, onChange }: {
  value: WritingLanguage;
  onChange: (value: WritingLanguage) => void;
}) {
  const { t } = useTranslation("novelSetup");
  const id = useId();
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
        <option value="zh-CN">{t("presentation.writingChinese")}</option>
        <option value="en">{t("presentation.writingEnglish")}</option>
      </select>
      <p id={id + "-hint"} className="text-xs leading-5 text-muted-foreground">{t("presentation.writingLanguageHint")}</p>
    </div>
  );
}
