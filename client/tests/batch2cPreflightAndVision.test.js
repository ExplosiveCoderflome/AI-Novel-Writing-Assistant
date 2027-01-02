import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { nodeStyles } from "./support/nodeStyles.js";
import { localizeMessage, setLocale } from "../src/i18n/index.ts";
import {
  formatPreflightAuthModeLabel,
  formatPreflightProtocolLabel,
  localizePreflightItems,
  resolveRouteMissingConfigHints,
} from "../src/pages/settings/models/routes/presentation/preflightPresentation.ts";
import {
  buildRouteSavePayload,
  isSameRouteDraft,
} from "../src/pages/settings/modelRoutes.utils.ts";

const HAS_HAN = /\p{Script=Han}/u;

test("Batch 2C i18n: preflight issues, warnings, protocols, authModes, hints, and vision reasons localize cleanly in zh-CN and en", async (t) => {
  t.after(() => setLocale("zh-CN"));

  const preflightMessages = [
    { key: "settingsPages:modelManagement.routePreflight.issues.strictJsonSchemaUnsupported", params: { target: "deepseek/deepseek-flash" } },
    { key: "settingsPages:modelManagement.routePreflight.issues.streamingUnsupported" },
    { key: "settingsPages:modelManagement.routePreflight.issues.toolCallingUnsupported" },
    { key: "settingsPages:modelManagement.routePreflight.issues.contextWindowInsufficient", params: { limit: 128000, required: 200000 } },
    { key: "settingsPages:modelManagement.routePreflight.warnings.strictJsonSchemaUnknown" },
    { key: "settingsPages:modelManagement.routePreflight.warnings.structuredOutputUnknown" },
    { key: "settingsPages:modelManagement.routePreflight.warnings.streamingUnknown" },
    { key: "settingsPages:modelManagement.routePreflight.warnings.toolCallingUnknown" },
    { key: "settingsPages:modelManagement.routePreflight.warnings.contextWindowUnknown", params: { required: 100000 } },
    { key: "settingsPages:modelManagement.routePreflight.warnings.maxOutputTokensUnknown", params: { required: 8000 } },
    { key: "settingsPages:modelManagement.routePreflight.warnings.maxOutputTokensBelowRecommended", params: { limit: 8192, recommended: 16000 } },
  ];

  const visionMessages = [
    { key: "agentConversation:visionReasonModelUnconfigured" },
    { key: "agentConversation:visionReasonSupported", params: { model: "openai/gpt-5" } },
    { key: "agentConversation:visionReasonUnsupported", params: { model: "deepseek/deepseek-flash" } },
    { key: "agentConversation:visionReasonUnknown", params: { model: "siliconflow/deepseek-ai/DeepSeek-V3" } },
  ];

  await setLocale("zh-CN");
  for (const item of localizePreflightItems(preflightMessages, [])) {
    assert.ok(HAS_HAN.test(item), `expected zh-CN preflight text: ${item}`);
  }
  assert.equal(formatPreflightProtocolLabel("auto"), "自动");
  assert.equal(formatPreflightProtocolLabel("openai_compatible"), "OpenAI 兼容");
  assert.equal(formatPreflightProtocolLabel("openai_responses"), "OpenAI Responses");
  assert.equal(formatPreflightProtocolLabel("anthropic"), "Anthropic");
  assert.equal(formatPreflightAuthModeLabel("bearer"), "Bearer 令牌");
  assert.equal(formatPreflightAuthModeLabel("x-api-key"), "x-api-key 请求头");
  assert.equal(formatPreflightAuthModeLabel("none"), "无需鉴权");

  for (const descriptor of visionMessages) {
    const text = localizeMessage(descriptor, "");
    assert.ok(HAS_HAN.test(text), `expected zh-CN vision text: ${text}`);
  }

  await setLocale("en");
  for (const item of localizePreflightItems(preflightMessages, [])) {
    assert.ok(!HAS_HAN.test(item), `unexpected Chinese in en preflight text: ${item}`);
  }
  assert.equal(formatPreflightProtocolLabel("auto"), "Auto");
  assert.equal(formatPreflightProtocolLabel("openai_compatible"), "OpenAI-compatible");
  assert.equal(formatPreflightProtocolLabel("openai_responses"), "OpenAI Responses");
  assert.equal(formatPreflightProtocolLabel("anthropic"), "Anthropic");
  assert.equal(formatPreflightAuthModeLabel("bearer"), "Bearer token");
  assert.equal(formatPreflightAuthModeLabel("x-api-key"), "x-api-key header");
  assert.equal(formatPreflightAuthModeLabel("none"), "No auth");

  for (const descriptor of visionMessages) {
    const text = localizeMessage(descriptor, "");
    assert.ok(!HAS_HAN.test(text), `unexpected Chinese in en vision text: ${text}`);
  }

  // Missing config hint resolution
  const missingModel = resolveRouteMissingConfigHints({ provider: "deepseek", model: "" });
  assert.equal(missingModel.blockingReason?.key, "settingsPages:modelManagement.routePreflight.missingModelHint");
  const missingKey = resolveRouteMissingConfigHints({
    provider: "deepseek",
    model: "deepseek-flash",
    providerConfig: { requiresApiKey: true, isConfigured: false, currentBaseURL: "https://api.deepseek.com/v1" },
    providerName: "DeepSeek",
  });
  assert.equal(missingKey.blockingReason, null);
  assert.equal(missingKey.providerWarning?.key, "settingsPages:modelManagement.routePreflight.missingApiKeyHint");

  const inactiveProvider = resolveRouteMissingConfigHints({
    provider: "deepseek",
    model: "deepseek-flash",
    providerConfig: {
      requiresApiKey: true,
      isConfigured: true,
      isActive: false,
      currentBaseURL: "https://api.deepseek.com/v1",
    },
    providerName: "DeepSeek",
  });
  assert.equal(inactiveProvider.blockingReason, null);
  assert.equal(inactiveProvider.providerWarning?.key, "settingsPages:modelManagement.routePreflight.missingApiKeyHint");
});

