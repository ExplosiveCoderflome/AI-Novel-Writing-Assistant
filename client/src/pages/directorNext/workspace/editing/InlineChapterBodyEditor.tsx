import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useEffect, useRef, type CSSProperties } from "react";
import { LARGE_CHAPTER_CHARS, useVirtualChapter, VirtualChapterEditor } from "@/pages/novels/components/chapterEditor/largeDocument";
import { Button } from "@/components/ui/button";

export function InlineChapterBodyEditor({
  title,
  content,
  readingStyle,
  dirty,
  saving,
  confirmCancel,
  error,
  initialSelection = null,
  onSelectionChange,
  onTitleChange,
  onContentChange,
  onSave,
  onRequestCancel,
  onConfirmCancel,
  onContinueEditing,
}: {
  title: string;
  content: string;
  readingStyle: CSSProperties;
  dirty: boolean;
  saving: boolean;
  confirmCancel: boolean;
  error: string | null;
  initialSelection?: { start: number; end: number } | null;
  onSelectionChange?: (start: number | null, end: number | null) => void;
  onTitleChange: (next: string) => void;
  onContentChange: (next: string) => void;
  onSave: () => void;
  onRequestCancel: () => void;
  onConfirmCancel: () => void;
  onContinueEditing: () => void;
}) {
  useUiTranslation("directorNext");
  const { virtual, handoff, setHandoff } = useVirtualChapter(content);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const element = textareaRef.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.max(element.scrollHeight, 420)}px`;
  }, [content]);

  useEffect(() => {
    const element = textareaRef.current;
    if (!element) return;
    element.focus();
  }, []);

  useEffect(() => {
    setHandoff(null);
    const element = textareaRef.current;
    if (!element || !initialSelection) return;
    const max = element.value.length;
    const start = Math.max(0, Math.min(max, initialSelection.start));
    const end = Math.max(start, Math.min(max, initialSelection.end));
    element.focus();
    try {
      element.setSelectionRange(start, end);
    } catch {
      // Ignore selection errors in non-DOM environments.
    }
  }, [initialSelection, setHandoff]);

  return (
    <div
      className="space-y-4"
      onKeyDown={(event) => {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
          event.preventDefault();
          if (dirty && !saving) onSave();
        } else if (event.key === "Escape" && !saving) {
          event.preventDefault();
          onRequestCancel();
        }
      }}
    >
      <div className="space-y-1.5">
        <label htmlFor="inline-chapter-title" className="sr-only">{uiI18n.t("proseChapterTitle", {ns: "directorNext"})}</label>
        <input
          id="inline-chapter-title"
          type="text"
          value={title}
          disabled={saving}
          onChange={(event) => onTitleChange(event.target.value)}
          placeholder={uiI18n.t("proseEnterAChapterTitle", {ns: "directorNext"})}
          className="w-full border-b border-border/60 bg-transparent pb-2 text-2xl font-semibold tracking-wide text-foreground focus:border-primary focus:outline-none"
        />
      </div>

      {confirmCancel ? (
        <div role="status" className="flex flex-wrap items-center justify-between gap-2 bg-muted/50 px-3 py-2 text-xs">
          <span>{uiI18n.t("proseTheseChangesAreUnsavedDiscardThem", {ns: "directorNext"})}</span>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="ghost" onClick={onContinueEditing}>{uiI18n.t("continueEditingButton", {ns: "directorNext"})}</Button>
            <Button size="sm" variant="destructive" onClick={onConfirmCancel}>{uiI18n.t("profileDiscardChanges", {ns: "directorNext"})}</Button>
          </div>
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="bg-destructive/5 px-3 py-2 text-xs text-destructive">
          {error}
        </p>
      ) : null}

      <div className="space-y-2">
        {virtual ? (
          <VirtualChapterEditor
            id="inline-chapter-body"
            label={uiI18n.t("chapterManuscript", { ns: "directorNext" })}
            value={content}
            autoFocus
            readOnly={saving}
            target={handoff ?? (initialSelection && { from: initialSelection.start, to: initialSelection.end })}
            onChange={onContentChange}
            onSelectionChange={onSelectionChange}
            onExternalSelectionCleared={() => onSelectionChange?.(null, null)}
            style={readingStyle}
            className="h-[60vh] min-h-[420px] w-full resize-y overflow-y-auto rounded-md border border-border/60 bg-background/60 px-3 py-2 antialiased tracking-[0.01em] text-foreground/90 focus-within:border-primary/70"
          />
        ) : (
          <>
            <label htmlFor="inline-chapter-body" className="sr-only">{uiI18n.t("chapterManuscript", {ns: "directorNext"})}</label>
            <textarea
              ref={textareaRef}
              id="inline-chapter-body"
              value={content}
              disabled={saving}
              onChange={(event) => {
                if (event.target.value.length > LARGE_CHAPTER_CHARS) {
                  setHandoff({ from: event.target.selectionStart, to: event.target.selectionEnd });
                }
                onContentChange(event.target.value);
                onSelectionChange?.(event.target.selectionStart ?? null, event.target.selectionEnd ?? null);
              }}
              onSelect={(event) => {
                const target = event.currentTarget;
                onSelectionChange?.(target.selectionStart ?? null, target.selectionEnd ?? null);
              }}
              onKeyUp={(event) => {
                const target = event.currentTarget;
                onSelectionChange?.(target.selectionStart ?? null, target.selectionEnd ?? null);
              }}
              placeholder={uiI18n.t("proseWriteOrEditThisChapterHere", {ns: "directorNext"})}
              style={readingStyle}
              className="min-h-[420px] w-full resize-y rounded-md border border-border/60 bg-background/60 px-4 py-3 antialiased tracking-[0.01em] text-foreground/90 focus:border-primary/70 focus:outline-none"
            />
          </>
        )}
        <p className="text-xs text-muted-foreground">{uiI18n.t("prosePressCtrlSCmdSOnMacTo", {ns: "directorNext"})}</p>
      </div>
    </div>
  );
}
