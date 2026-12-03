import { ProxyAgent, Socks5ProxyAgent, type Dispatcher } from "undici";

export function normalizeModelProxyUrl(value: string): string {
  const input = value.trim().replace(/^socks5h:/i, "socks5:");
  if (!input) return "";

  const url = new URL(input);
  if (!["http:", "https:", "socks5:"].includes(url.protocol)
    || !url.hostname || url.username || url.password || url.search || url.hash
    || (url.pathname && url.pathname !== "/")) {
    throw new Error("请输入不含账号、密码和路径的 HTTP、HTTPS 或 SOCKS5 代理地址。");
  }
  return url.href.replace(/\/$/, "");
}

function bypassProxy(url: URL): boolean {
  const host = url.hostname.replace(/\.$/, "");
  return !["http:", "https:"].includes(url.protocol)
    || host === "localhost" || host.endsWith(".localhost")
    || /^127(?:\.\d{1,3}){3}$/.test(host) || host === "[::1]"
    || /^\[::ffff:7f[0-9a-f]{2}:/.test(host);
}

export function createModelFetch(readProxyUrl: () => Promise<string>): typeof fetch {
  let current: { url: string; dispatcher: Dispatcher } | undefined;

  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (bypassProxy(url)) return fetch(input, init);

    const proxyUrl = await readProxyUrl();
    if (current?.url !== proxyUrl) {
      const previous = current;
      current = proxyUrl ? {
        url: proxyUrl,
        dispatcher: proxyUrl.startsWith("socks5:")
          ? new Socks5ProxyAgent(proxyUrl)
          : new ProxyAgent(proxyUrl),
      } : undefined;
      void previous?.dispatcher.close().catch(() => undefined);
    }
    if (!current) return fetch(input, init);

    const proxied = { ...init, dispatcher: current.dispatcher };
    return fetch(input, proxied);
  };
}
