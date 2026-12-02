import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { Link, Navigate, useLocation } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { ModelSettingsDialog } from "@/pages/settings/models/ModelSettingsDialog";
import { DemoModelForm } from "./DemoModelForm";
import { DemoModelContext, useDemoModelConnection } from "./useDemoModelConnection";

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
  useEffect(() => {
    const key = "ai-novel:demo-visitor";
    const changed = (event: StorageEvent) => {
      if (event.key === key && event.newValue && event.newValue !== session.visitorId) window.location.reload();
    };
    window.addEventListener("storage", changed);
    return () => window.removeEventListener("storage", changed);
  }, [session.visitorId]);
  return <DemoContext.Provider value={session}><DemoModelContext.Provider value={model}>
    <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 bg-muted/60 px-4 py-2 text-sm text-muted-foreground">
      <span>个人体验空间 · 保留至 {new Date(session.expiresAt).toLocaleString()} · 请及时导出作品</span>
      {model.phase === "ready" ? <Button variant="ghost" size="sm" onClick={() => setSettingsOpen(true)}>模型设置</Button> : null}
    </div>
    {model.phase === "ready" && model.notice ? <p role="status" className="px-4 py-2 text-center text-sm text-muted-foreground">{model.notice}</p> : null}
    {model.phase !== "ready" ? <main className="mx-auto w-full max-w-lg space-y-6 px-6 py-12 sm:py-20">
      <h1 className="text-2xl font-semibold tracking-tight">连接你的写作模型</h1>
      {model.phase === "loading" ? <p role="status" className="text-sm text-muted-foreground">正在读取模型设置…</p> : <>
        {model.notice ? <p role="alert" className="text-sm leading-6 text-destructive">{model.notice}</p> : null}
        {model.phase === "error" ? <Button onClick={model.retry}>重新连接</Button> : <>
          <p className="leading-7 text-muted-foreground">输入你自己的 API Key，即可用 AI 规划小说、撰写章节。</p>
          <DemoModelForm />
        </>}
      </>}
    </main> : pathname === "/" ? <Navigate to="/novels" replace /> : isDemoRouteAvailable(pathname) ? children : <main className="mx-auto max-w-lg space-y-5 px-6 py-20">
      <h1 className="text-2xl font-semibold">从小说创作开始体验</h1>
      <p className="leading-7 text-muted-foreground">体验空间提供小说规划、章节写作、编辑与导出。请从小说列表创建作品或继续写作。</p>
      <Button asChild><Link to="/novels">打开小说列表</Link></Button>
    </main>}
    <ModelSettingsDialog open={model.phase === "ready" && settingsOpen} onOpenChange={setSettingsOpen} />
  </DemoModelContext.Provider></DemoContext.Provider>;
}
