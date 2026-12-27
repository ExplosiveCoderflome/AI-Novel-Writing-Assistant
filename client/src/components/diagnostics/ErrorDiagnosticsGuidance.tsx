import { useState } from "react";
import type { OneShotDiagnosticSendInput } from "@ai-novel/shared/diagnostics";
import { useTranslation } from "@/i18n";
import { toast } from "@/components/ui/toast";
import { exportDiagnosticsReport, sendOneShotDiagnostic } from "@/api/settings";
import { copyTextToClipboard } from "@/lib/diagnosticsFeedback";
import { cn } from "@/lib/utils";
import {
  requestNavigateToDiagnosticsSettings,
  requestOpenBugFeedbackDialog,
} from "./DiagnosticsFeedbackContext";

export interface ErrorDiagnosticsGuidanceProps {
  source: string;
  context?: Omit<OneShotDiagnosticSendInput, "source">;
  initialHint?: string;
  compact?: boolean;
  showCopy?: boolean;
  className?: string;
}

type SendState = "idle" | "sending" | "sent" | "unavailable" | "error";

export function ErrorDiagnosticsGuidance({
  source,
  context,
  initialHint,
  compact = false,
  showCopy = true,
  className,
}: ErrorDiagnosticsGuidanceProps) {
  const { t } = useTranslation("settingsPages");
  const [sendState, setSendState] = useState<SendState>("idle");
  const [lastEventId, setLastEventId] = useState<string | null>(null);
  const [isCopying, setIsCopying] = useState(false);

  const handleSendOnce = async () => {
    if (sendState === "sending" || sendState === "sent") {
      return;
    }
    setSendState("sending");
    try {
      const response = await sendOneShotDiagnostic({
        ...context,
        source,
      });
      const result = response.data;
      if (result?.sent) {
        setSendState("sent");
        setLastEventId(result.eventId ?? null);
        toast.success(t("diagnosticsSendOnceSuccess"));
        return;
      }
      if (result?.reason === "sentry_not_configured") {
        setSendState("unavailable");
        toast.info(t("diagnosticsSendOnceUnavailable"));
        return;
      }
      setSendState("error");
      toast.error(t("diagnosticsSendOnceFailed"));
    } catch {
      setSendState("error");
      toast.error(t("diagnosticsSendOnceFailed"));
    }
  };

  const handleCopy = async () => {
    if (isCopying) return;
    setIsCopying(true);
    try {
      const markdown = await exportDiagnosticsReport();
      await copyTextToClipboard(markdown);
      toast.success(t("diagnosticsCopySuccess"));
    } catch {
      toast.error(t("diagnosticsCopyFailed"));
    } finally {
      setIsCopying(false);
    }
  };

  const handleOpenFeedback = () => {
    requestOpenBugFeedbackDialog({
      source,
      associatedEventId: lastEventId,
      initialHint,
    });
  };

  const linkClass = "underline decoration-current/35 underline-offset-2 transition-opacity hover:opacity-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50";

  return (
    <div
      className={cn(
        "space-y-1 text-[11px] leading-snug text-current/80",
        compact ? "mt-1.5" : "mt-2 border-t border-current/15 pt-2",
        className,
      )}
    >
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
        {!compact ? <span className="text-current/65">{t("diagnosticsGuidanceLabel")}</span> : null}
        <button
          type="button"
          disabled={sendState === "sending" || sendState === "sent"}
          className={linkClass}
          onClick={() => void handleSendOnce()}
        >
          {sendState === "sending"
            ? t("diagnosticsSendingOnce")
            : sendState === "sent"
              ? t("diagnosticsGuidanceSentShort")
              : sendState === "unavailable"
                ? t("diagnosticsGuidanceUnavailableShort")
                : t("diagnosticsSendOnceButton")}
        </button>
        <span aria-hidden="true" className="opacity-40">·</span>
        <button
          type="button"
          className={linkClass}
          onClick={handleOpenFeedback}
        >
          {t("diagnosticsGuidanceFeedback")}
        </button>
        {showCopy ? (
          <>
            <span aria-hidden="true" className="opacity-40">·</span>
            <button
              type="button"
              disabled={isCopying}
              className={linkClass}
              onClick={() => void handleCopy()}
            >
              {isCopying ? t("diagnosticsCopying") : t("diagnosticsGuidanceCopy")}
            </button>
          </>
        ) : null}
        <span aria-hidden="true" className="opacity-40">·</span>
        <button
          type="button"
          className={linkClass}
          onClick={requestNavigateToDiagnosticsSettings}
        >
          {t("diagnosticsGuidanceSettings")}
        </button>
      </div>
      <p className="text-[11px] leading-snug text-current/65">
        {t("diagnosticsGuidancePurposeNote")}
      </p>
    </div>
  );
}
