import { useEffect, useState, type ReactNode } from "react";
import { ArrowUp, Brain, Square, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";

export interface BookEditComposerProps {
  prefill?: { text: string; nonce: number } | null;
  busy: boolean;
  runningTurnId?: string;
  editBlockedReason: string | null;
  reasoningEnabled: boolean;
  activeFocus: { label: string; context: string } | null;
  contextControls?: ReactNode;
  contextPanel?: ReactNode;
  attachmentBar?: ReactNode;
  onPaste?: React.ClipboardEventHandler<HTMLTextAreaElement>;
  onToggleReasoning: () => void;
  onClearFocus: (context: string) => void;
  onSend: (requestText: string) => Promise<boolean>;
  onStop: (turnId: string) => void;
}

/**
 * Isolated composer so typing keystrokes never re-render the historical
 * conversation timeline or Markdown / Plan cards above it.
 */
export function BookEditComposer({
  prefill,
  busy,
  runningTurnId,
  editBlockedReason,
  reasoningEnabled,
  activeFocus,
  contextControls,
  contextPanel,
  attachmentBar,
  onPaste,
  onToggleReasoning,
  onClearFocus,
  onSend,
  onStop,
}: BookEditComposerProps) {
  useUiTranslation("directorNext");
  const [draft, setDraft] = useState("");

  useEffect(() => {
    if (prefill?.text) {
      setDraft(prefill.text);
    }
  }, [prefill?.nonce, prefill?.text]);

  async function handleSubmit() {
    const trimmed = draft.trim();
    if (!trimmed || busy) return;
    const ok = await onSend(trimmed);
    if (ok) {
      setDraft("");
    }
  }

  return (
    <footer className="shrink-0 border-t border-border/60 px-5 py-3">
      {editBlockedReason ? (
        <p className="mb-2 text-[11px] text-muted-foreground">
          {editBlockedReason} {uiI18n.t("bookEditRunningNote", { ns: "directorNext" })}
        </p>
      ) : null}
      {contextPanel ? <div className="mb-2">{contextPanel}</div> : null}
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            role="switch"
            aria-checked={reasoningEnabled}
            title={uiI18n.t("bookEditThinkingToggleHint", { ns: "directorNext" })}
            onClick={onToggleReasoning}
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
              reasoningEnabled
                ? "border-primary/40 bg-primary/10 text-primary"
                : "border-transparent bg-muted/60 text-muted-foreground hover:bg-muted"
            }`}
          >
            <Brain className="size-3 shrink-0" aria-hidden="true" />
            <span>{uiI18n.t("bookEditThinkingToggle", { ns: "directorNext" })}</span>
            <span
              className={`size-1.5 rounded-full ${reasoningEnabled ? "bg-primary" : "bg-muted-foreground/40"}`}
              aria-hidden="true"
            />
          </button>
          {contextControls}
          {activeFocus ? (
            <span className="inline-flex max-w-[260px] items-center gap-1 rounded-full bg-muted/60 px-2.5 py-1 text-[11px] text-muted-foreground">
              <span className="truncate">
                {uiI18n.t("bookEditFocusLabel", { ns: "directorNext", label: activeFocus.label })}
              </span>
              <button
                type="button"
                aria-label={uiI18n.t("bookEditClearFocus", { ns: "directorNext" })}
                onClick={() => onClearFocus(activeFocus.context)}
                className="rounded-full p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="size-3" aria-hidden="true" />
              </button>
            </span>
          ) : null}
        </div>
      </div>
      {attachmentBar ? <div className="mb-2">{attachmentBar}</div> : null}
      <div className="flex items-end gap-2">
        <textarea
          rows={4}
          value={draft}
          disabled={busy}
          onChange={event => setDraft(event.target.value)}
          onPaste={onPaste}
          onKeyDown={event => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              void handleSubmit();
            }
          }}
          placeholder={uiI18n.t("bookEditPlaceholder", { ns: "directorNext" })}
          className="min-h-[96px] max-h-56 flex-1 resize-y rounded-lg border border-input bg-background px-3 py-2.5 text-sm leading-6 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        {runningTurnId ? (
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label={uiI18n.t("bookEditStop", { ns: "directorNext" })}
            onClick={() => onStop(runningTurnId)}
          >
            <Square className="size-4" aria-hidden="true" />
          </Button>
        ) : (
          <Button
            type="button"
            size="icon"
            disabled={!draft.trim() || busy}
            aria-label={uiI18n.t("bookEditSend", { ns: "directorNext" })}
            onClick={() => void handleSubmit()}
          >
            <ArrowUp className="size-4" aria-hidden="true" />
          </Button>
        )}
      </div>
    </footer>
  );
}
