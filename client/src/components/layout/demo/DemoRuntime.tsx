import { createContext, useContext, useEffect, type ReactNode } from "react";
import { Link, Navigate, useLocation } from "react-router-dom";
import { Button } from "@/components/ui/button";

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
  useEffect(() => {
    const key = "ai-novel:demo-visitor";
    try { localStorage.setItem(key, session.visitorId); } catch { /* Storage is optional. */ }
    const changed = (event: StorageEvent) => {
      if (event.key === key && event.newValue && event.newValue !== session.visitorId) window.location.reload();
    };
    window.addEventListener("storage", changed);
    return () => window.removeEventListener("storage", changed);
  }, [session.visitorId]);
  return <DemoContext.Provider value={session}>
    <div className="bg-muted/60 px-4 py-2 text-center text-sm text-muted-foreground" role="status">
      个人体验空间 · 保留至 {new Date(session.expiresAt).toLocaleString()} · 请及时导出作品
    </div>
    {pathname === "/" ? <Navigate to="/novels" replace /> : isDemoRouteAvailable(pathname) ? children : <main className="mx-auto max-w-lg space-y-5 px-6 py-20">
      <h1 className="text-2xl font-semibold">从小说创作开始体验</h1>
      <p className="leading-7 text-muted-foreground">体验空间提供小说规划、章节写作、编辑与导出。请从小说列表创建作品或继续写作。</p>
      <Button asChild><Link to="/novels">打开小说列表</Link></Button>
    </main>}
  </DemoContext.Provider>;
}
