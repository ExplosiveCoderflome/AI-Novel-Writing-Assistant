"use strict";

const dns = require("node:dns/promises");
const https = require("node:https");
const { BlockList, isIP } = require("node:net");
const { Readable } = require("node:stream");

const DEFAULT_ALLOWED_PROVIDER_HOSTS = Object.freeze([
  "api.deepseek.com",
  "api-inference.modelscope.cn",
  "api.openai.com",
  "openrouter.ai",
  "api.siliconflow.cn",
]);

function problem(status, code, message) {
  return Object.assign(new Error(message), { status, statusCode: status, code });
}
function invalidEndpoint() { return problem(400, "DEMO_INVALID_ENDPOINT", "请填写可访问的公网 HTTPS 模型服务地址。"); }
function providerNotAllowed() { return problem(400, "DEMO_PROVIDER_NOT_ALLOWED", "公开体验空间仅支持白名单内的官方模型服务商，暂不支持自定义接口地址。"); }

function parseAllowedProviderHosts(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === "") {
    return [...DEFAULT_ALLOWED_PROVIDER_HOSTS];
  }
  const hosts = String(raw)
    .split(/[\s,;]+/)
    .map((item) => item.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, ""))
    .filter(Boolean);
  return [...new Set(hosts)];
}

function isAllowedProviderHost(hostname, allowedHosts = DEFAULT_ALLOWED_PROVIDER_HOSTS) {
  if (allowedHosts === null) return true;
  if (!Array.isArray(allowedHosts) || allowedHosts.length === 0) return false;
  const normalized = String(hostname ?? "").trim().toLowerCase().replace(/^\[|\]$/g, "");
  return allowedHosts.some((allowed) => String(allowed).trim().toLowerCase() === normalized);
}
const blocked4 = new BlockList();
for (const [ip, bits] of [
  ["0.0.0.0",8],["10.0.0.0",8],["100.64.0.0",10],["127.0.0.0",8],
  ["169.254.0.0",16],["172.16.0.0",12],["192.0.0.0",24],["192.0.2.0",24],
  ["192.88.99.0",24],["192.168.0.0",16],["198.18.0.0",15],["198.51.100.0",24],
  ["203.0.113.0",24],["224.0.0.0",4],["240.0.0.0",4],["168.63.129.16",32],
]) blocked4.addSubnet(ip, bits, "ipv4");
const global6 = new BlockList();
global6.addSubnet("2000::", 3, "ipv6");
const blocked6 = new BlockList();
for (const [ip,bits] of [["2001::",23],["2001:db8::",32],["2002::",16],["3fff::",20]]) {
  blocked6.addSubnet(ip, bits, "ipv6");
}

function publicAddress(address) {
  if (typeof address !== "string" || address.includes("%")) return false;
  const family = isIP(address);
  if (family === 4) return !blocked4.check(address, "ipv4");
  return family === 6 && global6.check(address, "ipv6") && !blocked6.check(address, "ipv6");
}

function normalizeProfile(input, options = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input) ||
      Object.keys(input).some(key => !["baseURL", "model", "contextWindow"].includes(key))) {
    throw problem(400, "DEMO_INVALID_PROFILE", "模型配置只包含服务地址、模型名称和上下文长度。");
  }
  if (typeof input.baseURL !== "string" || input.baseURL.length > 2048 ||
      /[\s\\#?]/.test(input.baseURL) || !/^https:\/\//i.test(input.baseURL)) throw invalidEndpoint();
  let url;
  try { url = new URL(input.baseURL); } catch { throw invalidEndpoint(); }
  if (url.protocol !== "https:" || url.port || url.username || url.password || !url.hostname ||
      !/^\/[A-Za-z0-9._~/-]*$/.test(url.pathname)) throw invalidEndpoint();
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) ? !publicAddress(host) : (!host.includes(".") || host.endsWith(".") ||
      /(?:^|\.)(localhost|local|internal|localdomain|onion|home\.arpa)$/i.test(host))) throw invalidEndpoint();
  const allowedHosts = options.allowedHosts === undefined ? DEFAULT_ALLOWED_PROVIDER_HOSTS : options.allowedHosts;
  if (allowedHosts !== null && !isAllowedProviderHost(host, allowedHosts)) {
    throw providerNotAllowed();
  }
  if (typeof input.model !== "string" || !input.model.trim() || input.model.length > 256 ||
      /[\x00-\x1f\x7f]/.test(input.model) || !Number.isSafeInteger(input.contextWindow) || input.contextWindow < 1) {
    throw problem(400, "DEMO_INVALID_PROFILE", "请填写有效的模型名称和上下文长度。");
  }
  return Object.freeze({ baseURL: url.href.replace(/\/+$/, ""), model: input.model.trim(), contextWindow: input.contextWindow });
}

async function resolveEndpoint(url, resolveHost = hostname => dns.lookup(hostname, { all: true, verbatim: true }), signal) {
  const host = new URL(url).hostname.replace(/^\[|\]$/g, "");
  if (isIP(host)) {
    if (!publicAddress(host)) throw invalidEndpoint();
    return [{ address: host, family: isIP(host) }];
  }
  const timeout = AbortSignal.timeout(8000);
  const stop = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let detach;
  try {
    stop.throwIfAborted();
    const abort = new Promise((_,reject) => {
      const listener = () => reject(invalidEndpoint());
      stop.addEventListener("abort", listener, { once:true });
      detach = () => stop.removeEventListener("abort", listener);
    });
    const addresses = await Promise.race([resolveHost(host), abort]);
    if (!Array.isArray(addresses) || !addresses.length || addresses.some(row => !row ||
        !publicAddress(row.address) || isIP(row.address) !== row.family)) throw invalidEndpoint();
    return addresses.map(({address, family}) => ({address, family}));
  } catch { throw invalidEndpoint(); }
  finally { detach?.(); }
}

// Keep the original hostname for TLS/SNI and Host, while using only the vetted DNS answer.
function sendPinned(url, options, addresses) {
  return new Promise((resolve, reject) => {
    const first = addresses[0];
    const request = https.request(url, { method:"POST", headers:options.headers, signal:options.signal,
      agent:false, rejectUnauthorized:true, autoSelectFamily:false, lookup(_host, lookupOptions, done) {
        if (lookupOptions.all) done(null, [first]);
        else done(null, first.address, first.family);
      },
    }, response => {
      resolve({ ok:response.statusCode >= 200 && response.statusCode < 300, status:response.statusCode,
        headers:{get:name=>response.headers[name.toLowerCase()]}, body:Readable.toWeb(response) });
    });
    request.on("error", reject);
    request.end(options.body);
  });
}

module.exports = {
  DEFAULT_ALLOWED_PROVIDER_HOSTS,
  parseAllowedProviderHosts,
  isAllowedProviderHost,
  normalizeProfile,
  resolveEndpoint,
  publicAddress,
  sendPinned,
  problem,
};
