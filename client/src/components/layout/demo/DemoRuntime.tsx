import { createContext, useContext, useEffect, type ReactNode } from "react";
import { ExternalLink, Info } from "lucide-react";
import { Link, Navigate, useLocation } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import { isDemoRouteAvailable } from "@/lib/demoRoutePolicy";

export const DESKTOP_RELEASES_URL =
  "https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/latest";

const DEFAULT_REPORT_URL =
  "https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/issues/new?labels=abuse-report&title=%5BDemo+%E8%BF%9D%E8%A7%84%E5%86%85%E5%AE%B9%E4%B8%BE%E6%8A%A5%5D";

export interface DemoComplianceInfo {
  reportUrl: string | null;
  nightlyWipeEnabled?: boolean;
  nightlyWipeHourUtc8?: number;
  nextWipeAt?: string | null;
}

export interface DemoSession {
  visitorId: string;
  expiresAt: string;
  showcaseOnly?: boolean;
  aiEnabled?: boolean;
  exportEnabled?: boolean;
  downloadUrl?: string;
  compliance?: DemoComplianceInfo;
}

const DemoContext = createContext<DemoSession | null>(null);
export function useDemoSession() {
  return useContext(DemoContext);
}

export { isDemoRouteAvailable };

export function DemoRuntime({ session, children }: { session: DemoSession; children: ReactNode }) {
  useUiTranslation("demo");
  const { pathname } = useLocation();

  useEffect(() => {
    const key = "ai-novel:demo-visitor";
    const changed = (event: StorageEvent) => {
      if (event.key === key && event.newValue && event.newValue !== session.visitorId) {
        window.location.reload();
      }
    };
    window.addEventListener("storage", changed);
    return () => window.removeEventListener("storage", changed);
  }, [session.visitorId]);

  const normalizedSession: DemoSession = {
    ...session,
    showcaseOnly: true,
    aiEnabled: false,
    exportEnabled: false,
    downloadUrl: DESKTOP_RELEASES_URL,
  };

  const reportUrl = session.compliance?.reportUrl || DEFAULT_REPORT_URL;
  const wipeHourLabel = String(session.compliance?.nightlyWipeHourUtc8 ?? 4).padStart(2, "0");

  return (
    <DemoContext.Provider value={normalizedSession}>
      <div className="flex h-[100dvh] flex-col overflow-hidden bg-background">
        <div className="shrink-0 border-b border-border/50 bg-muted/45 px-4 py-1.5 text-xs text-muted-foreground backdrop-blur-sm">
          <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1">
            <span className="font-medium text-foreground/90">
              {uiI18n.t("showcaseTopBarBadge", { ns: "demo" })}
            </span>
            {session.compliance?.nightlyWipeEnabled !== false ? (
              <span>{uiI18n.t("nightlyWipeNotice", { ns: "demo", hour: wipeHourLabel })}</span>
            ) : null}
            <span className="inline-flex items-center gap-1.5">
              <Info className="h-3.5 w-3.5 text-info" aria-hidden="true" />
              <span>{uiI18n.t("showcaseTopBarHint", { ns: "demo" })}</span>
            </span>
            <a
              href={DESKTOP_RELEASES_URL}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-medium text-primary underline-offset-4 hover:underline"
            >
              <span>{uiI18n.t("showcaseDownloadLocal", { ns: "demo" })}</span>
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
            <a
              href={reportUrl}
              target="_blank"
              rel="noreferrer"
              className="underline underline-offset-4 hover:text-foreground"
            >
              {uiI18n.t("reportAbuseAction", { ns: "demo" })}
            </a>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-hidden">
          {pathname === "/" ? (
            <Navigate to="/novels" replace />
          ) : isDemoRouteAvailable(pathname) ? (
            children
          ) : (
            <main className="mx-auto max-w-lg space-y-5 px-6 py-20">
              <div className="inline-flex items-center gap-2 rounded-lg bg-muted/60 px-3 py-1.5 text-xs font-medium text-foreground/85">
                <Info className="h-3.5 w-3.5 text-info" aria-hidden="true" />
                <span>{uiI18n.t("showcaseTopBarBadge", { ns: "demo" })}</span>
              </div>
              <h1 className="text-2xl font-semibold tracking-tight">
                {uiI18n.t("showcaseRouteTitle", { ns: "demo" })}
              </h1>
              <p className="text-sm leading-7 text-muted-foreground">
                {uiI18n.t("showcaseRouteDescription", { ns: "demo" })}
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <Button asChild>
                  <Link to="/novels">{uiI18n.t("showcaseBackToWorks", { ns: "demo" })}</Link>
                </Button>
                <Button asChild variant="outline">
                  <a href={DESKTOP_RELEASES_URL} target="_blank" rel="noreferrer">
                    <span>{uiI18n.t("showcaseDownloadLocal", { ns: "demo" })}</span>
                    <ExternalLink className="ml-1.5 h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                </Button>
              </div>
            </main>
          )}
        </div>
      </div>
    </DemoContext.Provider>
  );
}
