import { useEffect, useState, type ReactNode } from "react";
import { API_BASE_URL } from "@/lib/constants";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import LanguageSelect from "@/components/i18n/LanguageSelect";
import { useTranslation } from "@/i18n";
type AccessMessage = {key: "accessFailed" | "serviceUnavailable" | "tokenRequired"; text?: never} | {key?: never; text: string};

export default function AccessTokenGate({ children }: { children: ReactNode }) {
  const { t } = useTranslation(["bootstrap", "errors"]);
  const [state, setState] = useState<"checking" | "ready" | "required">("checking");
  const [token, setToken] = useState("");
  const [message, setMessage] = useState<AccessMessage | null>(null);
  const [busy, setBusy] = useState(false);
  async function connect(accessToken?: string, signal?: AbortSignal) {
    setBusy(true);
    try {
      const response = await fetch(`${API_BASE_URL}/access/session`, {
        method: accessToken ? "POST" : "GET", credentials: "include", cache: "no-store", signal,
        headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : undefined,
      });
      if (response.ok) { setToken(""); setState("ready"); setMessage(null); }
      else {
        const body = await response.json();
        setState("required");
        setMessage(typeof body.error === "string" && body.error ? {text: body.error} : {key: "accessFailed"});
      }
    } catch (error) {
      if (!signal?.aborted) { setState("required"); setMessage({key: "serviceUnavailable"}); }
    } finally { setBusy(false); }
  }
  useEffect(() => {
    const controller = new AbortController();
    void connect(undefined, controller.signal);
    const requireAccess = () => { setState("required"); setMessage({key: "tokenRequired"}); };
    window.addEventListener("ai-novel:access-required", requireAccess);
    return () => { controller.abort(); window.removeEventListener("ai-novel:access-required", requireAccess); };
  }, []);
  if (state === "ready") return children;
  return <main className="flex min-h-dvh items-center justify-center bg-background p-6">
    <form className="w-full max-w-sm space-y-4" onSubmit={event => { event.preventDefault(); void connect(token.trim()); }}>
      <div className="flex items-center justify-between gap-3"><h1 className="text-xl font-semibold">{t("accessTitle")}</h1><LanguageSelect compact /></div>
      {state === "checking" ? <p role="status">{t("accessChecking")}</p> : <>
        <p className="text-sm text-muted-foreground">{t("accessDescription")}</p>
        <label className="block space-y-2 text-sm">{t("accessToken")}<Input autoComplete="current-password" type="password" required value={token} onChange={event => setToken(event.target.value)} /></label>
        {message ? <p role="alert" className="text-sm text-destructive">{message.key ? t(message.key, {ns: "errors"}) : message.text}</p> : null}
        <Button disabled={busy} type="submit">{t(busy ? "accessBusy" : "accessConnect")}</Button>
      </>}
    </form>
  </main>;
}
