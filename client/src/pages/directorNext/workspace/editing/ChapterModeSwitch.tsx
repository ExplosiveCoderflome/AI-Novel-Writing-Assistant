import { BookOpen, Maximize2, Minimize2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTranslation } from "@/i18n";

export interface ChapterModeSwitchProps {
  mode: "reading" | "editing";
  disabled?: boolean;
  onSelectReading?: () => void;
  onSelectEditing?: () => void;
  showFullscreenToggle?: boolean;
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
}

export function ChapterModeSwitch({
  mode,
  disabled = false,
  onSelectReading,
  onSelectEditing,
  showFullscreenToggle = false,
  isFullscreen = false,
  onToggleFullscreen,
}: ChapterModeSwitchProps) {
  const { t } = useTranslation("directorNext");

  return (
    <div className="inline-flex shrink-0 items-center gap-1.5">
      <div
        role="tablist"
        aria-label={t("readerStudio.unifiedEditor.modeSwitchLabel")}
        className="inline-flex h-8 items-center rounded-md bg-muted/60 p-0.5 text-xs"
      >
        <button
          type="button"
          role="tab"
          aria-selected={mode === "reading"}
          disabled={disabled}
          onClick={() => {
            if (mode !== "reading") onSelectReading?.();
          }}
          className={`inline-flex h-7 items-center gap-1.5 rounded px-2.5 font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 ${
            mode === "reading"
              ? "bg-background text-foreground shadow-xs"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <BookOpen className="size-3.5 shrink-0" aria-hidden="true" />
          <span>{t("readerStudio.unifiedEditor.modeReading")}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === "editing"}
          disabled={disabled}
          onClick={() => {
            if (mode !== "editing") onSelectEditing?.();
          }}
          className={`inline-flex h-7 items-center gap-1.5 rounded px-2.5 font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 ${
            mode === "editing"
              ? "bg-background text-foreground shadow-xs"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <Sparkles className="size-3.5 shrink-0" aria-hidden="true" />
          <span>{t("readerStudio.unifiedEditor.modeEditing")}</span>
        </button>
      </div>

      {showFullscreenToggle && onToggleFullscreen ? (
        <Button
          type="button"
          size="sm"
          variant={isFullscreen ? "secondary" : "ghost"}
          className="h-8 gap-1.5 px-2.5 text-xs text-muted-foreground hover:text-foreground"
          title={
            isFullscreen
              ? t("readerStudio.unifiedEditor.exitFullscreen")
              : t("readerStudio.unifiedEditor.enterFullscreen")
          }
          aria-pressed={isFullscreen}
          onClick={onToggleFullscreen}
        >
          {isFullscreen ? (
            <Minimize2 className="size-3.5 shrink-0" aria-hidden="true" />
          ) : (
            <Maximize2 className="size-3.5 shrink-0" aria-hidden="true" />
          )}
          <span className="hidden md:inline">
            {isFullscreen
              ? t("readerStudio.unifiedEditor.exitFullscreen")
              : t("readerStudio.unifiedEditor.enterFullscreen")}
          </span>
        </Button>
      ) : null}
    </div>
  );
}
