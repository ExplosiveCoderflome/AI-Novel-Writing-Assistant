import type { RequestHandler } from "express";
import { MODEL_ROUTE_TASK_TYPES } from "../../../llm/modelRouter";
import { DEMO_AI_DISABLED_CODE, DEMO_EXPORT_DISABLED_CODE } from "./config";

/** Areas visitors can browse (GET/HEAD) in the showcase sandbox. */
const showcaseReadAreas = new Set([
  "novels",
  "novel-workflows",
  "director-next",
  "creation-studio",
  "base-characters",
  "outlines",
  "genres",
  "story-modes",
  "worlds",
  "writing-formula",
  "title-library",
  "style-profiles",
  "style-templates",
  "style-bindings",
  "style-recommendations",
  "anti-ai-rules",
  "tasks",
]);

const readonlySettings = new Set([
  "/settings/llm-selection",
  "/settings/world-generation-timeout",
  "/settings/style-engine-runtime",
  "/settings/auto-director/issue-policy",
  "/settings/auto-director/chapter-budget",
  "/settings/auto-director/approval-preferences",
  "/settings/auto-director/pending-review-auto-promotion",
]);

const safeReadPaths = new Set([
  "/health",
  "/diagnostics/status",
  "/runtime/capabilities",
  "/access/session",
  "/settings/quick-setup/status",
  "/onboarding/first-novel",
  "/assistant-sessions/retention-policy",
  "/assistant-sessions/vision-capability",
]);

const assistantSessionReadPattern = /^\/assistant-sessions\/(book_opening|book_edit|outline_workbench)\/[^/]+\/sessions(?:\/[^/]+)?$/;

const exportPathPattern = /(?:^|\/)(?:exports?|export-saved-draft|export-as-document|export-jobs|artifacts|archive)(?:\/|$)/i;

const aiAreaSet = new Set([
  "llm",
  "llm-live",
  "chat",
  "creative-hub",
  "agent-runs",
  "director-next",
  "novel-workflows",
  "creation-studio",
  "assistant-sessions",
  "character-conversations",
  "style-extractions",
  "style-extraction-tasks",
  "style-detection",
  "style-recommendations",
  "auto-director",
  "book-analysis",
]);

const transportFields = new Set([
  "authmode",
  "authorization",
  "headers",
  "defaultheaders",
  "modelkwargs",
  "requestprotocol",
  "proxy",
  "proxyurl",
  "apikey",
  "secret",
  "password",
  "accesstoken",
  "callbacktoken",
]);

/**
 * Explicit allowlist of non-AI manual CRUD mutations permitted inside each visitor's
 * isolated SQLite sandbox (edit prose, delete chapters, edit metadata/characters/worlds/volumes/styles).
 * Any mutation outside this allowlist is denied by default.
 */