test("Batch 2C R2: outline review entrypoints forward selected provider/model", () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const workspace = fs.readFileSync(path.join(root, "src/pages/outlines/OutlineWorkspacePage.tsx"), "utf8");
  const reviewTurn = fs.readFileSync(path.join(root, "src/pages/outlines/workspace/useOutlineReviewTurn.ts"), "utf8");
  const reviewThread = fs.readFileSync(path.join(root, "src/pages/outlines/workspace/outlineReviewThread.ts"), "utf8");
  assert.match(workspace, /selectedModelSelection/);
  assert.match(workspace, /\.\.\.\(selectedModelSelection \?\? \{\}\)/);
  assert.match(reviewTurn, /useLLMStore\.getState\(\)/);
  assert.match(reviewTurn, /provider:\s*storeProvider,\s*model:\s*storeModel/);
  assert.match(reviewThread, /provider\?:\s*string;/);
  assert.match(reviewThread, /model\?:\s*string;/);
});

test("Batch 2C R2: empty temperature save/compare uses task default, and emptyRouteTaskTypes ignores effective defaults", () => {
  const draft = {
    provider: "deepseek",
    model: "deepseek-flash",
    temperature: "",
    maxTokens: "",
    requestProtocol: "auto",
    structuredResponseFormat: "auto",
    reasoningEffort: "",
  };
  assert.deepEqual(buildRouteSavePayload("planner", draft, 0.3), {
    taskType: "planner",
    provider: "deepseek",
    model: "deepseek-flash",
    temperature: 0.3,
    maxTokens: undefined,
    requestProtocol: "auto",
    structuredResponseFormat: "auto",
    reasoningEffort: null,
  });
  assert.equal(
    isSameRouteDraft(
      draft,
      {
        taskType: "planner",
        provider: "deepseek",
        model: "deepseek-flash",
        temperature: 0.3,
        maxTokens: null,
        requestProtocol: "auto",
        structuredResponseFormat: "auto",
        reasoningEffort: null,
      },
      0.3,
    ),
    true,
  );
  assert.equal(
    isSameRouteDraft(
      draft,
      {
        taskType: "planner",
        provider: "deepseek",
        model: "deepseek-flash",
        temperature: 0.7,
        maxTokens: null,
        requestProtocol: "auto",
        structuredResponseFormat: "auto",
        reasoningEffort: null,
      },
      0.3,
    ),
    false,
  );

  const routeMap = new Map();
  const effectiveRouteMap = new Map([
    ["planner", { provider: "deepseek", model: "deepseek-flash" }],
    ["writer", { provider: "deepseek", model: "deepseek-flash" }],
  ]);
  const emptyRouteTaskTypes = ["planner", "writer"].filter((taskType) => {
    const route = routeMap.get(taskType) ?? effectiveRouteMap.get(taskType);
    return !route?.provider?.trim() || !route?.model?.trim();
  });
  assert.deepEqual(emptyRouteTaskTypes, []);
});

