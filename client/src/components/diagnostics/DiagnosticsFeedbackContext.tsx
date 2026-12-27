import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { useIsMobileViewport } from "@/components/layout/mobile/useIsMobileViewport";
import { demoVisitorId } from "@/lib/demoSession";
import {
  canOpenDiagnosticsSettings,
  DIAGNOSTICS_SETTINGS_PATH,
} from "@/lib/diagnosticsGuidancePolicy";
import { BugFeedbackDialog } from "./BugFeedbackDialog";

export interface OpenBugFeedbackOptions {
  source?: string;
  associatedEventId?: string | null;
  initialHint?: string;
}

interface DiagnosticsFeedbackContextValue {
  openBugFeedback: (options?: OpenBugFeedbackOptions) => void;
  navigateToDiagnosticsSettings: () => void;
}

const DiagnosticsFeedbackContext = createContext<DiagnosticsFeedbackContextValue | null>(null);

let imperativeOpenBugFeedback: ((options?: OpenBugFeedbackOptions) => void) | null = null;
let imperativeNavigateToDiagnostics: (() => void) | null = null;

function isCurrentViewportMobile(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(max-width: 767px)").matches;
}

export function requestOpenBugFeedbackDialog(options?: OpenBugFeedbackOptions): void {
  imperativeOpenBugFeedback?.(options);
}

export function requestNavigateToDiagnosticsSettings(): void {
  if (imperativeNavigateToDiagnostics) {
    imperativeNavigateToDiagnostics();
    return;
  }
  if (!canOpenDiagnosticsSettings({ isDemo: Boolean(demoVisitorId()), isMobile: isCurrentViewportMobile() })) {
    requestOpenBugFeedbackDialog({ source: "diagnostics_settings_fallback" });
    return;
  }
  if (typeof window !== "undefined") {
    window.location.hash = `#${DIAGNOSTICS_SETTINGS_PATH}`;
  }
}

export function DiagnosticsFeedbackProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const isMobile = useIsMobileViewport();
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<OpenBugFeedbackOptions>({});

  const openBugFeedback = useCallback((next?: OpenBugFeedbackOptions) => {
    setOptions(next ?? {});
    setOpen(true);
  }, []);

  const navigateToDiagnosticsSettings = useCallback(() => {
    if (!canOpenDiagnosticsSettings({ isDemo: Boolean(demoVisitorId()), isMobile })) {
      openBugFeedback({ source: "diagnostics_settings_fallback" });
      return;
    }
    navigate(DIAGNOSTICS_SETTINGS_PATH);
  }, [isMobile, navigate, openBugFeedback]);

  useEffect(() => {
    imperativeOpenBugFeedback = openBugFeedback;
    imperativeNavigateToDiagnostics = navigateToDiagnosticsSettings;
    return () => {
      if (imperativeOpenBugFeedback === openBugFeedback) {
        imperativeOpenBugFeedback = null;
      }
      if (imperativeNavigateToDiagnostics === navigateToDiagnosticsSettings) {
        imperativeNavigateToDiagnostics = null;
      }
    };
  }, [openBugFeedback, navigateToDiagnosticsSettings]);

  return (
    <DiagnosticsFeedbackContext.Provider value={{ openBugFeedback, navigateToDiagnosticsSettings }}>
      {children}
      <BugFeedbackDialog
        open={open}
        onOpenChange={setOpen}
        source={options.source}
        associatedEventId={options.associatedEventId}
        initialHint={options.initialHint}
      />
    </DiagnosticsFeedbackContext.Provider>
  );
}

export function useDiagnosticsFeedback(): DiagnosticsFeedbackContextValue {
  const ctx = useContext(DiagnosticsFeedbackContext);
  if (ctx) {
    return ctx;
  }
  return {
    openBugFeedback: requestOpenBugFeedbackDialog,
    navigateToDiagnosticsSettings: requestNavigateToDiagnosticsSettings,
  };
}
