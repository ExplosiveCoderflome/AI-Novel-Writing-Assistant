import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { OneShotDiagnosticSendInput } from "@ai-novel/shared/diagnostics";
import { useTranslation } from "@/i18n";
import { toast } from "@/components/ui/toast";
import { exportDiagnosticsReport, sendOneShotDiagnostic } from "@/api/settings";
import { useDemoSession } from "@/components/layout/demo/DemoRuntime";
import { useIsMobileViewport } from "@/components/layout/mobile/useIsMobileViewport";
import { demoVisitorId, subscribeDemoVisitor } from "@/lib/demoSession";
import { copyTextToClipboard } from "@/lib/diagnosticsFeedback";
import { canOpenDiagnosticsSettings } from "@/lib/diagnosticsGuidancePolicy";
import { cn } from "@/lib/utils";
import {
  requestNavigateToDiagnosticsSettings,
  requestOpenBugFeedbackDialog,
} from "./DiagnosticsFeedbackContext";

export interface ErrorDiagnosticsGuidanceProps {
  source: string;
  context?: Omit<OneShotDiagnosticSendInput, "source">;
  resetKey?: string | number | null;
  initialHint?: string;
  compact?: boolean;
  showCopy?: boolean;
  showSettingsLink?: boolean;
  className?: string;
}

type SendState = "idle" | "sending" | "sent" | "unavailable" | "error";

export function ErrorDiagnosticsGuidance({
  source,
  context,
  resetKey,
  initialHint,
  compact = false,
  showCopy = true,
  showSettingsLink = true,
  className,
}: ErrorDiagnosticsGuidanceProps) {
  const { t } = useTranslation("settingsPages");
  const demoSession = useDemoSession();
  const demoVisitor = useSyncExternalStore(subscribeDemoVisitor, demoVisitorId, demoVisitorId);
  const isMobile = useIsMobileViewport();
  const canShowSettingsLink = showSettingsLink && canOpenDiagnosticsSettings({
    isDemo: Boolean(demoSession || demoVisitor),
    isMobile,
  });
  const [sendState, setSendState] = useState<SendState>("idle");
  const [lastEventId, setLastEventId] = useState<string | null>(null);
  const [isCopying, setIsCopying] = useState(false);
  const diagnosticKey = [
    source,
    resetKey ?? "",
    context?.provider ?? "",
    context?.model ?? "",
    context?.category ?? "",
    context?.httpStatus ?? "",
    context?.errorCode ?? "",
    context?.requestProtocol ?? "",
    context?.operation ?? "",
  ].join("\u0000");
  const previousKeyRef = useRef(diagnosticKey);
  const requestTokenRef = useRef(0);

  useEffect(() => {
    if (previousKeyRef.current !== diagnosticKey) {
      previousKeyRef.current = diagnosticKey;
      requestTokenRef.current += 1;
      setSendState("idle");
      setLastEventId(null);
    }
  }, [diagnosticKey]);

  const handleSendOnce = async () => {
    if (sendState === "sending" || sendState === "sent") {
      return;
    }
    const token = requestTokenRef.current + 1;
    requestTokenRef.current = token;
    setSendState("sending");
    try {
      const response = await sendOneShotDiagnostic({
        ...context,
        source,
      });
      if (requestTokenRef.current !== token) {
        return;
      }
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
      if (requestTokenRef.current !== token) {
        return;
      }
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
        {canShowSettingsLink ? (
          <>
            <span aria-hidden="true" className="opacity-40">·</span>
            <button
              type="button"
              className={linkClass}
              onClick={requestNavigateToDiagnosticsSettings}
            >
              {t("diagnosticsGuidanceSettings")}
            </button>
          </>
        ) : null}
      </div>
      <p className="text-[11px] leading-snug text-current/65">
        {t("diagnosticsGuidancePurposeNote")}
      </p>
    </div>
  );
}
