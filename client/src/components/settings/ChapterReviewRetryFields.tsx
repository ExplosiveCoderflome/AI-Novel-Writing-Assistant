import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { MAX_CHAPTER_REVIEW_RETRIES, type ChapterReviewRetryPolicy } from "@ai-novel/shared/types/directorIssue";

export function ChapterReviewRetryFields({ value, onChange }: {
  value: ChapterReviewRetryPolicy;
  onChange: (value: ChapterReviewRetryPolicy) => void;
}) {
  useUiTranslation("settingsControls");
  return (
    <div className="space-y-3 border-t pt-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-2 text-sm">
          <span className="font-medium">{uiI18n.t("manuscriptReviewMaxRetries", {ns: "settingsControls"})}</span>
          <input type="number" min={0} max={MAX_CHAPTER_REVIEW_RETRIES} step={1}
            className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={value.maxRetries}
            onChange={event => {
              const maxRetries = Number(event.target.value);
              if (Number.isInteger(maxRetries) && maxRetries >= 0 && maxRetries <= MAX_CHAPTER_REVIEW_RETRIES) onChange({ ...value, maxRetries });
            }} />
        </label>
        <label className="space-y-2 text-sm">
          <span className="font-medium">{uiI18n.t("onRetriesExhausted", {ns: "settingsControls"})}</span>
          <select className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={value.onExhausted}
            onChange={event => onChange({ ...value, onExhausted: event.target.value as ChapterReviewRetryPolicy["onExhausted"] })}>
            <option value="continue_with_warning">{uiI18n.t("skipReviewAndContinue", {ns: "settingsControls"})}</option>
            <option value="pause_for_manual">{uiI18n.t("pauseForManualHandling", {ns: "settingsControls"})}</option>
          </select>
        </label>
      </div>
      <p className="text-xs leading-5 text-muted-foreground"><UiText namespace="settingsControls" messageKey="manuscriptReviewRetryHelp" values={{MAX_CHAPTER_REVIEW_RETRIES: (MAX_CHAPTER_REVIEW_RETRIES)}} /></p>
    </div>
  );
}
