import { timingSafeEqual } from "node:crypto";
import { Router, type Request } from "express";
import type { ApiResponse } from "@ai-novel/shared/types/api";
import type { DiagnosticsStatusSnapshot } from "@ai-novel/shared/diagnostics";
import { z } from "zod";
import { resolveDiagnosticsConfig } from "../config/diagnostics";
import { AppError } from "../middleware/errorHandler";
import { validate } from "../middleware/validate";
import { serverDiagnosticsRuntime } from "../platform/diagnostics";

const router = Router();

const telemetryToggleSchema = z.object({
  enabled: z.boolean(),
});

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
