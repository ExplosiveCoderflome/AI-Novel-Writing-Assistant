import { timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { Router, type Request } from "express";
import type { ApiResponse } from "@ai-novel/shared/types/api";
import {
  DIAGNOSTICS_FEEDBACK_LIMITS,
  DIAGNOSTIC_RESULT_CATEGORIES,
  sanitizeUserFeedbackText,
  type BugFeedbackSubmitResult,
  type DiagnosticsStatusSnapshot,
  type OneShotDiagnosticSendResult,
} from "@ai-novel/shared/diagnostics";
import { z } from "zod";
import { resolveDiagnosticsConfig } from "../config/diagnostics";
import { AppError } from "../middleware/errorHandler";
import { validate } from "../middleware/validate";
import { serverDiagnosticsRuntime } from "../platform/diagnostics";

const router = Router();

const telemetryToggleSchema = z.object({
  enabled: z.boolean(),
});

const oneShotDiagnosticSchema = z.object({
  source: z.string().trim().max(64).optional(),
  provider: z.string().trim().max(64).nullable().optional(),
  model: z.string().trim().max(96).nullable().optional(),
  category: z.enum(DIAGNOSTIC_RESULT_CATEGORIES).optional(),
  httpStatus: z.number().int().min(100).max(599).nullable().optional(),
  errorCode: z.string().trim().max(64).nullable().optional(),
  requestProtocol: z.string().trim().max(48).nullable().optional(),
  operation: z.string().trim().max(64).nullable().optional(),
}).strict();

const bugFeedbackSchema = z.object({
  description: z.string().trim()
    .min(DIAGNOSTICS_FEEDBACK_LIMITS.minDescriptionLength)
    .max(DIAGNOSTICS_FEEDBACK_LIMITS.maxDescriptionLength),
  contact: z.string().trim().max(DIAGNOSTICS_FEEDBACK_LIMITS.maxContactLength).optional(),
  includeDiagnosticsSummary: z.boolean().optional().default(true),
  source: z.string().trim().max(64).optional(),
  associatedEventId: z.string().trim().regex(/^[0-9a-f]{32}$/i).nullable().optional(),
}).strict();

interface RateLimitBucket {
  timestamps: number[];
}

function createSlidingWindowRateLimiter(maxRequests: number, windowMs: number) {
  const buckets = new Map<string, RateLimitBucket>();
  return {
    consume(key: string): { allowed: true } | { allowed: false; retryAfterSeconds: number } {
      const now = Date.now();
      const cutoff = now - windowMs;
      if (buckets.size > 500) {
        for (const [entryKey, entry] of buckets) {
          const active = entry.timestamps.filter((ts) => ts > cutoff);
          if (active.length === 0) {
            buckets.delete(entryKey);
          } else {
            entry.timestamps = active;
          }
        }
      }
      const bucket = buckets.get(key) ?? { timestamps: [] };
      const recent = bucket.timestamps.filter((ts) => ts > cutoff);
      if (recent.length >= maxRequests) {
        bucket.timestamps = recent;
        buckets.set(key, bucket);
        const oldest = recent[0] ?? now;
        const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
        return { allowed: false, retryAfterSeconds };
      }
      recent.push(now);
      bucket.timestamps = recent;
      buckets.set(key, bucket);
      return { allowed: true };
    },
    reset() {
      buckets.clear();
    },
  };
}

const sendOnceLimiter = createSlidingWindowRateLimiter(5, 60_000);
const feedbackLimiter = createSlidingWindowRateLimiter(3, 60_000);

export function resetDiagnosticsRateLimits(): void {
  sendOnceLimiter.reset();
  feedbackLimiter.reset();
}

export function normalizeClientIpForRateLimit(raw: string | undefined): string | null {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) {
    return null;
  }
  const version = isIP(trimmed);
  if (version === 0) {
    return null;
  }
  if (version === 4) {
    return trimmed;
  }
  let canonical: string;
  try {
    canonical = new URL(`http://[${trimmed}]`).hostname.slice(1, -1).toLowerCase();
  } catch {
    return null;
  }
  const mapped = /^::ffff:([0-9a-f]+):([0-9a-f]+)$/i.exec(canonical);
  if (mapped) {
    const hi = Number.parseInt(mapped[1], 16);
    const lo = Number.parseInt(mapped[2], 16);
    return [hi >> 8, hi & 255, lo >> 8, lo & 255].join(".");
  }
  if (canonical === "::1") {
    return "::1";
  }
  const [head, tail] = canonical.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const missing = Math.max(0, 8 - left.length - right.length);
  const expanded = [...left, ...Array<string>(missing).fill("0"), ...right];
  return `${expanded.slice(0, 4).join(":")}::/64`;
}

export function resolveRateLimitKey(req: Request): string {
  const peer = req.socket?.remoteAddress?.trim() || "";
  const normalizedPeer = normalizeClientIpForRateLimit(peer);
  const trustProxyFn = typeof req.app?.get === "function" ? req.app.get("trust proxy fn") : undefined;
  const hasXff = Boolean(req.get("x-forwarded-for")?.trim());
  if (!hasXff && typeof trustProxyFn === "function" && peer && trustProxyFn(peer, 0)) {
    const normalizedRealIp = normalizeClientIpForRateLimit(req.get("x-real-ip"));
    if (normalizedRealIp) {
      return normalizedRealIp;
    }
  }
  const normalizedReqIp = normalizeClientIpForRateLimit(req.ip);
  return normalizedReqIp || normalizedPeer || "local";
}

