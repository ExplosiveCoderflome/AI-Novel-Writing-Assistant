import { Agent, ProxyAgent, Socks5ProxyAgent, type Dispatcher } from "undici";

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

const PRIVATE_HOST_SUFFIXES = [".localhost", ".local", ".internal", ".home.arpa"];

function isPrivateIpv4(host: string): boolean {
  const octets = host.split(".").map(Number);
  if (octets.length !== 4 || octets.some((value) => !Number.isInteger(value) || value < 0 || value > 255)) {
    return false;
  }
  const [first, second] = octets;
  return first === 0 || first === 10 || first === 127
    || (first === 100 && second >= 64 && second <= 127)
    || (first === 169 && second === 254)
    || (first === 172 && second >= 16 && second <= 31)
    || (first === 192 && second === 168);
}

function isPrivateIpv6(host: string): boolean {
  const match = /^\[([0-9a-f:.]+)\]$/i.exec(host);
  if (!match) return false;
  const address = match[1].toLowerCase();
  if (address === "::" || address === "::1") return true;

  const mappedIpv4 = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(address);
  if (mappedIpv4) return isPrivateIpv4(mappedIpv4[1]);

  const mappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(address);
  if (mappedHex) {
    const high = Number.parseInt(mappedHex[1], 16);
    const low = Number.parseInt(mappedHex[2], 16);
    return isPrivateIpv4(`${high >> 8}.${high & 0xff}.${low >> 8}.${low & 0xff}`);
  }

  const firstGroup = Number.parseInt(address.split(":")[0] || "0", 16);
  if (Number.isNaN(firstGroup)) return false;
  return (firstGroup & 0xfe00) === 0xfc00 || (firstGroup & 0xffc0) === 0xfe80;
}

function isPrivateHostname(host: string): boolean {
  if (PRIVATE_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) return true;
  return !host.includes(".") && !host.includes(":");
}

