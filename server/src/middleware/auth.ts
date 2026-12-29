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

function cookieToken(req: Request): string {
  const value = req.headers.cookie?.split(";").map(part => part.trim()).find(part => part.startsWith(`${COOKIE_NAME}=`));
  try { return value ? decodeURIComponent(value.slice(COOKIE_NAME.length + 1)) : ""; } catch { return ""; }
}

export function isAccessAuthorized(req: Request): boolean {
  const expected = process.env.AI_NOVEL_ACCESS_TOKEN?.trim();
  // Access protection is opt-in: without a configured token the API keeps its previous open behavior.
  if (!expected) { return true; }
  const authorization = req.get("authorization");
  // Nginx HTTP Basic Auth adds an Authorization: Basic header to every proxied request,
  // so only an explicit Bearer header takes precedence; otherwise fall back to the session cookie.
  const token = authorization && !/^Basic\s/i.test(authorization.trim())
    ? /^Bearer\s+(.+)$/i.exec(authorization)?.[1] ?? ""
    : cookieToken(req);
  if (!token) { return false; }
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(token), digest(expected));
}

export function authMiddleware(req: Request, res: Response, next: NextFunction): void {
  const pathname = req.originalUrl.split("?")[0].replace(/\/$/, "");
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
