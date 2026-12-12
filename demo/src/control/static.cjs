"use strict";

const { createReadStream } = require("node:fs");
const {createHash} = require("node:crypto");
const htmlPolicies = new Map();
const { readFile, realpath, stat } = require("node:fs/promises");
const path = require("node:path");
const { GatewayError } = require("./registry.cjs");

const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css",
  ".json": "application/json", ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml",
  ".ico": "image/x-icon", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
  ".webp": "image/webp", ".avif": "image/avif", ".woff": "font/woff", ".woff2": "font/woff2",
  ".ttf": "font/ttf", ".txt": "text/plain; charset=utf-8", ".wasm": "application/wasm" };

async function sendFile(req, res, filename, { allowTurnstile = false } = {}) {
  const info = await stat(filename);
  if (!info.isFile()) throw new GatewayError(404, "NOT_FOUND", "文件不存在。");
  res.setHeader("Content-Type", types[path.extname(filename).toLowerCase()] ?? "application/octet-stream");
  if (path.extname(filename) === ".html") {
    const cacheKey = `${filename}:${allowTurnstile ? "turnstile" : "strict"}`;
    let policy = htmlPolicies.get(cacheKey);
    if (!policy || policy.mtime !== info.mtimeMs) {
      const html = await readFile(filename, "utf8");
      const hashes = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)]
        .filter(match => match[1].trim())
        .map(match => "'sha256-" + createHash("sha256").update(match[1].replace(/\r\n?/g, "\n")).digest("base64") + "'");
      const scriptSrc = ["'self'", ...(allowTurnstile ? ["https://challenges.cloudflare.com"] : []), ...hashes].join(" ");
      const directives = [
        "default-src 'self'", "frame-ancestors 'none'", "base-uri 'self'", "object-src 'none'",
        "script-src " + scriptSrc, "style-src 'self' 'unsafe-inline'",
        ...(allowTurnstile ? ["frame-src https://challenges.cloudflare.com"] : []),
        "img-src 'self' data: blob: https:", "font-src 'self' data:", "worker-src 'self' blob:",
        "form-action 'self'"
      ];
      policy = { mtime: info.mtimeMs, header: directives.join("; ") };
      htmlPolicies.set(cacheKey, policy);
    }
    res.setHeader("Content-Security-Policy", policy.header);
  }
  res.setHeader("Content-Length", info.size);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "private, no-store");
  if (req.method === "HEAD") { res.end(); return; }
  const stream = createReadStream(filename);
  res.once("close", () => stream.destroy());
  stream.on("error", () => res.destroy());
  stream.pipe(res);
}

async function serveStatic(config, req, res, pathname) {
  if (req.method !== "GET" && req.method !== "HEAD") throw new GatewayError(405, "METHOD_NOT_ALLOWED", "此页面仅支持读取。");
  try {
    if (pathname === "/demo-admin") {
      await sendFile(req, res, config.adminPagePath ?? path.join(config.rootDir, "demo/public/admin.html"));
      return;
    }
    const root = await realpath(config.clientDir);
    const requested = path.resolve(root, "." + pathname);
    const contains = target => {
      const rel = path.relative(root, target);
      return rel !== ".." && !rel.startsWith(".." + path.sep) && !path.isAbsolute(rel);
    };
    if (!contains(requested)) throw new GatewayError(404, "NOT_FOUND", "文件不存在。");
    let file;
    try {
      file = await realpath(requested);
      if (!contains(file)) throw new GatewayError(404, "NOT_FOUND", "文件不存在。");
      if ((await stat(file)).isDirectory()) file = await realpath(path.join(root, "index.html"));
    } catch (error) {
      if (error.code !== "ENOENT" || path.extname(pathname)) throw error;
      file = await realpath(path.join(root, "index.html"));
    }
    if (!contains(file)) throw new GatewayError(404, "NOT_FOUND", "文件不存在。");
    const allowTurnstile = Boolean(
      typeof config.turnstileSiteKey === "string" && config.turnstileSiteKey.trim()
      && typeof config.turnstileSecretKey === "string" && config.turnstileSecretKey.trim(),
    );
    await sendFile(req, res, file, { allowTurnstile });
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR")
      throw new GatewayError(404, "NOT_FOUND", "页面或文件不存在。");
    throw error;
  }
}

module.exports = { serveStatic };
