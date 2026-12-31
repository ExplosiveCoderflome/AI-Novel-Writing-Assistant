import { execFile } from "node:child_process";
import { promisify } from "node:util";

const runFile = promisify(execFile);

function localProxy(settings: Map<string, string>, protocol: "HTTP" | "HTTPS") {
  if (settings.get(protocol + "Enable") !== "1") return;
  const host = settings.get(protocol + "Proxy")?.toLowerCase();
  const port = Number(settings.get(protocol + "Port"));
  if (!host || !["127.0.0.1", "localhost", "::1", "[::1]"].includes(host)
    || !Number.isInteger(port) || port < 1 || port > 65535) return;
  // HTTPSProxy is the HTTP CONNECT endpoint for HTTPS destinations.
  return "http://" + (host === "::1" ? "[::1]" : host) + ":" + port;
}

// Only modify the environment of this OpenCode invocation.
export async function applyOpenCodeProxy(env: NodeJS.ProcessEnv, signal: AbortSignal) {
  for (const key of ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY"]) {
    const value = process.env[key.toLowerCase()] || env[key];
    if (value) env[key] = env[key.toLowerCase()] = value;
  }
  if (process.platform !== "darwin" || env.HTTP_PROXY || env.HTTPS_PROXY || env.ALL_PROXY || env.NO_PROXY === "*") return;

  let output: string;
  try {
    const { stdout } = await runFile("/usr/sbin/scutil", ["--proxy"], {
      env: { LC_ALL: "C" }, encoding: "utf8", timeout: 1500, maxBuffer: 64 * 1024, signal,
    });
    output = stdout;
  } catch (error) {
    signal.throwIfAborted();
    // scutil errors can include its full output. Never log the environment or the proxy list.
    console.warn("[local-opencode] Cannot read system proxy settings", (error as NodeJS.ErrnoException).code);
    return;
  }

  const settings = new Map<string, string>();
  for (const [, key, value] of output.matchAll(/^  (\w+) : (\S+)$/gm)) settings.set(key, value);
  if (settings.get("ProxyAutoConfigEnable") === "1" || settings.get("ProxyAutoDiscoveryEnable") === "1") return;
  const http = localProxy(settings, "HTTP");
  const https = localProxy(settings, "HTTPS");
  if (!http && !https) return;
  if (http) env.HTTP_PROXY = env.http_proxy = http;
  if (https) env.HTTPS_PROXY = env.https_proxy = https;

  const bypass = new Set(["localhost", "127.0.0.1", "::1", "[::1]", ".localhost", ".local", ".internal", ".home.arpa"]);
  const exceptions = output.match(/^  ExceptionsList : <array> \{([\s\S]*?)^  \}/m)?.[1] ?? "";
  for (const [, host] of exceptions.matchAll(/^\s*\d+ : (\S+)$/gm)) {
    if (host !== "<local>") bypass.add(host.replace(/^\*\./, "."));
  }
  if (env.NO_PROXY) bypass.add(env.NO_PROXY);
  env.NO_PROXY = env.no_proxy = [...bypass].join(",");
}
