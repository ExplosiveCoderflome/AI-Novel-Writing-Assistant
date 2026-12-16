import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import { useId } from "react";
import { Type } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  DEFAULT_READING_DISPLAY,
  READING_FONT_OPTIONS,
  READING_FONT_SIZE_MAX,
  READING_FONT_SIZE_MIN,
  READING_LINE_HEIGHT_OPTIONS,
  normalizeReadingDisplayPreferences,
  readingTextStyle,
  type ReadingDisplayPreferences,
} from "./displayPreferences";

export function ReadingDisplaySettings({ preferences, onChange, previewText }: {
  preferences: ReadingDisplayPreferences;
  onChange: (next: ReadingDisplayPreferences) => void;
  previewText?: string | null;
}) {
  useUiTranslation("directorNext");
  const sizeId = useId();
  const fontId = useId();
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm" className="shrink-0 gap-2">
          <Type className="h-4 w-4" aria-hidden="true" />
          {uiI18n.t("manuscriptDisplay", { ns: "directorNext" })}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[85dvh] w-[calc(100%_-_2rem)] max-w-md overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{uiI18n.t("manuscriptDisplay", { ns: "directorNext" })}</DialogTitle>
          <DialogDescription>{uiI18n.t("manuscriptDisplayDescription", { ns: "directorNext" })}</DialogDescription>
        </DialogHeader>
        <div className="space-y-5 py-2">
          <div>
            <div className="mb-3 flex items-center justify-between gap-3">
              <label htmlFor={sizeId} className="text-sm font-medium">{uiI18n.t("fontSize", { ns: "directorNext" })}</label>
              <output htmlFor={sizeId} className="text-sm tabular-nums" aria-live="polite">{preferences.fontSize}px</output>
            </div>
            <input
              id={sizeId}
              type="range"
              min={READING_FONT_SIZE_MIN}
              max={READING_FONT_SIZE_MAX}
              step={1}
              value={preferences.fontSize}
              onChange={(event) => onChange({ ...preferences, fontSize: Number(event.target.value) })}
              className="h-6 w-full cursor-pointer accent-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
            />
            <div className="mt-1 flex justify-between text-xs text-muted-foreground">
              <span>{uiI18n.t("small", { ns: "directorNext" })}</span>
              <span>{uiI18n.t("large", { ns: "directorNext" })}</span>
            </div>
          </div>
          <div>
            <div className="mb-2 flex items-center justify-between gap-3">
              <span className="text-sm font-medium">{uiI18n.t("lineHeightLabel", { ns: "directorNext" })}</span>
              <span className="text-xs tabular-nums text-muted-foreground">{preferences.lineHeight}</span>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {READING_LINE_HEIGHT_OPTIONS.map((option) => (
                <Button
                  key={option.value}
                  type="button"
                  size="sm"
                  variant={preferences.lineHeight === option.value ? "default" : "outline"}
                  onClick={() => onChange(normalizeReadingDisplayPreferences({ ...preferences, lineHeight: option.value }))}
                >
                  {uiI18n.t(option.labelKey, { ns: "directorNext" })}
                </Button>
              ))}
            </div>
          </div>
          <div>
            <label htmlFor={fontId} className="mb-2 block text-sm font-medium">{uiI18n.t("fontFamily", { ns: "directorNext" })}</label>
            <Select
              value={preferences.font}
              onValueChange={(font) => onChange(normalizeReadingDisplayPreferences({ ...preferences, font }))}
            >
              <SelectTrigger id={fontId} className="shadow-none hover:shadow-none"><SelectValue /></SelectTrigger>
              <SelectContent>
                {READING_FONT_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    <span style={{ fontFamily: option.family }}>
                      {uiI18n.t(option.labelKey, { ns: "directorNext" })}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <section aria-label={uiI18n.t("readingPreview", { ns: "directorNext" })} className="rounded-md bg-muted/40 px-4 py-3">
            <h3 className="mb-2 text-xs text-muted-foreground">{uiI18n.t("readingPreview", { ns: "directorNext" })}</h3>
            <p
              className="max-h-36 overflow-y-auto whitespace-pre-wrap break-words antialiased tracking-[0.01em] text-foreground/90"
              style={readingTextStyle(preferences)}
            >
              {previewText?.trim().slice(0, 180) || uiI18n.t("previewSampleText", { ns: "directorNext" })}
            </p>
          </section>
          <p className="text-xs leading-5 text-muted-foreground">{uiI18n.t("preferencesRememberedNote", { ns: "directorNext" })}</p>
        </div>
        <DialogFooter className="gap-2">
          <Button variant="ghost" onClick={() => onChange({ ...DEFAULT_READING_DISPLAY })} className="sm:mr-auto">
            {uiI18n.t("restoreDefaults", { ns: "directorNext" })}
          </Button>
          <DialogClose asChild><Button>{uiI18n.t("done", { ns: "directorNext" })}</Button></DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