function isAllowedManualEdit(method: string, normalizedPath: string): boolean {
  if (method === "POST" && (normalizedPath === "/diagnostics/send-once" || normalizedPath === "/diagnostics/feedback")) {
    return true;
  }

  // Novel basic metadata update / delete (never POST /novels which may trigger AI recommendation).
  if ((method === "PUT" || method === "PATCH" || method === "DELETE") && /^\/novels\/[^/]+$/.test(normalizedPath)) {
    return true;
  }

  // Chapter manual CRUD & manual snapshots (never generate/review/repair/audit/rewrite/polish/stream/plan/summary).
  if (method === "POST" && /^\/novels\/[^/]+\/chapters$/.test(normalizedPath)) return true;
  if ((method === "PUT" || method === "PATCH" || method === "DELETE") && /^\/novels\/[^/]+\/chapters\/[^/]+$/.test(normalizedPath)) {
    return true;
  }
  if ((method === "POST" || method === "DELETE") && /^\/novels\/[^/]+\/chapters\/[^/]+\/snapshots(?:\/[^/]+)?$/.test(normalizedPath)) {
    return true;
  }
  if ((method === "POST" || method === "PUT") && /^\/novels\/[^/]+\/chapters\/[^/]+\/snapshots\/[^/]+\/restore$/.test(normalizedPath)) {
    return true;
  }

  // Character & relation manual CRUD.
  if (method === "POST" && /^\/novels\/[^/]+\/(?:characters|character-relations)$/.test(normalizedPath)) return true;
  if ((method === "PUT" || method === "PATCH" || method === "DELETE") && /^\/novels\/[^/]+\/(?:characters|character-relations)\/[^/]+$/.test(normalizedPath)) {
    return true;
  }

  // Volume / outline / bible / book-contract / story-macro / world-slice / plot-beats / payoff manual edits.
  if ((method === "PUT" || method === "PATCH") && /^\/novels\/[^/]+\/(?:volumes|book-contract|bible|story-macro|world-slice)$/.test(normalizedPath)) {
    return true;
  }
  if ((method === "PUT" || method === "PATCH" || method === "DELETE") && /^\/novels\/[^/]+\/(?:volumes|plot-beats|payoff-ledger)\/[^/]+$/.test(normalizedPath)) {
    return true;
  }
  if (method === "POST" && /^\/novels\/[^/]+\/plot-beats$/.test(normalizedPath)) return true;

  // World manual editing (never /generate, /refine, /axioms/suggest, /consistency/check, /deepening/*, /import).
  if (method === "POST" && normalizedPath === "/worlds") return true;
  if ((method === "PUT" || method === "PATCH" || method === "DELETE") && /^\/worlds\/[^/]+$/.test(normalizedPath)) {
    return true;
  }
  if (method === "PUT" && /^\/worlds\/[^/]+\/(?:axioms|layers\/[^/]+)$/.test(normalizedPath)) {
    return true;
  }

  // Base character library manual CRUD.
  if (method === "POST" && normalizedPath === "/base-characters") return true;
  if ((method === "PUT" || method === "PATCH" || method === "DELETE") && /^\/base-characters\/[^/]+$/.test(normalizedPath)) {
    return true;
  }

  // Style engine manual profile/rule/binding CRUD (never from-book-analysis, from-brief, from-extraction, test-write, ai-draft).
  if (method === "POST" && (normalizedPath === "/style-profiles" || normalizedPath === "/style-profiles/from-template" || normalizedPath === "/anti-ai-rules" || normalizedPath === "/style-bindings")) {
    return true;
  }
  if ((method === "PUT" || method === "PATCH" || method === "DELETE") && /^\/(?:style-profiles|anti-ai-rules|style-bindings)\/[^/]+$/.test(normalizedPath)) {
    return true;
  }

  // Title library manual CRUD (never generate).
  if (method === "POST" && normalizedPath === "/title-library") return true;
  if ((method === "PUT" || method === "PATCH" || method === "DELETE") && /^\/title-library\/[^/]+$/.test(normalizedPath)) {
    return true;
  }

  return false;
}

/** Only inspect structured fields. Story text may contain URLs and model names. */
function invalidTransport(input: unknown, options?: { allowDiagnosticModelTags?: boolean }): boolean {
  const queue = [input];
  while (queue.length) {
    const value = queue.pop();
    if (!value || typeof value !== "object") continue;
    for (const [field, child] of Object.entries(value)) {
      const key = field.replace(/[^a-z0-9]/gi, "").toLowerCase();
      if (
        (transportFields.has(key) && !(options?.allowDiagnosticModelTags && key === "requestprotocol"))
        || key.endsWith("apikey")
        || key.endsWith("baseurl")
        || key.endsWith("endpoint")
        || key.endsWith("webhookurl")
      ) {
        return true;
      }
      if (!options?.allowDiagnosticModelTags && (key === "provider" || key === "model") && typeof child === "string" && child.trim().length > 0) {
        return true;
      }
      if (child && typeof child === "object") queue.push(child);
    }
  }
  return false;
}

/**
 * Mounted after internal authentication in demo-sandbox deployments.
 * Showcase mode is an editable per-visitor sandbox with zero AI generation and zero file exports.
 * Everything outside explicit read/manual-edit allowlists is denied by default.
 */
