import { useEffect, useRef, useState, type ReactNode } from "react";
import { API_BASE_URL } from "@/lib/constants";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useQueryClient } from "@tanstack/react-query";
import { DemoRuntime, type DemoSession } from "./demo/DemoRuntime";
import { setDemoVisitorNamespace } from "@/lib/demoSession";
import { useLocation, useNavigate } from "react-router-dom";

export default function AccessTokenGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<"checking" | "ready" | "required">("checking");
  const [token, setToken] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [demo, setDemo] = useState(false);
  const demoRef = useRef(false);
  const [demoSession, setDemoSession] = useState<DemoSession | null>(null);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  async function detectDemo(signal?: AbortSignal) {
    try {
      const response = await fetch(`${API_BASE_URL}/health`, {
        method: "GET", credentials: "include", cache: "no-store", signal,
      });
      if (!response.ok) return false;
      const body = await response.json();
      return body?.demo === true;
    } catch {
      return false;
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
      if (!response.ok) throw new Error(body.error ?? "体验空间暂时繁忙，请稍后重试。");
      if (!body.hasSession && !body.visitorId) { setState("required"); return true; }
      const visitorId = body.visitorId ?? body.visitor?.id;
      const expiresAt = body.expiresAt ?? body.visitor?.expiresAt;
      if (!visitorId || !expiresAt) throw new Error("无法读取体验空间，请重试。");
      setDemoVisitorNamespace(visitorId);
      const ready = await fetch(`${API_BASE_URL}/runtime/capabilities`, { credentials: "include", cache: "no-store", signal });
      if (!ready.ok) throw new Error("当前体验人数较多，请稍后重试。你的作品仍保存在原空间。");
      queryClient.clear();
      setDemoSession({visitorId, expiresAt}); setState("ready"); setMessage("");
      if (location.pathname === "/") navigate("/novels", { replace: true });
      return true;
    } catch (error) {
      if (!create && !demoRef.current) return false;
      if (!signal?.aborted) { setDemo(true); setState("required"); setMessage(error instanceof Error ? error.message : "连接失败，请重试。"); }
      return true;
    } finally { setBusy(false); }
  }
  async function connect(accessToken?: string, signal?: AbortSignal) {
    setBusy(true);
    try {
      const response = await fetch(`${API_BASE_URL}/access/session`, {
        method: accessToken ? "POST" : "GET", credentials: "include", cache: "no-store", signal,
        headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : undefined,
      });
      if (response.ok) { setToken(""); setState("ready"); setMessage(""); }
      else { setState("required"); setMessage((await response.json()).error ?? "连接失败，请重新输入访问令牌。"); }
    } catch (error) {
      if (!signal?.aborted) { setState("required"); setMessage("无法连接创作服务，请检查地址后重试。"); }
    } finally { setBusy(false); }
  }
  useEffect(() => {
    const controller = new AbortController();
    void detectDemo(controller.signal).then(async isDemo => {
      if (controller.signal.aborted) return;
      if (!isDemo || !(await enterDemo(false, controller.signal))) {
        if (!controller.signal.aborted) void connect(undefined, controller.signal);
      }
    });
    const requireAccess = () => { queryClient.clear(); setState("required"); setMessage(demoRef.current ? "体验会话已到期，请保存已下载的作品。" : "请输入有效的访问令牌。"); };
    window.addEventListener("ai-novel:access-required", requireAccess);
    return () => { controller.abort(); window.removeEventListener("ai-novel:access-required", requireAccess); };
  }, []);
  if (state === "ready") return demoSession ? <DemoRuntime key={demoSession.visitorId} session={demoSession}>{children}</DemoRuntime> : children;
  if (demo) return <main className="flex min-h-dvh items-center justify-center bg-background px-6 py-12">
    <div className="w-full max-w-md space-y-6">
      <h1 className="text-3xl font-semibold tracking-tight">写下你的第一部小说</h1>
      <p className="text-base leading-7 text-muted-foreground">创建个人体验空间，连接自己的模型 API Key，让 AI 帮你规划故事、写出章节，再编辑和导出作品。</p>
      <p className="text-sm leading-6 text-muted-foreground">无需注册。作品临时保存在当前浏览器对应的空间，请在保留期限内导出。清除浏览器 Cookie 后可能无法找回。</p>
      {message ? <p role="alert" className="text-sm leading-6 text-destructive">{message}</p> : null}
      <Button disabled={busy} onClick={() => void enterDemo(true)}>{busy ? "正在准备体验空间…" : "开始或继续体验"}</Button>
    </div>
  </main>;
  return <main className="flex min-h-dvh items-center justify-center bg-background p-6">
    <form className="w-full max-w-sm space-y-4" onSubmit={event => { event.preventDefault(); void connect(token.trim()); }}>
      <h1 className="text-xl font-semibold">连接写作工作台</h1>
      {state === "checking" ? <p role="status">正在连接创作服务…</p> : <>
        <p className="text-sm text-muted-foreground">输入部署者提供的访问令牌，查看小说并继续创作。</p>
        <label className="block space-y-2 text-sm">访问令牌<Input autoComplete="current-password" type="password" required value={token} onChange={event => setToken(event.target.value)} /></label>
        {message ? <p role="alert" className="text-sm text-destructive">{message}</p> : null}
        <Button disabled={busy} type="submit">{busy ? "连接中…" : "连接工作台"}</Button>
      </>}
    </form>
  </main>;
}
