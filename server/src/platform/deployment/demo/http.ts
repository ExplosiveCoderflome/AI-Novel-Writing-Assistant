import type {RequestHandler} from "express";
import {demoModel, demoPublicModelProfile} from "./config";
import {MODEL_ROUTE_TASK_TYPES} from "../../../llm/modelRouter";

const creativeAreas = new Set(["novels", "novel-workflows", "director-next", "creation-studio",
  "base-characters", "character-conversations", "outlines", "genres", "story-modes", "worlds",
  "writing-formula", "title-library", "style-bindings", "style-profiles", "style-templates",
  "style-recommendations", "anti-ai-rules"]);
const readonlySettings = new Set(["/settings/llm-selection", "/settings/world-generation-timeout",
  "/settings/style-engine-runtime", "/settings/auto-director/issue-policy",
  "/settings/auto-director/chapter-budget", "/settings/auto-director/approval-preferences",
  "/settings/auto-director/pending-review-auto-promotion"]);
const transportFields = new Set(["authmode", "authorization", "headers", "defaultheaders", "modelkwargs",
  "requestprotocol", "proxy", "proxyurl", "apikey", "secret", "password", "accesstoken", "callbacktoken"]);

/** Only inspect structured fields. Story text may contain URLs and model names. */
function invalidTransport(input: unknown): boolean {
  const queue = [input];
  const allowed = demoModel();
  while (queue.length) {
    const value = queue.pop();
    if (!value || typeof value !== "object") continue;
    for (const [field, child] of Object.entries(value)) {
      const key = field.replace(/[^a-z0-9]/gi, "").toLowerCase();
      if (transportFields.has(key) || key.endsWith("apikey") || key.endsWith("baseurl") ||
        key.endsWith("endpoint") || key.endsWith("webhookurl")) return true;
      if ((key === "provider" || key === "model") && typeof child === "string" && child && child !== allowed[key]) return true;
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
  const deny = () => {res.status(403).json({success: false, code: "DEMO_FEATURE_DISABLED", error: "此功能未在体验空间开放。"});};
  const path = req.path.toLowerCase().replace(/\/$/, "");
  const reading = req.method === "GET" || req.method === "HEAD";
  if (invalidTransport(req.body) || invalidTransport(req.query)) { deny(); return; }
  if (reading) {
    if (path === "/settings/api-keys") {res.json({success: true, data: [modelChoice()]}); return;}
    if (path === "/llm/providers") {
      const item = modelChoice();
      res.json({success: true, data: {[item.provider]: {name: item.name, defaultModel: item.currentModel, models: item.models}}}); return;
    }
    if (path === "/llm/model-routes") {
      res.json({success: true, data: {taskTypes: MODEL_ROUTE_TASK_TYPES, routes: MODEL_ROUTE_TASK_TYPES.map(taskType => ({
        taskType, ...demoModel(), temperature: 0.7, maxTokens: null, requestProtocol: "openai_compatible", structuredResponseFormat: "auto"}))}}); return;
    }
    if (readonlySettings.has(path) || ["/health", "/runtime/capabilities", "/access/session", "/llm-live/stream",
      "/settings/quick-setup/status", "/onboarding/first-novel"].includes(path)) {next(); return;}
  }
  const segments = path.split("/");
  const area = segments[1];
  if (creativeAreas.has(area) || (area === "auto-director" && segments[2] === "follow-ups")) {next(); return;}
  if (area === "tasks" && (reading || (req.method === "POST" && segments.length === 6 &&
    segments[2] === "recovery-candidates" && ["novel_pipeline", "novel_workflow"].includes(segments[3]) && segments[5] === "resume"))) {
    next(); return;
  }
  deny();
};