test("Batch 2C DOM: default-route prefill, preflight, override save, missing config hints, and assistant vision hints", async (t) => {
  const client = fileURLToPath(new URL("..", import.meta.url));
  const output = path.join(client, "tests", `.batch2c-dom-${process.pid}.mjs`);
  const { JSDOM } = createRequire(new URL("../../site/package.json", import.meta.url))("jsdom");
  const dom = new JSDOM("<main></main>", { url: "http://localhost/" });
  const restore = [];
  const globals = {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    localStorage: dom.window.localStorage,
    sessionStorage: dom.window.sessionStorage,
    requestAnimationFrame: (cb) => setTimeout(cb, 0),
    cancelAnimationFrame: (id) => clearTimeout(id),
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  for (const key of ["HTMLElement", "HTMLInputElement", "HTMLSelectElement", "HTMLTextAreaElement", "Node", "Element", "Event", "CustomEvent", "MutationObserver"]) {
    globals[key] = dom.window[key];
  }
  for (const [key, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    restore.push(() => (old ? Object.defineProperty(globalThis, key, old) : delete globalThis[key]));
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

  let mounted;
  let unmount = async () => {};
  try {
    const { build } = createRequire(import.meta.resolve("vite"))("esbuild");
    await build({
      stdin: {
        resolveDir: client,
        loader: "tsx",
        contents: `
          import React, { act } from "react";
          import { createRoot } from "react-dom/client";
          import { MemoryRouter } from "react-router-dom";
          import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
          import { i18n, setLocale } from "./src/i18n";
          import { apiClient } from "./src/api/client";
          import { useLLMStore } from "./src/store/llmStore";
          import ModelRoutesPage from "./src/pages/settings/ModelRoutesPage";
          import { AssistantAttachmentBar } from "./src/components/agentConversation/AssistantAttachmentBar";
          import BookOpeningAgentPage from "./src/pages/directorNext/openingAgent/BookOpeningAgentPage";
          import { BookEditAgentDrawer } from "./src/pages/directorNext/workspace/bookEditAgent/BookEditAgentDrawer";
          import { OutlineConversation } from "./src/pages/outlines/workspace/OutlineConversation";
          export { apiClient, act, setLocale, i18n, useLLMStore };
          export function mountElement(element, initialEntries = ["/"]) {
            const cache = new QueryClient({
              defaultOptions: {
                queries: { retry: false, gcTime: Infinity, staleTime: 0 },
                mutations: { retry: false, gcTime: 0 },
              },
            });
            const root = createRoot(document.querySelector("main"));
            root.render(
              <MemoryRouter initialEntries={initialEntries}>
                <QueryClientProvider client={cache}>{element}</QueryClientProvider>
              </MemoryRouter>,
            );
            return {
              root,
              cache,
              rerender(nextElement) {
                root.render(
                  <MemoryRouter initialEntries={initialEntries}>
                    <QueryClientProvider client={cache}>{nextElement}</QueryClientProvider>
                  </MemoryRouter>,
                );
              },
            };
          }
          export const components = { ModelRoutesPage, AssistantAttachmentBar, BookOpeningAgentPage, BookEditAgentDrawer, OutlineConversation };
          export { React };
        `,
      },
      bundle: true,
      platform: "node",
      format: "esm",
      packages: "external",
      jsx: "automatic",
      alias: { "@": path.join(client, "src") },
      define: { "import.meta.env": "{}" },
      outfile: output,
      logLevel: "silent",
      plugins: [
        nodeStyles,
        {
          name: "batch2c-test-leaves",
          setup(builder) {
            builder.onResolve({ filter: /^react(?:\/jsx-runtime)?$/ }, (args) => ({ path: args.path, external: true }));
            builder.onResolve({ filter: /^@\/components\/ui\/select$/ }, () => ({ path: "select", namespace: "fixture" }));
            builder.onResolve({ filter: /^@\/components\/common\/SearchableSelect$/ }, () => ({ path: "search", namespace: "fixture" }));
            builder.onResolve({ filter: /^@\/components\/onboarding\/CreationSetupContext$/ }, () => ({ path: "setup", namespace: "fixture" }));
            builder.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path: fixture }) => ({
              loader: "jsx",
              contents: fixture === "select"
                ? `import React from "react"; export function Select({value,onValueChange,disabled,children}){return <select value={value} disabled={disabled} onChange={e=>onValueChange(e.target.value)}>{children}</select>;} export const SelectTrigger=()=>null,SelectValue=()=>null; export function SelectContent({children}){return <>{children}</>;} export function SelectItem({value,children}){return <option value={value}>{children}</option>;}`
                : fixture === "search"
                  ? `import React from "react"; export default function Search({value,onValueChange,options,placeholder,disabled}){return <select value={value??""} disabled={disabled} onChange={e=>onValueChange(e.target.value)}><option value="">{placeholder}</option>{options.map(r=><option key={r.value} value={r.value}>{r.label??r.value}</option>)}</select>;}`
                  : `import React from "react"; export function useCreationSetup(){return {requireCreationSetup:()=>true};}`,
            }));
          },
        },
      ],
    });

    const runtime = await import(pathToFileURL(output).href);
    const flush = (fn) => runtime.act(async () => {
      await fn?.();
      await new Promise((resolve) => setTimeout(resolve, 25));
    });
    unmount = async () => {
      if (mounted) {
        await flush(() => mounted.root.unmount());
        mounted.cache.clear();
        mounted = undefined;
      }
    };
    const type = (node, value) => flush(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(node, value);
      node.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const click = (node) => flush(() => node.click());
    const card = (prefix, scope) => {
      const heading = [...scope.querySelectorAll("h3")].find((el) => el.textContent.startsWith(prefix));
      assert.ok(heading, `expected card heading starting with ${prefix}`);
      return heading.closest(".bg-card");
    };
    const button = (label, scope = document) => {
      const btn = [...scope.querySelectorAll("button")].find((el) => el.textContent.trim() === label);
      assert.ok(btn, `expected button "${label}"`);
      return btn;
    };

    const runSubtest = (name, fn) => t.test(name, async () => {
      try {
        await fn();
      } finally {
        await unmount();
      }
    });

    // 1. ModelRoutesPage default-route prefill, preflight, bilingual live switch, override save, missing config hint
    await runSubtest("ModelRoutesPage allows preflight on default routes, saves overrides, and explains missing config", async () => {
      await flush(() => runtime.setLocale("zh-CN"));
      const calls = [];
      let isConfigured = false;
      runtime.apiClient.defaults.adapter = async (config) => {
        const body = config.data ? JSON.parse(config.data) : undefined;
        calls.push({ url: config.url, method: config.method, params: config.params, body });
        const reply = (data) => ({ config, status: 200, statusText: "OK", headers: {}, data: { success: true, data } });
        if (config.url === "/settings/api-keys") {
          return reply([{
            provider: "deepseek",
            kind: "builtin",
            name: "DeepSeek",
            currentModel: "deepseek-flash",
            currentBaseURL: "https://api.deepseek.com/v1",
            currentAuthMode: "bearer",
            requestProtocol: "auto",
            models: ["deepseek-flash", "deepseek-pro"],
            imageModels: [],
            defaultModel: "deepseek-flash",
            defaultBaseURL: "https://api.deepseek.com/v1",
            requiresApiKey: true,
            isConfigured,
            isActive: isConfigured,
            reasoningEnabled: true,
            reasoningEffort: null,
            supportsReasoningEffort: true,
            hiddenModels: [],
            concurrencyLimit: 0,
            requestIntervalMs: 0,
            supportsImageGeneration: false,
          }]);
        }
        if (config.url === "/llm/model-routes") {
          return reply({
            useProviderDefaultOutputLimit: false,
            taskTypes: ["planner", "writer"],
            routes: [],
            effectiveRoutes: [
              {
                taskType: "planner",
                source: "default",
                provider: "deepseek",
                model: "deepseek-flash",
                temperature: 0.3,
                maxTokens: null,
                requestProtocol: "auto",
                structuredResponseFormat: "auto",
                reasoningEffort: null,
                available: isConfigured,
                missingConfigReasons: isConfigured ? [] : ["missing_api_key"],
              },
              {
                taskType: "writer",
                source: "default",
                provider: "deepseek",
                model: "deepseek-flash",
                temperature: 0.8,
                maxTokens: null,
                requestProtocol: "auto",
                structuredResponseFormat: "auto",
                reasoningEffort: null,
                available: isConfigured,
                missingConfigReasons: isConfigured ? [] : ["missing_api_key"],
              },
            ],
          });
        }
        if (config.url === "/llm/model-routes/connectivity") return reply(null);
        if (config.url === "/llm/model-routes/presets") return reply([]);
        if (config.url === "/llm/structured-fallback") {
          return reply({
            enabled: false,
            provider: "deepseek",
            model: "deepseek-flash",
            temperature: 0.2,
            maxTokens: null,
            retryCount: 1,
            requestProtocol: "auto",
            structuredResponseFormat: "auto",
            reasoningEffort: null,
          });
        }
        if (config.url === "/llm/model-routes/fallback") {
          return reply({
            enabled: false,
            healthCooldown: { enabled: false, failureThreshold: 2, cooldownMs: 60000 },
            chains: {},
            coolingDownTargets: [],
          });
        }
        if (config.url === "/llm/model-routes/preflight") {
          return reply({
            compatibility: {
              compatible: false,
              blockingIssues: ["模型 deepseek/deepseek-flash 不支持原生 JSON Schema 输出"],
              warnings: ["未确认该目标是否支持原生 JSON Schema"],
              blockingIssueUiMessages: [
                {
                  key: "settingsPages:modelManagement.routePreflight.issues.strictJsonSchemaUnsupported",
                  params: { target: "deepseek/deepseek-flash" },
                  fallback: "模型 deepseek/deepseek-flash 不支持原生 JSON Schema 输出",
                },
              ],
              warningUiMessages: [
                {
                  key: "settingsPages:modelManagement.routePreflight.warnings.strictJsonSchemaUnknown",
                  fallback: "未确认该目标是否支持原生 JSON Schema",
                },
              ],
              unknownCapabilities: ["structuredOutput.jsonSchema"],
              capabilities: {},
            },
            effectiveSummary: {
              taskType: body.taskType,
              provider: body.provider,
              model: body.model,
              requestProtocol: "auto",
              authMode: "bearer",
              budgetSource: "model_default",
              effectiveMaxTokens: 8192,
              temperature: body.temperature,
              capabilitySource: "builtin_catalog",
              fallbackEnabled: false,
              fallbackUsed: false,
            },
          });
        }
        if (config.url === "/llm/model-routes" && config.method === "put") {
          return reply(null);
        }
        return reply(null);
      };

      await flush(() => {
        mounted = runtime.mountElement(runtime.React.createElement(runtime.components.ModelRoutesPage));
      });
      await flush();

      await click(button(runtime.i18n.t("modelManagement.routeSetupMode.tasksTab", { ns: "settingsPages" })));
      const allRoutes = document.querySelector('[data-testid="advanced-all-routes-details"]');
      assert.ok(allRoutes, "expected advanced routes details");
      await click(allRoutes.querySelector("summary"));
      assert.ok(allRoutes.open);
      const plannerTitle = runtime.i18n.t("routesStoryPlanning", { ns: "settingsPages" });
      const plannerCard = card(plannerTitle, allRoutes);
      await click(button(runtime.i18n.t("quickSwitch.advancedParamsButton", { ns: "settingsPages" }), plannerCard));
      const inputs = plannerCard.querySelectorAll("input");
      assert.equal(inputs[0].value, "deepseek-flash", "default model must be prefilled");
      assert.equal(inputs[1].value, "0.3", "default planner temperature must match server DEFAULT_ROUTES");
      assert.ok(plannerCard.textContent.includes("沿用默认路由"));
      // Missing API key warning is explicitly shown even though default preflight button is enabled
      assert.ok(plannerCard.textContent.includes("API Key"));
      assert.ok(
        document.body.textContent.includes("空白路由 0 个")
          || document.body.textContent.includes("Empty routes: 0"),
        "effective default routes must not count as empty",
      );

      const preflightBtn = button("能力预检", plannerCard);
      assert.equal(preflightBtn.disabled, false, "preflight must be enabled on default routes");
      await click(preflightBtn);
      const preflightCalls = calls.filter((c) => c.url === "/llm/model-routes/preflight");
      assert.equal(preflightCalls.length, 1);
      assert.equal(preflightCalls[0].body.provider, "deepseek");
      assert.equal(preflightCalls[0].body.model, "deepseek-flash");
      assert.equal(preflightCalls[0].body.temperature, 0.3);
      assert.ok(plannerCard.textContent.includes("协议 自动"));
      assert.ok(plannerCard.textContent.includes("鉴权 Bearer 令牌"));
      assert.ok(plannerCard.textContent.includes("不支持原生 JSON Schema 输出"));

      // Live switch to English without re-calling preflight API
      await flush(() => runtime.setLocale("en"));
      assert.equal(calls.filter((c) => c.url === "/llm/model-routes/preflight").length, 1);
      assert.ok(plannerCard.textContent.includes("Using default route"));
      assert.ok(plannerCard.textContent.includes("Protocol Auto"));
      assert.ok(plannerCard.textContent.includes("Auth Bearer token"));
      assert.ok(plannerCard.textContent.includes("does not support native JSON Schema output"));
      assert.ok(!plannerCard.textContent.includes("不支持原生 JSON Schema 输出"));

      // Tweaking temperature marks route dirty and saves override
      await type(inputs[1], "0.5");
      await click(button(runtime.i18n.t("saveRoute", { ns: "settingsPages" }), plannerCard));
      const putCall = calls.find((c) => c.url === "/llm/model-routes" && c.method === "put");
      assert.ok(putCall, "save route must send PUT /llm/model-routes");
      assert.equal(putCall.body.taskType, "planner");
      assert.equal(putCall.body.temperature, 0.5);
      assert.equal(putCall.body.model, "deepseek-flash");

      // Clearing temperature must save the real default temperature, not 0.7
      await type(inputs[1], "");
      await click(button(runtime.i18n.t("saveRoute", { ns: "settingsPages" }), plannerCard));
      const clearedTempPuts = calls.filter((c) => c.url === "/llm/model-routes" && c.method === "put");
      const clearedTempPut = clearedTempPuts[clearedTempPuts.length - 1];
      assert.equal(clearedTempPut.body.temperature, 0.3);

      // Clearing model disables preflight and displays explicit missing-model explanation
      await type(inputs[0], "");
      assert.equal(button(runtime.i18n.t("modelManagement.routePreflight.button", { ns: "settingsPages" }), plannerCard).disabled, true);
      assert.ok(plannerCard.textContent.includes("No model is configured for this route"));

      await unmount();
    });

    // 2. AssistantAttachmentBar shows badge + amber banner for unknown vision state
    await runSubtest("AssistantAttachmentBar displays badge and amber warning banner for unknown vision state", async () => {
      await flush(() => runtime.setLocale("zh-CN"));
      const props = {
        attachments: [{
          id: "img-1",
          kind: "image",
          fileName: "cover.png",
          mimeType: "image/png",
          sizeBytes: 120,
          dataUrl: "data:image/png;base64,AAAA",
        }],
        uploading: false,
        visionCapability: {
          state: "unknown",
          provider: "deepseek",
          model: "deepseek-flash",
          reason: "raw fallback",
          reasonUiMessage: {
            key: "agentConversation:visionReasonUnknown",
            params: { model: "deepseek/deepseek-flash" },
          },
        },
        imageFallbackMode: "require_vision",
        onImageFallbackModeChange() {},
        onFilesSelected() {},
        onRemove() {},
      };
      await flush(() => {
        mounted = runtime.mountElement(runtime.React.createElement(runtime.components.AssistantAttachmentBar, props));
      });
      assert.ok(document.body.textContent.includes("视觉能力未确认"));
      assert.ok(document.body.textContent.includes("静默忽略"));
      const banner = document.querySelector('[role="status"]');
      assert.ok(banner, "unknown vision banner must expose role=status");
      assert.ok(banner.className.includes("border-amber-500"), "unknown vision banner must use amber warning styling");

      await flush(() => runtime.setLocale("en"));
      assert.ok(document.body.textContent.includes("Vision unverified"));
      assert.ok(document.body.textContent.includes("silently ignore them"));
      assert.ok(!HAS_HAN.test(document.body.textContent));

      await unmount();

      // Missing reasonUiMessage must not leak Chinese reason into English UI
      await flush(() => runtime.setLocale("en"));
      await flush(() => {
        mounted = runtime.mountElement(runtime.React.createElement(runtime.components.AssistantAttachmentBar, {
          ...props,
          visionCapability: {
            state: "unknown",
            provider: "deepseek",
            model: "deepseek-flash",
            reason: "当前模型 deepseek/deepseek-flash 的视觉能力尚未确认，图片可能被静默忽略。",
          },
        }));
      });
      assert.ok(document.body.textContent.includes("Vision unverified"));
      assert.ok(document.body.textContent.includes("silently ignore them"));
      assert.ok(!HAS_HAN.test(document.body.textContent), "English UI must not fall back to Chinese reason text");

      await unmount();
    });

    // 3. All 3 assistant pages pass currently selected useLLMStore model to /assistant-sessions/vision-capability
    await runSubtest("All three assistants query vision capability with the currently selected model", async () => {
      const visionCalls = [];
      runtime.apiClient.defaults.adapter = async (config) => {
        const reply = (data) => ({ config, status: 200, statusText: "OK", headers: {}, data: { success: true, data } });
        if (config.url === "/assistant-sessions/vision-capability") {
          visionCalls.push(config.params);
          return reply({
            state: "supported",
            provider: config.params?.provider ?? "deepseek",
            model: config.params?.model ?? "deepseek-flash",
            reason: "ok",
            reasonUiMessage: {
              key: "agentConversation:visionReasonSupported",
              params: { model: `${config.params?.provider}/${config.params?.model}` },
            },
          });
        }
        if (config.url.includes("/book-opening-agent/sessions/open-1")) {
          return reply({
            sessionId: "open-1",
            brief: {
              writingLanguage: "zh-CN",
              title: "",
              workingTitle: "",
              alternateTitles: [],
              logline: "",
              endingDirection: "",
              endingDirectionAuthorConfirmed: false,
              ideaSummary: "",
              coreHook: "",
              protagonist: "",
              primaryConflict: "",
              genreId: null,
              genreName: null,
              primaryStoryModeId: null,
              primaryStoryModeName: null,
              toneKeywords: [],
              targetChapterCount: 80,
              defaultChapterLength: 3000,
              runMode: "auto",
              worldMode: "quick",
              styleTemplateId: null,
              styleTemplateName: null,
              referenceBookAnalysisId: null,
              referenceBookTitle: "",
              referenceClosenessMode: null,
              referenceCarryoverSummary: "",
              bookGoal: null,
              bookGoalDraftOrigin: "empty",
            },
            turns: [],
            quickReplies: [],
            readyToLaunch: false,
            missingNotes: [],
            launchedNovelId: null,
            launchedTitle: null,
            trialScenes: [],
            adoptedTrialPreference: null,
          });
        }
        if (config.url.includes("/book-edit-agent")) {
          return reply({ turns: [], directives: [], queuedBatches: [], boundaryReason: null });
        }
        if (config.url.includes("/conversation")) return reply([]);
        return reply([]);
      };

      await flush(() => runtime.useLLMStore.getState().setSelection({ provider: "openai", model: "gpt-5" }));

      // BookOpeningAgentPage
      await flush(() => {
        mounted = runtime.mountElement(
          runtime.React.createElement(runtime.components.BookOpeningAgentPage),
          ["/?sessionId=open-1"],
        );
      });
      await flush();
      assert.ok(visionCalls.some((p) => p.assistantKind === "book_opening" && p.provider === "openai" && p.model === "gpt-5"));
      await unmount();

      // BookEditAgentDrawer
      await flush(() => {
        mounted = runtime.mountElement(
          runtime.React.createElement(runtime.components.BookEditAgentDrawer, {
            novelId: "novel-1",
            open: true,
            onClose() {},
          }),
        );
      });
      await flush();
      assert.ok(visionCalls.some((p) => p.assistantKind === "book_edit" && p.novelId === "novel-1" && p.provider === "openai" && p.model === "gpt-5"));
      await unmount();

      // OutlineConversation
      const blankDoc = {
        schemaVersion: 1,
        story: { nodeId: "s", title: "测试", premise: "", synopsis: "", theme: "", tone: "", endingDirection: "" },
        volumes: [], chapters: [], characters: [], payoffs: [], facts: [],
      };
      await flush(() => {
        mounted = runtime.mountElement(
          runtime.React.createElement(runtime.components.OutlineConversation, {
            projectId: "proj-1",
            version: 1,
            document: blankDoc,
            starting: false,
            dirty: false,
            value: "",
            onChange() {},
            onSent() {},
            onOpenResult() {},
          }),
        );
      });
      await flush();
      assert.ok(visionCalls.some((p) => p.assistantKind === "outline_workbench" && p.provider === "openai" && p.model === "gpt-5"));
      // Changing model triggers re-query with new model
      await flush(() => runtime.useLLMStore.getState().setSelection({ provider: "deepseek", model: "deepseek-flash" }));
      await flush();
      assert.ok(visionCalls.some((p) => p.assistantKind === "outline_workbench" && p.provider === "deepseek" && p.model === "deepseek-flash"));
      await unmount();
    });
  } finally {
    await unmount();
    restore.reverse().forEach((reset) => reset());
    dom.window.close();
    if (fs.existsSync(output)) fs.unlinkSync(output);
  }
});
