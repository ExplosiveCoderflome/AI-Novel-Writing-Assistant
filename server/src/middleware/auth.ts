import type { NextFunction, Request, Response } from "express";
import { createHash, timingSafeEqual } from "node:crypto";

const COOKIE_NAME = "ai_novel_access";
const publicRequests = new Set([
  "GET /api/health", "GET /api/health/",
  "POST /api/auto-director/channel-callbacks/dingtalk",
  "POST /api/auto-director/channel-callbacks/wecom",
  "GET /api/auto-director/channel-callbacks/dingtalk/execute",
  "GET /api/auto-director/channel-callbacks/wecom/execute",
]);

function normalizePathname(originalUrl: string | undefined): string {
  return (originalUrl ?? "").split("?")[0].replace(/\/$/, "");
}

function isSessionEstablishmentRequest(req: Request): boolean {
  return req.method === "POST" && normalizePathname(req.originalUrl) === "/api/access/session";
}

function sessionBodyToken(req: Request): { provided: boolean; token: string } {
  if (!isSessionEstablishmentRequest(req)) {
    return { provided: false, token: "" };
  }
  const body = req.body;
  if (!body || typeof body !== "object" || Array.isArray(body) || !Object.prototype.hasOwnProperty.call(body, "token")) {
    return { provided: false, token: "" };
  }
  const rawToken = (body as Record<string, unknown>).token;
  return {
    provided: true,
    token: typeof rawToken === "string" ? rawToken.trim() : "",
  };
}

function cookieToken(req: Request): string {
  const value = req.headers.cookie?.split(";").map(part => part.trim()).find(part => part.startsWith(`${COOKIE_NAME}=`));
  try { return value ? decodeURIComponent(value.slice(COOKIE_NAME.length + 1)) : ""; } catch { return ""; }
}

export function isAccessAuthorized(req: Request): boolean {
  const expected = process.env.AI_NOVEL_ACCESS_TOKEN?.trim();
  // Access protection is opt-in: without a configured token the API keeps its previous open behavior.
  if (!expected) { return true; }
  const authorization = req.get("authorization")?.trim() ?? "";
  // Reverse proxies with HTTP Basic Auth (e.g. Nginx auth_basic) attach Authorization: Basic <token68>
  // to every proxied request. Only a missing/blank Authorization header or a valid single-credential
  // RFC 9110 token68 Basic header may fall back to the POST /api/access/session JSON body { token }
  // (when explicitly provided) or the session cookie. Explicit Bearer (including empty or invalid
  // tokens), other schemes (Digest, Token), and malformed/composite Basic headers always take
  // precedence and never fall back.
  const isBasicProxyAuth = /^Basic[ \t]+[A-Za-z0-9._~+/-]+=*$/i.test(authorization);
  let token: string;
  if (authorization && !isBasicProxyAuth) {
    token = /^Bearer[ \t]+(\S.*)$/i.exec(authorization)?.[1] ?? "";
  } else {
    const bodyAuth = sessionBodyToken(req);
    token = bodyAuth.provided ? bodyAuth.token : cookieToken(req);
  }
  if (!token) { return false; }
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(token), digest(expected));
}

export function authMiddleware(req: Request, res: Response, next: NextFunction): void {
  const pathname = normalizePathname(req.originalUrl);
  if (publicRequests.has(`${req.method} ${pathname}`)) { next(); return; }
  if (!isAccessAuthorized(req)) {
    res.status(401).json({ success: false, code: "ACCESS_TOKEN_REQUIRED", error: "请输入有效的访问令牌。", uiMessage: {key: "errors:tokenRequired"} });
    return;
  }
  next();
}

/** Browser sessions keep credentials out of URLs and support native EventSource. */
export function establishAccessSession(req: Request, res: Response): void {
  const token = process.env.AI_NOVEL_ACCESS_TOKEN?.trim();
  if (token) res.cookie(COOKIE_NAME, token, { httpOnly: true, sameSite: "strict", secure: req.secure, path: "/api" });
  res.setHeader("Cache-Control", "no-store");
  res.json({ success: true });
}