/** 本机、局域网与容器网络内的模型地址不经过代理，避免本机或自建 Ollama 被代理拦截。 */
export function shouldBypassModelProxy(input: string | URL): boolean {
  const url = typeof input === "string" ? new URL(input) : input;
  if (!["http:", "https:"].includes(url.protocol)) return true;
  const host = url.hostname.replace(/\.$/, "").toLowerCase();
  return isPrivateHostname(host) || isPrivateIpv4(host) || isPrivateIpv6(host);
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECT_HOPS = 5;
const CROSS_ORIGIN_STRIPPED_HEADERS = [
  "authorization",
  "x-api-key",
  "api-key",
  "cookie",
  "proxy-authorization",
] as const;

export interface ModelFetchOptions {
  defaultHeadersTimeoutMs?: number;
  defaultBodyTimeoutMs?: number;
}

export interface ModelFetchRequestInit extends RequestInit {
  /**
   * 仅当外层已通过显式 `init.signal` 对响应头与完整正文/流读取施加超过 undici 默认 300s
   * 的超时预算时显式启用，用于绕过 undici 默认 headersTimeout / bodyTimeout。
   */
  disableDefaultTimeouts?: boolean;
}

export type ModelFetch = (
  input: string | URL | Request,
  init?: ModelFetchRequestInit,
) => Promise<Response>;

function stripModelFetchInit(init?: ModelFetchRequestInit): RequestInit | undefined {
  if (!init || !("disableDefaultTimeouts" in init)) {
    return init;
  }
  const { disableDefaultTimeouts: _ignored, ...rest } = init;
  return rest;
}

function buildTimeoutOptions(headersTimeout?: number, bodyTimeout?: number): {
  headersTimeout?: number;
  bodyTimeout?: number;
} {
  return {
    ...(headersTimeout !== undefined ? { headersTimeout } : {}),
    ...(bodyTimeout !== undefined ? { bodyTimeout } : {}),
  };
}

function createProxyDispatcher(
  proxyUrl: string,
  timeoutOptions: { headersTimeout?: number; bodyTimeout?: number },
): Dispatcher {
  if (proxyUrl.startsWith("socks5:")) {
    return new Socks5ProxyAgent(proxyUrl, timeoutOptions);
  }
  return new ProxyAgent({ uri: proxyUrl, ...timeoutOptions });
}

export function createModelFetch(
  readProxyUrl: () => Promise<string>,
  options?: ModelFetchOptions,
): ModelFetch {
  const defaultTimeoutOptions = buildTimeoutOptions(
    options?.defaultHeadersTimeoutMs,
    options?.defaultBodyTimeoutMs,
  );
  const hasCustomDefaultTimeouts = Object.keys(defaultTimeoutOptions).length > 0;
  let current: {
    url: string;
    dispatcher?: Dispatcher;
    extendedTimeoutDispatcher?: Dispatcher;
  } | undefined;
  let directDefaultDispatcher: Dispatcher | undefined;
  let directExtendedTimeoutDispatcher: Dispatcher | undefined;

  const hasCallerDispatcher = (init?: RequestInit): boolean =>
    Boolean(init && typeof init === "object" && "dispatcher" in init && (init as { dispatcher?: unknown }).dispatcher !== undefined);

  const getDirectDispatcher = (allowExtendedTimeouts: boolean): Dispatcher | undefined => {
    if (allowExtendedTimeouts) {
      // Disable undici's default 300s headers/body timers only on explicit opt-in with caller-enforced init.signal.
      directExtendedTimeoutDispatcher ??= new Agent({ headersTimeout: 0, bodyTimeout: 0 });
      return directExtendedTimeoutDispatcher;
    }
    if (hasCustomDefaultTimeouts) {
      directDefaultDispatcher ??= new Agent(defaultTimeoutOptions);
      return directDefaultDispatcher;
    }
    return undefined;
  };

  const getProxyDispatcher = (proxyUrl: string, allowExtendedTimeouts: boolean): Dispatcher => {
    if (current?.url !== proxyUrl) {
      const previous = current;
      current = { url: proxyUrl };
      void previous?.dispatcher?.close().catch(() => undefined);
      void previous?.extendedTimeoutDispatcher?.close().catch(() => undefined);
    }
    if (allowExtendedTimeouts) {
      current.extendedTimeoutDispatcher ??= createProxyDispatcher(proxyUrl, { headersTimeout: 0, bodyTimeout: 0 });
      return current.extendedTimeoutDispatcher;
    }
    current.dispatcher ??= createProxyDispatcher(proxyUrl, defaultTimeoutOptions);
    return current.dispatcher;
  };

  async function dispatchSingle(
    input: string | URL | Request,
    url: URL,
    init: ModelFetchRequestInit | undefined,
    allowExtendedTimeouts: boolean,
  ): Promise<Response> {
    const cleanInit = stripModelFetchInit(init);
    if (hasCallerDispatcher(cleanInit)) {
      return fetch(input, cleanInit);
    }
    if (shouldBypassModelProxy(url)) {
      const dispatcher = getDirectDispatcher(allowExtendedTimeouts);
      return dispatcher ? fetch(input, { ...cleanInit, dispatcher } as RequestInit) : fetch(input, cleanInit);
    }

    const proxyUrl = await readProxyUrl();
    if (!proxyUrl) {
      const dispatcher = getDirectDispatcher(allowExtendedTimeouts);
      return dispatcher ? fetch(input, { ...cleanInit, dispatcher } as RequestInit) : fetch(input, cleanInit);
    }

    const dispatcher = getProxyDispatcher(proxyUrl, allowExtendedTimeouts);
    return fetch(input, { ...cleanInit, dispatcher } as RequestInit);
  }

  return async (input, init) => {
    // Evaluate BEFORE copying request.signal: per the Fetch spec every Request instance carries a non-null signal.
    const allowExtendedTimeouts = init?.disableDefaultTimeouts === true && init.signal != null;
    const requestedRedirect = init?.redirect ?? (input instanceof Request ? input.redirect : undefined);
    if (requestedRedirect === "error" || requestedRedirect === "manual") {
      const targetUrl = new URL(input instanceof Request ? input.url : input);
      return dispatchSingle(input, targetUrl, init, allowExtendedTimeouts);
    }

    const request = input instanceof Request ? input : null;
    let currentUrl = new URL(request ? request.url : (input as string | URL));
    let currentMethod = (init?.method ?? request?.method ?? "GET").toUpperCase();
    let currentHeaders = new Headers(init?.headers ?? request?.headers);
    let currentBody: RequestInit["body"] = init?.body !== undefined
      ? init.body
      : request?.body ?? undefined;
    const baseInit: ModelFetchRequestInit = { ...(init ?? {}) };
    delete baseInit.disableDefaultTimeouts;
    delete baseInit.method;
    delete baseInit.headers;
    delete baseInit.body;
    delete baseInit.redirect;
    if (baseInit.signal === undefined && request?.signal) {
      baseInit.signal = request.signal;
    }

    for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop += 1) {
      const response = await dispatchSingle(currentUrl, currentUrl, {
        ...baseInit,
        method: currentMethod,
        headers: currentHeaders,
        ...(currentBody !== undefined ? { body: currentBody } : {}),
        redirect: "manual",
      }, allowExtendedTimeouts);

      const location = response.headers.get("location");
      if (!REDIRECT_STATUSES.has(response.status) || !location) {
        return response;
      }

      await response.body?.cancel().catch(() => undefined);
      if (hop === MAX_REDIRECT_HOPS) {
        throw new TypeError("Too many redirects");
      }

      const nextUrl = new URL(location, currentUrl);
      if (!["http:", "https:"].includes(nextUrl.protocol)) {
        throw new TypeError("Unsupported redirect protocol");
      }

      const nextHeaders = new Headers(currentHeaders);
      if (nextUrl.origin !== currentUrl.origin) {
        for (const headerName of CROSS_ORIGIN_STRIPPED_HEADERS) {
          nextHeaders.delete(headerName);
        }
      }

      if (
        response.status === 303
        || ((response.status === 301 || response.status === 302) && currentMethod === "POST")
      ) {
        currentMethod = "GET";
        currentBody = undefined;
        nextHeaders.delete("content-type");
        nextHeaders.delete("content-length");
        nextHeaders.delete("transfer-encoding");
      } else if (typeof ReadableStream !== "undefined" && currentBody instanceof ReadableStream) {
        throw new TypeError("Cannot replay streaming request body across redirect");
      }

      currentUrl = nextUrl;
      currentHeaders = nextHeaders;
    }

    throw new TypeError("Too many redirects");
  };
}
