import { presentUiFeedback, localizeMessage, formatDateTime } from "@/i18n";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { Link, Navigate, useLocation } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { ModelSettingsDialog } from "@/pages/settings/models/ModelSettingsDialog";
import { DemoModelContext, useDemoModelConnection } from "./useDemoModelConnection";
import { formatDemoTokenBudget, requiresModelCorrection } from "@/lib/demo";

export interface DemoComplianceInfo {
  reportUrl: string | null;
  nightlyWipeEnabled?: boolean;
  nightlyWipeHourUtc8?: number;
  nextWipeAt?: string | null;
}

export interface DemoSession {
  visitorId: string;
  expiresAt: string;
  compliance?: DemoComplianceInfo;
}
const DemoContext = createContext<DemoSession | null>(null);
export function useDemoSession() { return useContext(DemoContext); }

const unavailable = ["/knowledge", "/settings", "/market-radar", "/comic", "/drama", "/book-analysis", "/auto-director", "/manuscripts", "/chat", "/chat-legacy", "/novels/import-manuscript", "/creative-hub", "/prompt-workbench"];
export function isDemoRouteAvailable(path: string) {
  return !unavailable.some(prefix => path === prefix || path.startsWith(`${prefix}/`));
}
export function DemoRuntime({ session, children }: { session: DemoSession; children: ReactNode }) {
  const { i18n } = useUiTranslation("demo");
  const { pathname } = useLocation();
  const model = useDemoModelConnection(session.visitorId);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const failure = model.feedback?.lastFailure;
  const openSettingsDialog = () => {
    setSettingsOpen(true);
    void model.refreshStatus();
  };
  useEffect(() => {
    if (requiresModelCorrection(model.feedback)) openSettingsDialog();
  }, [failure?.at, failure?.code, model.feedback?.profileVersion]);
  useEffect(() => {
    const openSettings = () => openSettingsDialog();
    window.addEventListener("ai-novel:demo-model-required", openSettings);
    return () => window.removeEventListener("ai-novel:demo-model-required", openSettings);
  }, []);
  useEffect(() => {
    const key = "ai-novel:demo-visitor";
    const changed = (event: StorageEvent) => {
      if (event.key === key && event.newValue && event.newValue !== session.visitorId) window.location.reload();
    };
    window.addEventListener("storage", changed);
    return () => window.removeEventListener("storage", changed);
  }, [session.visitorId]);
const DESKTOP_RELEASES_URL = "https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/latest";
const DEFAULT_REPORT_URL = "https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/issues/new?labels=abuse-report&title=%5BDemo+%E8%BF%9D%E8%A7%84%E5%86%85%E5%AE%B9%E4%B8%BE%E6%8A%A5%5D";
  const reportUrl = session.compliance?.reportUrl || DEFAULT_REPORT_URL;
  const wipeHourLabel = String(session.compliance?.nightlyWipeHourUtc8 ?? 4).padStart(2, "0");

  const modelButtonLabel = model.phase === "loading"
    ? uiI18n.t("loadingModel", {ns: "demo"})
    : model.phase === "ready"
      ? model.mode === "hosted" && model.hosted
        ? uiI18n.t("hostedTopBarStatus", {
          ns: "demo",
          remaining: model.hosted.visitorRemainingRequests,
          total: model.hosted.visitorDailyRequests,
          remainingTokens: formatDemoTokenBudget(model.hosted.visitorRemainingTokens, i18n.language),
        })
        : uiI18n.t("byokTopBarStatus", {ns: "demo"})
      : model.hosted?.available
        ? uiI18n.t("connectOrTrialModel", {ns: "demo"})
        : uiI18n.t("connectModel", {ns: "demo"});

  return <DemoContext.Provider value={session}><DemoModelContext.Provider value={{ ...model, openSettings: openSettingsDialog }}>
    <div className="flex h-[100dvh] flex-col overflow-hidden bg-background">
      <div className="shrink-0 border-b border-border/50 bg-muted/45 px-4 py-1.5 text-xs text-muted-foreground backdrop-blur-sm">
        <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1">
          <span><UiText namespace="demo" messageKey="spaceRetention" values={{value1: (formatDateTime(session.expiresAt))}} /></span>
          {session.compliance?.nightlyWipeEnabled !== false ? (
            <span>{uiI18n.t("nightlyWipeNotice", { ns: "demo", hour: wipeHourLabel })}</span>
          ) : null}
          <span>{uiI18n.t("prohibitedContentNotice", { ns: "demo" })}</span>
          <a
            href={reportUrl}
            target="_blank"
            rel="noreferrer"
            className="underline underline-offset-4 hover:text-foreground"
          >
            {uiI18n.t("reportAbuseAction", { ns: "demo" })}
          </a>
          <Link className="underline underline-offset-4 hover:text-foreground" to="/novels">{uiI18n.t("readAndExport", {ns: "demo"})}</Link>
          <Button variant={model.phase === "ready" ? "ghost" : "secondary"} size="sm" className="h-7 px-2.5 text-xs" disabled={model.phase === "loading"} onClick={openSettingsDialog}>
            {modelButtonLabel}
          </Button>
          {model.notice || failure ? (
            <span role={failure ? "alert" : "status"} className={failure ? "text-destructive" : "text-foreground/80"}>
              {failure ? localizeMessage(failure.uiMessage, failure.message) : presentUiFeedback(model.notice)}
              {model.phase === "error" ? (
                <Button variant="ghost" size="sm" className="ml-1 h-6 px-2 text-xs" onClick={model.retry}>{uiI18n.t("retryConnection", {ns: "demo"})}</Button>
              ) : null}
            </span>
          ) : null}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-hidden">
        {pathname === "/" ? <Navigate to="/novels" replace /> : isDemoRouteAvailable(pathname) ? children : <main className="mx-auto max-w-lg space-y-5 px-6 py-20">
          <h1 className="text-2xl font-semibold">{uiI18n.t("startWithNovel", {ns: "demo"})}</h1>
          <p className="leading-7 text-muted-foreground">{uiI18n.t("spaceCapabilities", {ns: "demo"})}</p>
          <p className="text-sm leading-6 text-muted-foreground">{uiI18n.t("desktopUnlockHint", {ns: "demo"})}</p>
          <div className="flex flex-wrap items-center gap-3">
            <Button asChild><Link to="/novels">{uiI18n.t("openNovels", {ns: "demo"})}</Link></Button>
            <Button asChild variant="outline">
              <a href={DESKTOP_RELEASES_URL} target="_blank" rel="noreferrer">{uiI18n.t("downloadDesktop", {ns: "demo"})}</a>
            </Button>
          </div>
        </main>}
      </div>
    </div>
    <ModelSettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} />
  </DemoModelContext.Provider></DemoContext.Provider>;
}
