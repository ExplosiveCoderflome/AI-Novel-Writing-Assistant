import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { API_BASE_URL, APP_RUNTIME } from "@/lib/constants";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import LanguageSelect from "@/components/i18n/LanguageSelect";
import { useTranslation, createUiMessageError, presentUiFeedback, type UiFeedback } from "@/i18n";
import { useQueryClient } from "@tanstack/react-query";
import { DemoRuntime, type DemoComplianceInfo, type DemoSession } from "./demo/DemoRuntime";
import { setDemoVisitorNamespace } from "@/lib/demoSession";
import { useLocation, useNavigate } from "react-router-dom";
import AppLaunchScreen from "./AppLaunchScreen";
import { preloadRouteForPath } from "@/router/preload";

const DEFAULT_DEMO_REPORT_URL =
  "https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/issues/new?labels=abuse-report&title=%5BDemo+%E8%BF%9D%E8%A7%84%E5%86%85%E5%AE%B9%E4%B8%BE%E6%8A%A5%5D";

interface HealthProbeResult {
  reachable: boolean;
  demo: boolean;
  accessAuthorized?: boolean;
}

export default function AccessTokenGate({ children }: { children: ReactNode }) {
  useUiTranslation("demo");
  const { t } = useTranslation(["bootstrap", "errors"]);
  const [state, setState] = useState<"checking" | "ready" | "required">("checking");
  const [token, setToken] = useState("");
  const [message, setMessage] = useState<UiFeedback | null>(null);
  const [busy, setBusy] = useState(false);
  const [demo, setDemo] = useState(false);
  const demoRef = useRef(false);
  const [demoSession, setDemoSession] = useState<DemoSession | null>(null);
  const [demoCompliance, setDemoCompliance] = useState<DemoComplianceInfo | null>(null);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const isDesktopRuntime = APP_RUNTIME === "desktop";

  async function probeHealth(signal?: AbortSignal): Promise<HealthProbeResult> {
    try {
      const response = await fetch(`${API_BASE_URL}/health`, {
        method: "GET",
        credentials: "include",
        cache: "no-store",
        signal,
      });
      if (!response.ok) return { reachable: false, demo: false };
      const body = await response.json();
      const accessAuthorized = typeof body?.data?.accessAuthorized === "boolean"
        ? body.data.accessAuthorized
        : undefined;
      return {
        reachable: true,
        demo: !isDesktopRuntime && body?.demo === true,
        accessAuthorized,
      };
    } catch {
      return { reachable: false, demo: false };
    }
  }
  async function enterDemo(create = false, signal?: AbortSignal) {
    setBusy(true);
    try {
      const response = await fetch(`${API_BASE_URL}/demo/${create ? "sessions" : "status"}`, {
        method: create ? "POST" : "GET", credentials: "include", cache: "no-store", signal,
      });
      if (!create && response.status === 404) return false;
      const body = await response.json();
      if (!create && body.demo !== true) return false;
      setDemo(true);
      demoRef.current = true;
      const compliance: DemoComplianceInfo | undefined = body.compliance && typeof body.compliance === "object"
        ? {
          reportUrl: typeof body.compliance.reportUrl === "string" ? body.compliance.reportUrl : DEFAULT_DEMO_REPORT_URL,
          nightlyWipeEnabled: body.compliance.nightlyWipeEnabled !== false,
          nightlyWipeHourUtc8: typeof body.compliance.nightlyWipeHourUtc8 === "number" ? body.compliance.nightlyWipeHourUtc8 : 4,
          nextWipeAt: typeof body.compliance.nextWipeAt === "string" ? body.compliance.nextWipeAt : null,
        }
        : undefined;
      if (compliance) setDemoCompliance(compliance);
      if (!response.ok) throw createUiMessageError(body.uiMessage ?? {key: "demo:spaceBusy", fallback: body.error ?? "体验空间暂时繁忙，请稍后重试。"});
      if (!body.hasSession && !body.visitorId) { setState("required"); return true; }
      const visitorId = body.visitorId ?? body.visitor?.id;
      const expiresAt = body.expiresAt ?? body.visitor?.expiresAt;
      if (!visitorId || !expiresAt) throw createUiMessageError({key: "demo:spaceUnreadable", fallback: "无法读取体验空间，请重试。"});
      setDemoVisitorNamespace(visitorId);
      const ready = await fetch(`${API_BASE_URL}/runtime/capabilities`, { credentials: "include", cache: "no-store", signal });
      if (!ready.ok) throw createUiMessageError({key: "demo:capacityBusy", fallback: "当前体验人数较多，请稍后重试。你的作品仍保存在原空间。"});
      queryClient.clear();
      setDemoSession({visitorId, expiresAt, compliance}); setState("ready"); setMessage(null);
      if (location.pathname === "/") navigate("/novels", { replace: true });
      return true;
    } catch (error) {
      if (!create && !demoRef.current) return false;
      if (!signal?.aborted) { setDemo(true); setState("required"); setMessage(error instanceof Error ? error : {key: "demo:connectionFailed"}); }
      return true;
    } finally { setBusy(false); }
  }
  async function connect(accessToken?: string, signal?: AbortSignal) {
    setBusy(true);
    try {
      const response = await fetch(`${API_BASE_URL}/access/session`, {
        method: accessToken ? "POST" : "GET",
        credentials: "include",
        cache: "no-store",
        signal,
        headers: accessToken ? { "Content-Type": "application/json" } : undefined,
        body: accessToken ? JSON.stringify({ token: accessToken }) : undefined,
      });
      if (response.ok) { setToken(""); setState("ready"); setMessage(null); }
      else {
        const body = await response.json();
        setState("required");
        setMessage(body.uiMessage ? {...body.uiMessage, fallback: body.error} : typeof body.error === "string" && body.error ? body.error : {key: "errors:accessFailed"});
      }
    } catch (error) {
      if (!signal?.aborted) { setState("required"); setMessage({key: "errors:serviceUnavailable"}); }
    } finally { setBusy(false); }
  }
  useEffect(() => {
    preloadRouteForPath(location.pathname);
    const controller = new AbortController();
    void probeHealth(controller.signal).then(async (probe) => {
      if (controller.signal.aborted) return;
      if (probe.demo) {
        preloadRouteForPath("/novels");
        const handled = await enterDemo(false, controller.signal);
        if (handled || controller.signal.aborted) return;
      }
      if (probe.reachable && probe.accessAuthorized === true) {
        setToken("");
        setState("ready");
        setMessage(null);
        return;
      }
      if (probe.reachable && probe.accessAuthorized === false) {
        setState("required");
        setMessage({ key: "errors:tokenRequired" });
        return;
      }
      if (!controller.signal.aborted) void connect(undefined, controller.signal);
    });
    const requireAccess = () => { queryClient.clear(); setState("required"); setMessage({key: demoRef.current ? "demo:sessionExpired" : "errors:tokenRequired"}); };
    window.addEventListener("ai-novel:access-required", requireAccess);
    return () => { controller.abort(); window.removeEventListener("ai-novel:access-required", requireAccess); };
  }, []);
  if (state === "ready") return demoSession ? <DemoRuntime key={demoSession.visitorId} session={demoSession}>{children}</DemoRuntime> : children;
  if (state === "checking") {
    return (
      <AppLaunchScreen
        title={t("startupTitle")}
        description={t("accessChecking")}
      />
    );
  }
  if (demo) return <main className="flex min-h-dvh items-center justify-center bg-background px-6 py-12">
    <div className="app-page-enter w-full max-w-md space-y-6 rounded-2xl bg-muted/25 p-8">
      <div className="flex items-center justify-between gap-3"><h1 className="text-3xl font-semibold tracking-tight">{uiI18n.t("welcome", {ns: "demo"})}</h1><LanguageSelect compact /></div>
      <p className="text-base leading-7 text-muted-foreground">{uiI18n.t("welcomeDescription", {ns: "demo"})}</p>
      <ul className="list-disc space-y-1.5 rounded-xl bg-muted/45 py-3.5 pl-8 pr-4 text-xs leading-5 text-muted-foreground">
        <li>{uiI18n.t("welcomeNoticeStorage", {ns: "demo"})}</li>
        <li>{uiI18n.t("welcomeNoticePrivacy", {ns: "demo"})}</li>
        <li>{uiI18n.t("welcomeNoticeUsage", {ns: "demo"})}</li>
        <li>{uiI18n.t("welcomeNoticeCompliance", {ns: "demo"})}</li>
      </ul>
      {message ? <p role="alert" className="text-sm leading-6 text-destructive">{presentUiFeedback(message)}</p> : null}
      <div className="flex flex-wrap items-center gap-3">
        <Button size="lg" className="w-full sm:w-auto" disabled={busy} onClick={() => void enterDemo(true)}>{busy ? uiI18n.t("preparingSpace", {ns: "demo"}) : uiI18n.t("enterSpace", {ns: "demo"})}</Button>
        <Button asChild size="lg" variant="outline" className="w-full sm:w-auto">
          <a href="https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/latest" target="_blank" rel="noreferrer">{uiI18n.t("downloadDesktop", {ns: "demo"})}</a>
        </Button>
      </div>
      <div className="flex justify-end">
        <a
          href={demoCompliance?.reportUrl || DEFAULT_DEMO_REPORT_URL}
          target="_blank"
          rel="noreferrer"
          className="text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground"
        >
          {uiI18n.t("reportAbuseAction", { ns: "demo" })}
        </a>
      </div>
    </div>
  </main>;
  return <main className="flex min-h-dvh items-center justify-center bg-background p-6">
    <form className="app-page-enter w-full max-w-sm space-y-4 rounded-2xl bg-muted/25 p-7" onSubmit={event => { event.preventDefault(); void connect(token.trim()); }}>
      <div className="flex items-center justify-between gap-3"><h1 className="text-xl font-semibold">{t("accessTitle")}</h1><LanguageSelect compact /></div>
      <p className="text-sm text-muted-foreground">{t("accessDescription")}</p>
      <label className="block space-y-2 text-sm">{t("accessToken")}<Input autoComplete="current-password" type="password" required value={token} onChange={event => setToken(event.target.value)} /></label>
      {message ? <p role="alert" className="text-sm text-destructive">{presentUiFeedback(message)}</p> : null}
      <Button disabled={busy} type="submit">{t(busy ? "accessBusy" : "accessConnect")}</Button>
    </form>
  </main>;
}
