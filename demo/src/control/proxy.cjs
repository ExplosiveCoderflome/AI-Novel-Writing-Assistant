"use strict";

const http = require("node:http");
const { GatewayError } = require("./registry.cjs");

const hopHeaders = ["connection", "keep-alive", "proxy-authenticate", "proxy-authorization",
  "proxy-connection", "te", "trailer", "transfer-encoding", "upgrade"];

function forwardedHeaders(headers, removed) {
  const omit = new Set([...hopHeaders, ...removed,
    ...(headers.connection ?? "").toLowerCase().split(",").map(name => name.trim())]);
  return Object.fromEntries(Object.entries(headers).filter(([name]) =>
    !omit.has(name) && !name.startsWith("x-forwarded-")));
}

function proxyRequest(req, res, lease, expiresAt, upstreamPath, body) {
  let upstream;
  let upstreamResponse;
  let finished = false;
  let expiryTimer;
  const finish = () => {
    if (finished) return;
    finished = true;
    clearTimeout(expiryTimer);
    req.off("aborted", finish);
    res.off("close", finish);
    res.off("finish", finish);
    upstreamResponse?.destroy();
    upstream?.destroy();
    lease.release();
  };
  if (res.destroyed || req.aborted) { finish(); return; }
  req.once("aborted", finish);
  res.once("close", finish);
  res.once("finish", finish);
  // Long-lived SSE connections follow the same credential lifetime as new requests.
  function enforceExpiry() {
    const remaining = expiresAt - Date.now();
    if (remaining <= 0) { res.destroy(); finish(); return; }
    expiryTimer = setTimeout(enforceExpiry, Math.min(remaining, 2147483647));
    expiryTimer.unref();
  }
  enforceExpiry();
  if (finished) return;
  try {
    const headers = forwardedHeaders(req.headers,
      ["host", "cookie", "authorization", "forwarded", "x-real-ip", "x-demo-visitor", "origin", "referer", "expect"]);
    if (body.length || req.headers["content-length"] || req.headers["transfer-encoding"]) headers["content-length"] = String(body.length);
    headers.authorization = "Bearer " + lease.accessToken;
    upstream = http.request({ hostname: "127.0.0.1", port: lease.port, method: req.method,
      path: upstreamPath, headers, agent: false }, response => {
      upstreamResponse = response;
      if (res.destroyed) { finish(); return; }
      const safe = forwardedHeaders(response.headers, ["set-cookie", "set-cookie2", "cache-control",
        "access-control-allow-origin", "access-control-allow-credentials", "x-accel-buffering"]);
      safe["cache-control"] = "private, no-store";
      safe["x-accel-buffering"] = "no";
      res.writeHead(response.statusCode, safe);
      res.flushHeaders();
      response.once("error", () => res.destroy());
      response.pipe(res);
    });
    upstream.once("error", () => {
      if (!res.headersSent && !res.destroyed) {
        res.writeHead(502, { "content-type": "application/json; charset=utf-8", "cache-control": "private, no-store" });
        res.end(JSON.stringify({ success: false, code: "DEMO_INSTANCE_UNAVAILABLE", error: "体验工作区暂时无法连接。",
          uiMessage: {key: "demo:gateway.DEMO_INSTANCE_UNAVAILABLE"} }));
      } else if (!res.writableFinished) res.destroy();
      finish();
    });
    upstream.end(body);
  } catch (error) {
    finish();
    throw new GatewayError(502, "DEMO_INSTANCE_UNAVAILABLE", "体验工作区暂时无法连接。");
  }
}

module.exports = { proxyRequest };
