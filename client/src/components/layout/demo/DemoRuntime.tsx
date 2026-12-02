import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { Link, Navigate, useLocation } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { ModelSettingsDialog } from "@/pages/settings/models/ModelSettingsDialog";
import { DemoModelContext, useDemoModelConnection } from "./useDemoModelConnection";
import { requiresModelCorrection } from "@/lib/demo";

export interface DemoSession {
  visitorId: string;
  expiresAt: string;
}
const DemoContext = createContext<DemoSession | null>(null);
export function useDemoSession() { return useContext(DemoContext); }

const unavailable = ["/knowledge", "/settings", "/market-radar", "/comic", "/drama", "/book-analysis", "/auto-director", "/manuscripts", "/chat", "/chat-legacy", "/novels/import-manuscript", "/creative-hub", "/prompt-workbench"];
export function isDemoRouteAvailable(path: string) {
  return !unavailable.some(prefix => path === prefix || path.startsWith(`${prefix}/`));
}
export function DemoRuntime({ session, children }: { session: DemoSession; children: ReactNode }) {
  const { pathname } = useLocation();
  const model = useDemoModelConnection(session.visitorId);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const failure = model.feedback?.lastFailure;
  useEffect(() => {
    if (requiresModelCorrection(model.feedback)) setSettingsOpen(true);
  }, [failure?.at, failure?.code, model.feedback?.profileVersion]);
  useEffect(() => {
    const openSettings = () => setSettingsOpen(true);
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
  return <DemoContext.Provider value={session}><DemoModelContext.Provider value={{ ...model, openSettings: () => setSettingsOpen(true) }}>
    <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 bg-muted/60 px-4 py-2 text-sm text-muted-foreground">
      <span>个人体验空间 · 保留至 {new Date(session.expiresAt).toLocaleString()} · 请及时导出作品</span>
      <Link className="underline underline-offset-4 hover:text-foreground" to="/novels">阅读与导出</Link>
      <Button variant="ghost" size="sm" disabled={model.phase === "loading"} onClick={() => setSettingsOpen(true)}>
        {model.phase === "loading" ? "读取模型设置…" : model.phase === "ready" ? "模型设置" : "连接自己的模型"}
      </Button>
    </div>
    {model.notice || failure ? <div role={failure ? "alert" : "status"} className="flex flex-wrap items-center justify-center gap-2 px-4 py-2 text-sm text-muted-foreground">
      <span>{failure?.message ?? model.notice}</span>
      {model.phase === "error" ? <Button variant="ghost" size="sm" onClick={model.retry}>重新读取连接</Button> : null}
    </div> : model.phase === "setup" ? <p className="px-4 py-2 text-center text-sm text-muted-foreground">可先阅读与导出已保存作品；使用 AI 创作前请连接自己的模型。</p> : null}
    {pathname === "/" ? <Navigate to="/novels" replace /> : isDemoRouteAvailable(pathname) ? children : <main className="mx-auto max-w-lg space-y-5 px-6 py-20">
      <h1 className="text-2xl font-semibold">从小说创作开始体验</h1>
      <p className="leading-7 text-muted-foreground">体验空间提供小说规划、章节写作、编辑与导出。请从小说列表创建作品或继续写作。</p>
      <Button asChild><Link to="/novels">打开小说列表</Link></Button>
    </main>}
    <ModelSettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} />
  </DemoModelContext.Provider></DemoContext.Provider>;
}
