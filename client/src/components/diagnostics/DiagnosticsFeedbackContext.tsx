import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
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

export function requestOpenBugFeedbackDialog(options?: OpenBugFeedbackOptions): void {
  imperativeOpenBugFeedback?.(options);
}

export function requestNavigateToDiagnosticsSettings(): void {
  if (imperativeNavigateToDiagnostics) {
    imperativeNavigateToDiagnostics();
    return;
  }
  if (typeof window !== "undefined") {
    window.location.hash = "#/settings/maintenance";
  }
}

export function DiagnosticsFeedbackProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<OpenBugFeedbackOptions>({});

  const openBugFeedback = useCallback((next?: OpenBugFeedbackOptions) => {
    setOptions(next ?? {});
    setOpen(true);
  }, []);

  const navigateToDiagnosticsSettings = useCallback(() => {
    navigate("/settings/maintenance");
  }, [navigate]);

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