function extractVerificationToken(req: Request): string {
  const headerToken = req.get("x-diagnostics-token")?.trim();
  if (headerToken) {
    return headerToken;
  }
  const authorization = req.get("authorization");
  if (!authorization) {
    return "";
  }
  const match = /^Bearer\s+(.+)$/i.exec(authorization.trim());
  return match?.[1]?.trim() ?? "";
}

function tokensEqual(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) {
    return false;
  }
  return timingSafeEqual(a, b);
}

router.get("/status", (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const response: ApiResponse<DiagnosticsStatusSnapshot> = {
    success: true,
    data: serverDiagnosticsRuntime.getStatusSnapshot(),
  };
  res.status(200).json(response);
});

router.put("/telemetry", validate({ body: telemetryToggleSchema }), async (req, res, next) => {
  try {
    const config = resolveDiagnosticsConfig();
    if (config.runtime !== "desktop") {
      throw new AppError(
        "匿名诊断上报开关仅在桌面版设置中可用。",
        404,
        { uiMessage: { key: "serviceErrors:diagnosticsDesktopOnly" } },
      );
    }
    const snapshot = await serverDiagnosticsRuntime.setDesktopTelemetryEnabled(
      (req.body as z.infer<typeof telemetryToggleSchema>).enabled,
    );
    const response: ApiResponse<DiagnosticsStatusSnapshot> = {
      success: true,
      data: snapshot,
    };
    res.setHeader("Cache-Control", "no-store");
    res.status(200).json(response);
  } catch (error) {
    next(error);
  }
});

router.get("/export", (_req, res) => {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const markdown = serverDiagnosticsRuntime.exportIssueReport();
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Type", "text/markdown; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="ai-novel-diagnostics-${stamp}.md"`);
  res.status(200).send(markdown);
});

router.post("/send-once", validate({ body: oneShotDiagnosticSchema }), async (req, res, next) => {
  try {
    const rate = sendOnceLimiter.consume(resolveRateLimitKey(req));
    if (!rate.allowed) {
      res.setHeader("Retry-After", String(rate.retryAfterSeconds));
      throw new AppError(
        "操作过于频繁，请稍后再试。",
        429,
        { uiMessage: { key: "serviceErrors:diagnosticsRateLimited" } },
      );
    }
    const result = await serverDiagnosticsRuntime.sendOneShotDiagnostic(
      req.body as z.infer<typeof oneShotDiagnosticSchema>,
    );
    const response: ApiResponse<OneShotDiagnosticSendResult> = {
      success: true,
      data: result,
    };
    res.setHeader("Cache-Control", "no-store");
    res.status(200).json(response);
  } catch (error) {
    next(error);
  }
});

router.post("/feedback", validate({ body: bugFeedbackSchema }), async (req, res, next) => {
  try {
    const rate = feedbackLimiter.consume(resolveRateLimitKey(req));
    if (!rate.allowed) {
      res.setHeader("Retry-After", String(rate.retryAfterSeconds));
      throw new AppError(
        "操作过于频繁，请稍后再试。",
        429,
        { uiMessage: { key: "serviceErrors:diagnosticsRateLimited" } },
      );
    }
    const body = req.body as z.infer<typeof bugFeedbackSchema>;
    const sanitizedDescription = sanitizeUserFeedbackText(
      body.description,
      DIAGNOSTICS_FEEDBACK_LIMITS.maxDescriptionLength,
    );
    if (!sanitizedDescription) {
      throw new AppError(
        "请补充有效的问题描述后再提交。",
        400,
        { uiMessage: { key: "serviceErrors:diagnosticsFeedbackDescriptionRequired" } },
      );
    }
    const result = await serverDiagnosticsRuntime.submitBugFeedback({
      description: sanitizedDescription,
      contact: body.contact,
      includeDiagnosticsSummary: body.includeDiagnosticsSummary,
      source: body.source,
      associatedEventId: body.associatedEventId ?? null,
    });
    const response: ApiResponse<BugFeedbackSubmitResult> = {
      success: true,
      data: result,
    };
    res.setHeader("Cache-Control", "no-store");
    res.status(200).json(response);
  } catch (error) {
    next(error);
  }
});

router.post("/sentry-test", async (req, res, next) => {
  try {
    const expectedToken = resolveDiagnosticsConfig().testEventToken;
    if (!expectedToken) {
      throw new AppError(
        "诊断测试事件接口未启用，请先配置 SENTRY_TEST_EVENT_TOKEN。",
        403,
        { uiMessage: { key: "serviceErrors:diagnosticsTestDisabled" } },
      );
    }
    const providedToken = extractVerificationToken(req);
    if (!providedToken || !tokensEqual(providedToken, expectedToken)) {
      throw new AppError(
        "诊断测试事件验证口令无效。",
        401,
        { uiMessage: { key: "serviceErrors:diagnosticsTestUnauthorized" } },
      );
    }
    const result = await serverDiagnosticsRuntime.sendTestEvent("api-sentry-test");
    if (!result) {
      throw new AppError(
        "Sentry 尚未配置 DSN 或当前未处于启用状态。",
        503,
        { uiMessage: { key: "serviceErrors:diagnosticsSentryNotConfigured" } },
      );
    }
    const response: ApiResponse<{ eventId: string | null; release: string; environment: string }> = {
      success: true,
      data: result,
    };
    res.setHeader("Cache-Control", "no-store");
    res.status(200).json(response);
  } catch (error) {
    next(error);
  }
});

export default router;
