"use strict";
const { isIP } = require("node:net");
const { GatewayError } = require("./registry.cjs");

function address(value) {
  if (!isIP(value ?? "")) return null;
  if (isIP(value) === 4) return value;
  const canonical = new URL("http://[" + value + "]").hostname.slice(1, -1);
  const mapped = /^::ffff:([0-9a-f]+):([0-9a-f]+)$/.exec(canonical);
  if (!mapped) return canonical;
  const hi = parseInt(mapped[1], 16), lo = parseInt(mapped[2], 16);
  return [hi >> 8, hi & 255, lo >> 8, lo & 255].join(".");
}

function visitorNetwork(req, config) {
  let ip = address(req.socket.remoteAddress);
  if (config.trustedProxy && ip === address(config.trustedProxy)) {
    ip = address(req.headers["x-real-ip"]);
    if (!ip) throw new GatewayError(400, "DEMO_NETWORK_REQUIRED", "无法确认访问来源，请检查反向代理配置。");
  }
  if (!ip) throw new GatewayError(400, "DEMO_NETWORK_REQUIRED", "无法确认访问来源。");
  if (isIP(ip) === 4) return ip;
  const [head, tail] = ip.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  return [...left, ...Array(8 - left.length - right.length).fill("0"), ...right].slice(0, 4).join(":") + "::/64";
}
module.exports = {visitorNetwork};
