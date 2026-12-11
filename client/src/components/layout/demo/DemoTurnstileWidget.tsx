import { useEffect, useRef, useState } from "react";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";

interface TurnstileApi {
  render: (
    container: HTMLElement,
    options: {
      sitekey: string;
      callback?: (token: string) => void;
      "expired-callback"?: () => void;
      "error-callback"?: () => void;
      theme?: "auto" | "light" | "dark";
    },
  ) => string;
  remove: (widgetId: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SCRIPT_ID = "ai-novel-cf-turnstile-script";
const SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
const LOAD_TIMEOUT_MS = 6000;

function loadTurnstileScript(): Promise<TurnstileApi> {
  if (typeof window === "undefined") return Promise.reject(new Error("unavailable"));
  if (window.turnstile) return Promise.resolve(window.turnstile);
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) reject(err);
      else if (window.turnstile) resolve(window.turnstile);
      else reject(new Error("turnstile_missing"));
    };
    const timer = setTimeout(() => finish(new Error("turnstile_timeout")), LOAD_TIMEOUT_MS);
    let script = document.getElementById(SCRIPT_ID) as HTMLScriptElement | null;
    if (!script) {
      script = document.createElement("script");
      script.id = SCRIPT_ID;
      script.src = SCRIPT_SRC;
      script.async = true;
      script.defer = true;
      document.head.appendChild(script);
    }
    const onLoad = () => finish();
    const onError = () => finish(new Error("turnstile_error"));
    script.addEventListener("load", onLoad, { once: true });
    script.addEventListener("error", onError, { once: true });
  });
}

export function DemoTurnstileWidget({
  siteKey,
  onToken,
}: {
  siteKey: string;
  onToken: (token: string) => void;
}) {
  useUiTranslation("demo");
  const containerRef = useRef<HTMLDivElement | null>(null);
  const onTokenRef = useRef(onToken);
  onTokenRef.current = onToken;
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");

  useEffect(() => {
    let cancelled = false;
    let widgetId: string | null = null;
    setStatus("loading");
    onTokenRef.current("");

    void loadTurnstileScript()
      .then((api) => {
        if (cancelled || !containerRef.current) return;
        setStatus("ready");
        widgetId = api.render(containerRef.current, {
          sitekey: siteKey,
          theme: "auto",
          callback: (token) => onTokenRef.current(token),
          "expired-callback": () => onTokenRef.current(""),
          "error-callback": () => {
            onTokenRef.current("");
            if (!cancelled) setStatus("failed");
          },
        });
      })
      .catch(() => {
        if (!cancelled) setStatus("failed");
      });

    return () => {
      cancelled = true;
      if (widgetId && window.turnstile) {
        try {
          window.turnstile.remove(widgetId);
        } catch {
          // Ignore unmount cleanup errors.
        }
      }
    };
  }, [siteKey]);

  return (
    <div className="space-y-2">
      <div ref={containerRef} className="min-h-[65px]" />
      {status === "loading" ? (
        <p className="text-xs text-muted-foreground">{uiI18n.t("turnstileLoading", { ns: "demo" })}</p>
      ) : null}
      {status === "failed" ? (
        <p role="alert" className="text-xs leading-5 text-amber-700 dark:text-amber-400">
          {uiI18n.t("turnstileLoadFailed", { ns: "demo" })}
        </p>
      ) : null}
    </div>
  );
}
