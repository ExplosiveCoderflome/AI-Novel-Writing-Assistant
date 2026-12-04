let visitorNamespace = "";
let installed = false;
export function demoVisitorId() { return visitorNamespace; }
export function demoScopedUrl(address: string) {
  if (!visitorNamespace || typeof window === "undefined") return address;
  const url = new URL(address, window.location.href);
  if (url.origin !== window.location.origin || !url.pathname.startsWith("/api/")) return address;
  url.searchParams.set("demoVisitorId", visitorNamespace);
  return url.href;
}
export function setDemoVisitorNamespace(id: string) {
  visitorNamespace = id;
  if (typeof window === "undefined") return;
  try { localStorage.setItem("ai-novel:demo-visitor", id); } catch { /* A private browsing session can still operate. */ }
  if (installed) return;
  installed = true;
  const original = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), window.location.href);
    if (!visitorNamespace || url.origin !== window.location.origin || !url.pathname.startsWith("/api/")) return original(input, init);
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    headers.set("X-Demo-Visitor", visitorNamespace);
    return original(input, { ...init, headers }).then(response => {
      if (response.status === 409) void response.clone().json().then(data => {
        if (data.code === "DEMO_SESSION_CHANGED") window.location.reload();
      }).catch(() => {});
      if (response.status === 412) void response.clone().json().then(data => {
        if (data.code === "DEMO_MODEL_REQUIRED") window.dispatchEvent(new Event("ai-novel:demo-model-required"));
      }).catch(() => {});
      return response;
    });
  };
}
export function scopedBrowserKey(key: string): string {
  return visitorNamespace ? `demo:${visitorNamespace}:${key}` : key;
}
