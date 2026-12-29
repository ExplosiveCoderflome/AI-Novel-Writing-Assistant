import type {RequestHandler} from "express";
import {demoModel, demoPublicModelProfile, isDemoReadOnly} from "./config";
import {MODEL_ROUTE_TASK_TYPES} from "../../../llm/modelRouter";

const creativeAreas = new Set(["novels", "novel-workflows", "director-next", "creation-studio",
  "base-characters", "character-conversations", "outlines", "genres", "story-modes", "worlds",
  "writing-formula", "title-library", "style-engine", "style-extractions", "style-extraction-tasks",
  "style-detection", "style-bindings", "style-profiles", "style-templates", "style-recommendations",
  "anti-ai-rules"]);
const readonlySettings = new Set(["/settings/llm-selection", "/settings/world-generation-timeout",
  "/settings/style-engine-runtime", "/settings/auto-director/issue-policy",
  "/settings/auto-director/chapter-budget", "/settings/auto-director/approval-preferences",
  "/settings/auto-director/pending-review-auto-promotion"]);
const assistantSessionPathPattern = /^\/assistant-sessions\/(book_opening|book_edit|outline_workbench)\/[^/]+\/sessions(?:\/[^/]+(?:\/(?:compress|summary))?)?$/;
const transportFields = new Set(["authmode", "authorization", "headers", "defaultheaders", "modelkwargs",
  "requestprotocol", "proxy", "proxyurl", "apikey", "secret", "password", "accesstoken", "callbacktoken"]);

/** Only inspect structured fields. Story text may contain URLs and model names. */
function invalidTransport(input: unknown, allowed: ReturnType<typeof demoModel> | null): boolean {
  const queue = [input];
  while (queue.length) {
    const value = queue.pop();
    if (!value || typeof value !== "object") continue;
    for (const [field, child] of Object.entries(value)) {
      const key = field.replace(/[^a-z0-9]/gi, "").toLowerCase();
      if (transportFields.has(key) || key.endsWith("apikey") || key.endsWith("baseurl") ||
        key.endsWith("endpoint") || key.endsWith("webhookurl")) return true;
      if ((key === "provider" || key === "model") && typeof child === "string" && child && child !== allowed?.[key]) return true;
      if (child && typeof child === "object") queue.push(child);
    }
  }
  return false;
}

function modelChoice() {
  const {provider, model, baseURL, contextWindow} = demoPublicModelProfile();
  return {provider, kind: "builtin", name: "我的模型", currentModel: model, defaultModel: model, contextWindow,
    currentImageModel: null, defaultImageModel: null, currentBaseURL: baseURL, defaultBaseURL: baseURL,
    currentAuthMode: "bearer", models: [model], imageModels: [], requiresApiKey: false, isConfigured: true,
    isActive: true, reasoningEnabled: false, reasoningEffort: null, supportsReasoningEffort: false,
    hiddenModels: [], concurrencyLimit: 0, requestIntervalMs: 0, supportsImageGeneration: false};
}

/** Mounted after internal authentication. Future API families are private until reviewed here. */
export const demoRequestPolicy: RequestHandler = (req, res, next) => {
  const deny = () => {res.status(403).json({success: false, code: "DEMO_FEATURE_DISABLED", error: "此功能未在体验空间开放。", uiMessage: {key: "demo:gateway.DEMO_FEATURE_DISABLED"}});};
  const path = req.path.toLowerCase().replace(/\/$/, "");
  const reading = req.method === "GET" || req.method === "HEAD";
  const segments = path.split("/");
  const area = segments[1];
  const creative = creativeAreas.has(area)
    || (area === "auto-director" && segments[2] === "follow-ups")
    || assistantSessionPathPattern.test(path)
    || (req.method === "POST" && path === "/assistant-sessions/attachments/prepare");
  const taskRecovery = area === "tasks" && req.method === "POST" && segments.length === 6 &&
    segments[2] === "recovery-candidates" && ["novel_pipeline", "novel_workflow"].includes(segments[3]) && segments[5] === "resume";
  // Administer retention policy mutations and bulk cleanup are disabled in Demo sandboxes.
  if (path === "/assistant-sessions/cleanup" || (path === "/assistant-sessions/retention-policy" && !reading)) {
    deny();
    return;
  }
  if (req.method === "POST" && (path === "/diagnostics/send-once" || path === "/diagnostics/feedback")) {
    next();
    return;
  }
  const readOnly = isDemoReadOnly();
  const allowed = readOnly ? null : demoModel();
  if (readOnly && !reading && (creative || taskRecovery)) {
    res.status(412).json({success: false, code: "DEMO_MODEL_REQUIRED", error: "可直接阅读和导出作品。要继续创作，请在当前标签页配置模型 API Key。", uiMessage: {key: "demo:gateway.DEMO_MODEL_REQUIRED"}});
    return;
  }
  if (invalidTransport(req.body, allowed) || invalidTransport(req.query, allowed)) { deny(); return; }
  if (reading) {
    if (readOnly && (path === "/llm-live/stream" || (creative && (path.endsWith("/stream") || path.endsWith("/generation-stream"))))) {
      res.status(204).end(); return;
    }
    if (readOnly && path === "/settings/llm-selection") {res.json({success: true, data: null}); return;}
    if (path === "/settings/api-keys") {res.json({success: true, data: readOnly ? [] : [modelChoice()]}); return;}
    if (path === "/llm/providers") {
      if (readOnly) {res.json({success: true, data: {}}); return;}
      const item = modelChoice();
      res.json({success: true, data: {[item.provider]: {name: item.name, defaultModel: item.currentModel, models: item.models}}}); return;
    }
    if (path === "/llm/model-routes/presets") {
      res.json({ success: true, data: [] });
      return;
    }
    if (path === "/llm/model-routes") {
      const demoRoutes = readOnly
        ? []
        : MODEL_ROUTE_TASK_TYPES.map((taskType) => ({
          taskType,
          ...demoModel(),
          temperature: 0.7,
          maxTokens: null,
          requestProtocol: "openai_compatible" as const,
          structuredResponseFormat: "auto" as const,
        }));
      const effectiveRoutes = readOnly
        ? MODEL_ROUTE_TASK_TYPES.map((taskType) => ({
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
        }))
        : demoRoutes.map((route) => ({
          ...route,
          source: "saved" as const,
          reasoningEffort: null,
          available: true,
          missingConfigReasons: [],
        }));
      res.json({
        success: true,
        data: {
          taskTypes: MODEL_ROUTE_TASK_TYPES,
          useProviderDefaultOutputLimit: false,
          routes: demoRoutes,
          effectiveRoutes,
        },
      });
      return;
    }
    if (readonlySettings.has(path) || ["/health", "/diagnostics/status", "/diagnostics/export", "/runtime/capabilities", "/access/session", "/llm-live/stream",
      "/settings/quick-setup/status", "/onboarding/first-novel", "/assistant-sessions/retention-policy", "/assistant-sessions/vision-capability"].includes(path)) {next(); return;}
  }
  if (creative || taskRecovery || (area === "tasks" && reading)) {next(); return;}
  deny();
};