export const demoRequestPolicy: RequestHandler = (req, res, next) => {
  const denyFeature = () => {
    res.status(403).json({
      success: false,
      code: "DEMO_FEATURE_DISABLED",
      error: "此功能未在在线演示中开放，下载本地版即可完整使用。",
      uiMessage: { key: "demo:gateway.DEMO_FEATURE_DISABLED" },
    });
  };
  const denyAi = () => {
    res.status(403).json({
      success: false,
      code: DEMO_AI_DISABLED_CODE,
      error: "在线演示不提供 AI 生成，下载本地版填入自己的 API Key 即可完整使用。",
      uiMessage: { key: "demo:gateway.DEMO_AI_DISABLED" },
    });
  };
  const denyExport = () => {
    res.status(403).json({
      success: false,
      code: DEMO_EXPORT_DISABLED_CODE,
      error: "在线演示不提供文件导出，下载本地版即可完整使用导出功能。",
      uiMessage: { key: "demo:gateway.DEMO_EXPORT_DISABLED" },
    });
  };

  const normalizedPath = req.path.toLowerCase().replace(/\/+$/, "") || "/";
  const method = req.method.toUpperCase();
  const reading = method === "GET" || method === "HEAD";
  const segments = normalizedPath.split("/");
  const area = segments[1] ?? "";

  // 1. All export and artifact endpoints are disabled in showcase mode (GET or POST).
  if (area === "comic" || area === "drama" || area === "manuscripts" || area === "book-analysis" || area === "knowledge" || area === "images" || area === "market-radar" || area === "prompt-workbench") {
    if (exportPathPattern.test(normalizedPath)) {
      denyExport();
      return;
    }
    denyFeature();
    return;
  }
  if (exportPathPattern.test(normalizedPath)) {
    denyExport();
    return;
  }

  const isDiagnosticPost = method === "POST"
    && (normalizedPath === "/diagnostics/send-once" || normalizedPath === "/diagnostics/feedback");

  // 2. Reject any request attempting to smuggle model transport or provider credentials.
  if (
    invalidTransport(req.body, { allowDiagnosticModelTags: isDiagnosticPost })
    || invalidTransport(req.query, { allowDiagnosticModelTags: isDiagnosticPost })
  ) {
    denyAi();
    return;
  }

  // 3. Safe read-only endpoints for browsing showcase layers and UI bootstrap.
  if (reading) {
    if (normalizedPath === "/llm-live/stream" || normalizedPath.endsWith("/stream") || normalizedPath.endsWith("/generation-stream")) {
      res.status(204).end();
      return;
    }
    if (normalizedPath === "/settings/llm-selection") {
      res.json({ success: true, data: null });
      return;
    }
    if (normalizedPath === "/settings/api-keys") {
      res.json({ success: true, data: [] });
      return;
    }
    if (normalizedPath === "/llm/providers") {
      res.json({ success: true, data: {} });
      return;
    }
    if (normalizedPath === "/llm/model-routes/presets") {
      res.json({ success: true, data: [] });
      return;
    }
    if (normalizedPath === "/llm/model-routes") {
      const effectiveRoutes = MODEL_ROUTE_TASK_TYPES.map((taskType) => ({
        taskType,
        source: "default" as const,
        provider: "",
        model: "",
        temperature: 0.7,
        maxTokens: null,
        requestProtocol: "auto" as const,
        structuredResponseFormat: "auto" as const,
        reasoningEffort: null,
        available: false,
        missingConfigReasons: ["missing_provider", "missing_model"],
      }));
      res.json({
        success: true,
        data: {
          taskTypes: MODEL_ROUTE_TASK_TYPES,
          useProviderDefaultOutputLimit: false,
          routes: [],
          effectiveRoutes,
        },
      });
      return;
    }
    if (
      safeReadPaths.has(normalizedPath)
      || readonlySettings.has(normalizedPath)
      || assistantSessionReadPattern.test(normalizedPath)
      || showcaseReadAreas.has(area)
    ) {
      next();
      return;
    }
    denyFeature();
    return;
  }

  // 4. Explicit manual CRUD edits allowed on the visitor's own isolated sandbox DB.
  if (isAllowedManualEdit(method, normalizedPath)) {
    next();
    return;
  }

  // 5. All other mutations are denied by default (AI endpoints receive explicit DEMO_AI_DISABLED).
  if (
    aiAreaSet.has(area)
    || area === "novels"
    || area === "worlds"
    || area === "outlines"
    || area === "style-profiles"
    || area === "anti-ai-rules"
    || area === "title-library"
    || area === "tasks"
  ) {
    denyAi();
    return;
  }

  denyFeature();
};
