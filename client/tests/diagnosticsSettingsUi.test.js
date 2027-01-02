import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { nodeStyles } from "./support/nodeStyles.js";
import zhSettings from "../src/i18n/locales/zh-CN/features/settingsPages/messages.ts";
import enSettings from "../src/i18n/locales/en/features/settingsPages/messages.ts";

const root = fileURLToPath(new URL("../src", import.meta.url));

test("diagnostics settings copy exists in both locales with matching placeholders", () => {
  const requiredKeys = [
    "diagnosticsTitle",
    "diagnosticsDescription",
    "diagnosticsOptInLabel",
    "diagnosticsOptInHint",
    "diagnosticsReportedTitle",
    "diagnosticsReportedItem1",
    "diagnosticsReportedItem2",
    "diagnosticsReportedItem3",
    "diagnosticsNeverReportedTitle",
    "diagnosticsNeverReportedItem1",
    "diagnosticsNeverReportedItem2",
    "diagnosticsNeverReportedItem3",
    "diagnosticsExportButton",
    "diagnosticsCopyButton",
    "diagnosticsExportAlwaysAvailableHint",
    "diagnosticsTotalRequests",
    "diagnosticsFailureCount",
    "diagnosticsVersionLabel",
    "diagnosticsReleaseLabel",
  ];

  for (const key of requiredKeys) {
    assert.ok(zhSettings[key], `missing zh-CN settingsPages.${key}`);
    assert.ok(enSettings[key], `missing en settingsPages.${key}`);
    const zhParams = [...zhSettings[key].matchAll(/{{(\w+)}}/g)].map((m) => m[1]).sort();
    const enParams = [...enSettings[key].matchAll(/{{(\w+)}}/g)].map((m) => m[1]).sort();
    assert.deepEqual(enParams, zhParams, `mismatched placeholders for ${key}`);
  }
  assert.match(zhSettings.diagnosticsVersionLabel, /{{version}}/);
  assert.match(enSettings.diagnosticsVersionLabel, /{{version}}/);
  assert.match(zhSettings.diagnosticsDescription, /默认关闭/);
  assert.match(enSettings.diagnosticsDescription, /off by default/i);
  assert.match(zhSettings.diagnosticsNeverReportedItem1, /API Key/i);
  assert.match(zhSettings.diagnosticsNeverReportedItem2, /小说正文/);
  assert.match(zhSettings.diagnosticsNeverReportedItem3, /本地文件路径/);
});

test("diagnostics card is mounted for both web and desktop maintenance views", () => {
  const section = fs.readFileSync(
    path.join(root, "pages/settings/components/SettingsMaintenanceSection.tsx"),
    "utf8",
  );
  const matches = section.match(/<DiagnosticsSettingsCard\s*\/>/g) ?? [];
  assert.equal(matches.length, 2, "DiagnosticsSettingsCard must be rendered in both web and desktop branches");

  const card = fs.readFileSync(path.join(root, "components/layout/DiagnosticsSettingsCard.tsx"), "utf8");
  assert.match(card, /setDesktopDiagnosticsEnabled/);
  assert.match(card, /setDesktopTelemetryEnabled/);
  assert.match(card, /exportDiagnosticsReport/);
  assert.match(card, /sendOneShotDiagnostic/);
  assert.match(card, /openBugFeedback/);
  assert.match(card, /openGithubBugIssueWithReport/);
  assert.match(card, /diagnosticsVersionLabel/);
  assert.match(card, /displayVersion/);
  assert.match(card, /APP_DISPLAY_VERSION/);
});

test("error guidance, one-shot send, bug feedback dialog, and GitHub issue copy exist in both locales", () => {
  const requiredKeys = [
    "diagnosticsSendOnceButton",
    "diagnosticsSendOnceSuccess",
    "diagnosticsSendOnceUnavailable",
    "diagnosticsSendOnceHint",
    "diagnosticsOptInHint",
    "diagnosticsWebReportingHint",
    "diagnosticsDataPurposeNotice",
    "diagnosticsFeedbackButton",
    "diagnosticsGithubIssueButton",
    "diagnosticsGithubOpenedCopied",
    "diagnosticsGuidanceFeedback",
    "diagnosticsGuidanceCopy",
    "diagnosticsGuidanceSettings",
    "diagnosticsGuidancePurposeNote",
    "bugFeedbackDialogTitle",
    "bugFeedbackPrivacyNotice",
    "bugFeedbackPurposeNotice",
    "bugFeedbackDescriptionLabel",
    "bugFeedbackDescriptionTooShort",
    "bugFeedbackDescriptionTooLong",
    "bugFeedbackCharCount",
    "bugFeedbackContactLabel",
    "bugFeedbackIncludeSummaryLabel",
    "bugFeedbackSubmitButton",
    "bugFeedbackSubmitSuccess",
    "bugFeedbackNotConfiguredTitle",
    "bugFeedbackCopyAndGithub",
  ];

  for (const key of requiredKeys) {
    assert.ok(zhSettings[key], `missing zh-CN settingsPages.${key}`);
    assert.ok(enSettings[key], `missing en settingsPages.${key}`);
    const zhParams = [...zhSettings[key].matchAll(/{{(\w+)}}/g)].map((m) => m[1]).sort();
    const enParams = [...enSettings[key].matchAll(/{{(\w+)}}/g)].map((m) => m[1]).sort();
    assert.deepEqual(enParams, zhParams, `mismatched placeholders for ${key}`);
  }
  assert.match(zhSettings.bugFeedbackPrivacyNotice, /API Key/i);
  assert.match(zhSettings.bugFeedbackPrivacyNotice, /小说正文/);
  assert.match(enSettings.bugFeedbackPrivacyNotice, /API keys/i);
  assert.match(zhSettings.diagnosticsSendOnceHint, /不会改动/);

  const purposeKeys = [
    "diagnosticsDataPurposeNotice",
    "diagnosticsGuidancePurposeNote",
    "bugFeedbackPurposeNotice",
  ];
  for (const key of purposeKeys) {
    assert.match(zhSettings[key], /仅用于错误排查/, `zh-CN ${key} must state troubleshooting-only purpose`);
    assert.match(zhSettings[key], /定位和修复问题/, `zh-CN ${key} must state locate and fix issues`);
    assert.match(zhSettings[key], /不作其他用途/, `zh-CN ${key} must state no other purpose`);
    assert.match(enSettings[key], /error troubleshooting/i, `en ${key} must state error troubleshooting`);
    assert.match(enSettings[key], /locate and fix/i, `en ${key} must state locate and fix`);
    assert.match(enSettings[key], /no other purpose/i, `en ${key} must state no other purpose`);
  }
  assert.match(zhSettings.diagnosticsOptInHint, /仅用于错误排查/);
  assert.match(enSettings.diagnosticsOptInHint, /troubleshooting/i);
  assert.match(zhSettings.diagnosticsWebReportingHint, /仅用于错误排查/);
  assert.match(zhSettings.diagnosticsWebReportingHint, /不作其他用途/);
  assert.match(enSettings.diagnosticsWebReportingHint, /error troubleshooting/i);
  assert.match(enSettings.diagnosticsWebReportingHint, /no other purpose/i);
});

test("error toast guidance filter and provider failure detection work cleanly", async () => {
  const feedbackMod = await import("../src/lib/diagnosticsGuidancePolicy.ts");
  assert.equal(feedbackMod.shouldAttachErrorToastGuidance({ url: "/diagnostics/send-once", status: 500 }), false);
  assert.equal(feedbackMod.shouldAttachErrorToastGuidance({ url: "/diagnostics/feedback", status: 429 }), false);
  assert.equal(feedbackMod.shouldAttachErrorToastGuidance({ url: "/novels", status: 401 }), false);
  assert.equal(feedbackMod.shouldAttachErrorToastGuidance({ url: "/novels", status: 409 }), false);
  assert.equal(feedbackMod.shouldAttachErrorToastGuidance({ url: "/settings/rag", status: 400 }), false);

  assert.equal(feedbackMod.shouldAttachErrorToastGuidance({ url: "/novels/1/chapters", status: undefined }), true);
  assert.equal(feedbackMod.shouldAttachErrorToastGuidance({ url: "/llm/test", status: 502 }), true);
  assert.equal(feedbackMod.shouldAttachErrorToastGuidance({ url: "/director-next/run", status: 429 }), true);
  assert.equal(feedbackMod.shouldAttachErrorToastGuidance({ url: "/llm/test", status: 400 }), true);

  const { isProviderTestFailure } = await import("../src/pages/settings/models/providerPresentation.ts");
  assert.equal(isProviderTestFailure(null), false);
  assert.equal(isProviderTestFailure({ error: new Error("timeout") }), true);
  assert.equal(isProviderTestFailure({
    response: { success: true, data: { success: true, plain: { ok: true }, structured: { ok: true } } },
  }), false);
  assert.equal(isProviderTestFailure({
    response: { success: true, data: { success: false, plain: { ok: false, error: "bad key" }, structured: null } },
  }), true);
});

test("error guidance surfaces, bug feedback dialog, and GitHub issue template are wired properly", () => {
  const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
  const template = fs.readFileSync(path.join(repoRoot, ".github/ISSUE_TEMPLATE/bug_report.yml"), "utf8");
  assert.match(template, /复制用于提交 Issue/);
  assert.match(template, /Copy for GitHub Issue/);

  const clientApi = fs.readFileSync(path.join(root, "api/client.ts"), "utf8");
  assert.match(clientApi, /shouldAttachErrorToastGuidance/);
  assert.match(clientApi, /ErrorToastDescription/);

  const providerCard = fs.readFileSync(path.join(root, "pages/settings/components/ProviderStatusCard.tsx"), "utf8");
  assert.match(providerCard, /ErrorDiagnosticsGuidance/);

  const providerDialog = fs.readFileSync(path.join(root, "pages/settings/components/ProviderConfigDialog.tsx"), "utf8");
  assert.match(providerDialog, /ErrorDiagnosticsGuidance/);

  const directorPanel = fs.readFileSync(path.join(root, "components/directorNext/DirectorPanel.tsx"), "utf8");
  assert.match(directorPanel, /ErrorDiagnosticsGuidance/);

  const mainTsx = fs.readFileSync(path.join(root, "main.tsx"), "utf8");
  assert.match(mainTsx, /DiagnosticsFeedbackProvider/);
});

test("diagnostics card, error guidance, toast description, and bug feedback dialog render data-use notices in both locales", async () => {
  const clientDir = fileURLToPath(new URL("..", import.meta.url));
  const output = path.join(clientDir, "tests", `.diagnostics-purpose-ssr-${process.pid}-${Date.now()}.mjs`);
  const { build } = createRequire(import.meta.resolve("vite"))("esbuild");
  const hadWindow = Object.prototype.hasOwnProperty.call(globalThis, "window");
  const previousWindow = globalThis.window;

  const dialogStubPlugin = {
    name: "ssr-inline-dialog",
    setup(builder) {
      builder.onResolve({ filter: /^@\/components\/ui\/dialog$/ }, () => ({
        path: "ssr-inline-dialog",
        namespace: "ssr-stub",
      }));
      builder.onLoad({ filter: /.*/, namespace: "ssr-stub" }, () => ({
        resolveDir: clientDir,
        loader: "tsx",
        contents: `
          import React from "react";
          export function Dialog({ open, children }) { return open ? <div data-dialog-root>{children}</div> : null; }
          export function AppDialogContent({ title, description, footer, children }) {
            return (
              <section role="dialog" aria-label={typeof title === "string" ? title : undefined}>
                <h2>{title}</h2>
                {description ? <p>{description}</p> : null}
                <div>{children}</div>
                {footer ? <footer>{footer}</footer> : null}
              </section>
            );
          }
          const Box = ({ children }) => <div>{children}</div>;
          export const DialogTrigger = Box;
          export const DialogPortal = Box;
          export const DialogClose = Box;
          export const DialogOverlay = Box;
          export const DialogContent = Box;
          export const DialogHeader = Box;
          export const DialogFooter = Box;
          export const DialogTitle = Box;
          export const DialogDescription = Box;
        `,
      }));
    },
  };

  try {
    await build({
      stdin: {
        resolveDir: clientDir,
        loader: "tsx",
        contents: `
          import React from "react";
          import { renderToStaticMarkup } from "react-dom/server";
          import { MemoryRouter } from "react-router-dom";
          import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
          import { I18nextProvider } from "react-i18next";
          import { i18n, setLocale } from "./src/i18n/index";
          import { queryKeys } from "./src/api/queryKeys";
          import DiagnosticsSettingsCard from "./src/components/layout/DiagnosticsSettingsCard";
          import {
            BugFeedbackDialog,
            ErrorDiagnosticsGuidance,
            ErrorToastDescription,
          } from "./src/components/diagnostics";

          export async function renderAll(locale, options = {}) {
            await setLocale(locale);
            const includeDisplayVersion = options.includeDisplayVersion !== false;
            const queryClient = new QueryClient({
              defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity } },
            });
            queryClient.setQueryData(queryKeys.settings.diagnostics, {
              success: true,
              data: {
                runtime: "desktop",
                version: "0.9.11",
                ...(includeDisplayVersion ? { displayVersion: "v0.9.11 (beta · 2ee2deb6)" } : {}),
                release: "anwa-desktop@0.9.11-beta+2ee2deb6",
                sentryConfigured: false,
                telemetryEnabled: false,
                telemetryActive: false,
                canToggleTelemetry: true,
                tracesSampleRate: 0.05,
                summary: {
                  totalRequests: 12,
                  failureCount: 2,
                  countsByCategory: {
                    success: 10,
                    network_timeout: 1,
                    connection_reset: 0,
                    provider_4xx: 0,
                    provider_5xx: 1,
                    local_exception: 0,
                  },
                  medianDurationMs: 420,
                  maxDurationMs: 1800,
                  lastRecordedAt: null,
                },
              },
            });
            queryClient.setQueryData(["desktop", "diagnostics"], {
              enabled: false,
              sentryConfigured: false,
              release: "anwa-desktop@0.9.11-beta+2ee2deb6",
            });

            const wrap = (child) => renderToStaticMarkup(
              <I18nextProvider i18n={i18n}>
                <QueryClientProvider client={queryClient}>
                  <MemoryRouter>{child}</MemoryRouter>
                </QueryClientProvider>
              </I18nextProvider>,
            );

            return {
              settingsCard: wrap(<DiagnosticsSettingsCard />),
              guidanceFull: wrap(<ErrorDiagnosticsGuidance source="provider_test" />),
              guidanceCompact: wrap(<ErrorDiagnosticsGuidance compact source="director_failure" />),
              toastDescription: wrap(
                <ErrorToastDescription
                  description="Gateway timeout"
                  source="api_error_toast"
                  status={502}
                  errorCode="UPSTREAM_TIMEOUT"
                />,
              ),
              feedbackDialog: wrap(<BugFeedbackDialog open onOpenChange={() => {}} />),
            };
          }
        `,
      },
      bundle: true,
      platform: "node",
      format: "esm",
      packages: "external",
      jsx: "automatic",
      plugins: [dialogStubPlugin],
      alias: { "@": path.join(clientDir, "src") },
      define: {
        "import.meta.env": JSON.stringify({
          VITE_APP_VERSION: "0.9.11",
          VITE_APP_BUILD_CHANNEL: "beta",
          VITE_APP_BUILD_SHA: "deadbeef",
        }),
      },
      outfile: output,
    });

    const baseHref = pathToFileURL(output).href;
    const webMod = await import(baseHref);

    for (const [locale, catalog] of [["zh-CN", zhSettings], ["en", enSettings]]) {
      const rendered = await webMod.renderAll(locale);
      assert.ok(
        rendered.settingsCard.includes(catalog.diagnosticsDataPurposeNotice),
        `${locale} web DiagnosticsSettingsCard missing data-use notice`,
      );
      assert.ok(
        rendered.settingsCard.includes(
          catalog.diagnosticsVersionLabel.replace("{{version}}", "v0.9.11 (beta · 2ee2deb6)"),
        ),
        `${locale} web DiagnosticsSettingsCard missing status.displayVersion label`,
      );
      const fallbackRendered = await webMod.renderAll(locale, { includeDisplayVersion: false });
      assert.ok(
        fallbackRendered.settingsCard.includes(
          catalog.diagnosticsVersionLabel.replace("{{version}}", "v0.9.11 (beta · deadbeef)"),
        ),
        `${locale} web DiagnosticsSettingsCard missing APP_DISPLAY_VERSION fallback label`,
      );
      assert.ok(
        rendered.guidanceFull.includes(catalog.diagnosticsGuidancePurposeNote),
        `${locale} non-compact ErrorDiagnosticsGuidance missing data-use note`,
      );
      assert.ok(
        rendered.guidanceCompact.includes(catalog.diagnosticsGuidancePurposeNote),
        `${locale} compact ErrorDiagnosticsGuidance missing data-use note`,
      );
      assert.ok(
        rendered.toastDescription.includes(catalog.diagnosticsGuidancePurposeNote),
        `${locale} ErrorToastDescription missing data-use note`,
      );
      assert.ok(
        rendered.feedbackDialog.includes(catalog.bugFeedbackPrivacyNotice),
        `${locale} BugFeedbackDialog missing privacy notice`,
      );
      assert.ok(
        rendered.feedbackDialog.includes(catalog.bugFeedbackPurposeNotice),
        `${locale} BugFeedbackDialog missing data-use notice`,
      );
    }

    globalThis.window = {
      __AI_NOVEL_RUNTIME__: {
        mode: "desktop",
        appVersion: "0.9.11",
        buildChannel: "beta",
        buildSha: "cafebabe",
      },
    };
    const desktopMod = await import(`${baseHref}?desktop=1`);
    for (const [locale, catalog] of [["zh-CN", zhSettings], ["en", enSettings]]) {
      const rendered = await desktopMod.renderAll(locale);
      assert.ok(
        rendered.settingsCard.includes(catalog.diagnosticsDataPurposeNotice),
        `${locale} desktop DiagnosticsSettingsCard missing data-use notice`,
      );
      assert.ok(
        rendered.settingsCard.includes(catalog.diagnosticsDsnUnavailableHint),
        `${locale} desktop DiagnosticsSettingsCard missing desktop DSN hint`,
      );
      assert.ok(
        rendered.settingsCard.includes(
          catalog.diagnosticsVersionLabel.replace("{{version}}", "v0.9.11 (beta · 2ee2deb6)"),
        ),
        `${locale} desktop DiagnosticsSettingsCard missing status.displayVersion label`,
      );
      const fallbackRendered = await desktopMod.renderAll(locale, { includeDisplayVersion: false });
      assert.ok(
        fallbackRendered.settingsCard.includes(
          catalog.diagnosticsVersionLabel.replace("{{version}}", "v0.9.11 (beta · cafebabe)"),
        ),
        `${locale} desktop DiagnosticsSettingsCard missing desktop APP_DISPLAY_VERSION fallback label`,
      );
    }
  } finally {
    if (hadWindow) {
      globalThis.window = previousWindow;
    } else {
      delete globalThis.window;
    }
    if (fs.existsSync(output)) {
      fs.unlinkSync(output);
    }
  }
});

test("ErrorDiagnosticsGuidance resets on context/resetKey changes, ignores stale responses, and re-enables after ProviderConfigDialog, ProviderStatusCard, and DirectorPanel updates", async (t) => {
  const { JSDOM } = createRequire(new URL("../../site/package.json", import.meta.url))("jsdom");
  const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost/" });
  const { document } = dom.window;
  const restore = [];
  let rootInstance = null;
  t.after(async () => {
    if (rootInstance) {
      await act(async () => {
        rootInstance.unmount();
      });
      rootInstance = null;
    }
    restore.reverse().forEach((fn) => fn());
    dom.window.close();
  });
  for (const [name, value] of Object.entries({
    window: dom.window,
    document,
    Node: dom.window.Node,
    Element: dom.window.Element,
    DocumentFragment: dom.window.DocumentFragment,
    HTMLElement: dom.window.HTMLElement,
    HTMLFormElement: dom.window.HTMLFormElement,
    SVGElement: dom.window.SVGElement,
    MutationObserver: dom.window.MutationObserver,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    restore.push(() => previous ? Object.defineProperty(globalThis, name, previous) : delete globalThis[name]);
  }

  const clientDir = fileURLToPath(new URL("..", import.meta.url));
  const output = path.join(clientDir, "tests", `.diagnostics-reset-dom-${process.pid}-${Date.now()}.mjs`);
  const { build } = createRequire(import.meta.resolve("vite"))("esbuild");
  await build({
    stdin: {
      resolveDir: root,
      loader: "tsx",
      contents: `
        export { ErrorDiagnosticsGuidance } from "./components/diagnostics";
        export { default as SettingsPage } from "./pages/settings/SettingsPage";
        export { default as ProviderStatusCard } from "./pages/settings/components/ProviderStatusCard";
        export { default as DirectorPanel } from "./components/directorNext/DirectorPanel";
        export { apiClient } from "./api/client";
        export { queryKeys } from "./api/queryKeys";
        export { setLocale, i18n } from "./i18n";
      `,
    },
    bundle: true,
    platform: "node",
    format: "esm",
    packages: "external",
    jsx: "automatic",
    alias: { "@": root },
    define: { "import.meta.env": "{}" },
    logLevel: "silent",
    plugins: [
      nodeStyles,
      {
        name: "in-place-dialog",
        setup(builder) {
          builder.onResolve({ filter: /^@\/components\/ui\/dialog$/ }, () => ({ path: "dialog", namespace: "test" }));
          builder.onLoad({ filter: /.*/, namespace: "test" }, () => ({
            loader: "jsx",
            resolveDir: root,
            contents: `
              export const Dialog = ({ open, children }) => open ? children : null;
              export const AppDialogContent = ({ children, footer, title }) => (
                <section role="dialog" aria-label={typeof title === "string" ? title : undefined}>
                  {children}
                  <footer>{footer}</footer>
                </section>
              );
              const Box = ({ children }) => <div>{children}</div>;
              export const DialogTrigger = Box;
              export const DialogPortal = Box;
              export const DialogClose = Box;
              export const DialogOverlay = Box;
              export const DialogContent = Box;
              export const DialogHeader = Box;
              export const DialogFooter = Box;
              export const DialogTitle = Box;
              export const DialogDescription = Box;
            `,
          }));
        },
      },
    ],
    outfile: output,
  });
  t.after(() => {
    if (fs.existsSync(output)) fs.unlinkSync(output);
  });

  const mod = await import(pathToFileURL(output).href);
  await mod.setLocale("zh-CN");
  const { act, createElement: h } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
  const { MemoryRouter } = await import("react-router-dom");
  const { I18nextProvider } = await import("react-i18next");

  const findButton = (text) => [...document.querySelectorAll("button")].find((btn) => btn.textContent?.includes(text));
  const flush = (fn) => act(async () => {
    await fn?.();
    await new Promise((resolve) => setTimeout(resolve, 15));
  });

  // 1) Direct ErrorDiagnosticsGuidance reset & stale response guard
  let sendCalls = [];
  let deferredResolve = null;
  mod.apiClient.defaults.adapter = async (config) => {
    if (config.url === "/diagnostics/send-once") {
      sendCalls.push(JSON.parse(config.data));
      if (sendCalls.length === 3) {
        return new Promise((resolve) => {
          deferredResolve = () => resolve({
            data: { success: true, data: { sent: true, eventId: "cccccccccccccccccccccccccccccccc" } },
            status: 200,
            statusText: "OK",
            headers: {},
            config,
          });
        });
      }
      return {
        data: { success: true, data: { sent: true, eventId: `${String(sendCalls.length).repeat(32)}` } },
        status: 200,
        statusText: "OK",
        headers: {},
        config,
      };
    }
    return { data: { success: true, data: null }, status: 200, statusText: "OK", headers: {}, config };
  };

  const rootEl = document.querySelector("#root");
  rootInstance = createRoot(rootEl);

  const renderGuidance = (props) => flush(() => rootInstance.render(
    h(I18nextProvider, { i18n: mod.i18n }, h(mod.ErrorDiagnosticsGuidance, props)),
  ));

  await renderGuidance({ source: "unit_test", context: { provider: "deepseek", model: "deepseek-chat" }, resetKey: "a" });
  await flush(() => findButton(zhSettings.diagnosticsSendOnceButton).click());
  let sentBtn = findButton(zhSettings.diagnosticsGuidanceSentShort);
  assert.ok(sentBtn, "button should show sent label after successful send");
  assert.equal(sentBtn.disabled, true, "button should be disabled after successful send");

  // Fresh inline context object with identical values must NOT reset sent state.
  await renderGuidance({ source: "unit_test", context: { provider: "deepseek", model: "deepseek-chat" }, resetKey: "a" });
  assert.equal(findButton(zhSettings.diagnosticsGuidanceSentShort)?.disabled, true);

  // Changing context.model resets state to idle & re-enables button.
  await renderGuidance({ source: "unit_test", context: { provider: "deepseek", model: "deepseek-reasoner" }, resetKey: "a" });
  let sendBtn = findButton(zhSettings.diagnosticsSendOnceButton);
  assert.ok(sendBtn && !sendBtn.disabled, "changing context.model must re-enable send button");
  await flush(() => sendBtn.click());
  assert.equal(sendCalls.length, 2);
  assert.equal(findButton(zhSettings.diagnosticsGuidanceSentShort)?.disabled, true);

  // Start a pending send, change resetKey before resolve, then resolve stale response -> must stay enabled.
  await renderGuidance({ source: "unit_test", context: { provider: "deepseek", model: "deepseek-reasoner" }, resetKey: "b" });
  await flush(() => findButton(zhSettings.diagnosticsSendOnceButton).click());
  assert.equal(sendCalls.length, 3);
  await renderGuidance({ source: "unit_test", context: { provider: "deepseek", model: "deepseek-reasoner" }, resetKey: "c" });
  await flush(() => deferredResolve?.());
  sendBtn = findButton(zhSettings.diagnosticsSendOnceButton);
  assert.ok(sendBtn && !sendBtn.disabled, "stale in-flight response must not disable new error guidance");

  // 2) ProviderConfigDialog re-test via SettingsPage clears old result and re-enables button on second failure.
  let dialogSendOnceCalls = 0;
  let llmTestCalls = 0;
  const provider = {
    provider: "custom_example",
    name: "测试厂商",
    kind: "custom",
    isConfigured: true,
    isActive: true,
    currentModel: "model-alpha",
    currentBaseURL: "https://provider.example/v1",
    currentAuthMode: "bearer",
    requestProtocol: "openai_compatible",
    models: ["model-alpha"],
    hiddenModels: [],
  };
  mod.apiClient.defaults.adapter = async (config) => {
    if (config.url === "/settings/api-keys") {
      return { data: { success: true, data: [provider] }, status: 200, statusText: "OK", headers: {}, config };
    }
    if (config.url === "/settings/api-keys/balances") {
      return { data: { success: true, data: [] }, status: 200, statusText: "OK", headers: {}, config };
    }
    if (config.url === "/llm/test") {
      llmTestCalls += 1;
      return {
        data: {
          success: true,
          data: {
            success: false,
            latency: 15,
            plain: { ok: false, error: `bad key #${llmTestCalls}` },
            structured: null,
          },
        },
        status: 200,
        statusText: "OK",
        headers: {},
        config,
      };
    }
    if (config.url === "/diagnostics/send-once") {
      dialogSendOnceCalls += 1;
      return {
        data: { success: true, data: { sent: true, eventId: `${String(dialogSendOnceCalls).repeat(32)}` } },
        status: 200,
        statusText: "OK",
        headers: {},
        config,
      };
    }
    return { data: { success: true, data: null }, status: 200, statusText: "OK", headers: {}, config };
  };

  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity }, mutations: { retry: false } },
  });
  queryClient.setQueryData(mod.queryKeys.settings.apiKeys, { success: true, data: [provider] });
  queryClient.setQueryData(mod.queryKeys.settings.apiKeyBalances, { success: true, data: [] });
  await flush(() => rootInstance.render(
    h(I18nextProvider, { i18n: mod.i18n }, h(QueryClientProvider, { client: queryClient }, h(MemoryRouter, null, h(mod.SettingsPage)))),
  ));

  const openDialogBtn = findButton("管理连接");
  assert.ok(openDialogBtn, `should find button to open provider detail; found: ${[...document.querySelectorAll("button")].map((b) => b.textContent?.trim()).join(" | ")}`);
  await flush(() => openDialogBtn.click());

  const dialog = document.querySelector('[data-testid="provider-detail-workspace"]');
  assert.ok(dialog, "provider detail workspace should be open");
  const findDialogButton = (text) => [...dialog.querySelectorAll("button")].find((btn) => btn.textContent?.includes(text));

  // First test failure -> send once -> becomes sent & disabled.
  await flush(() => findDialogButton("测试连接").click());
  await flush(() => findDialogButton(zhSettings.diagnosticsSendOnceButton).click());
  assert.equal(dialogSendOnceCalls, 1);
  assert.equal(findDialogButton(zhSettings.diagnosticsGuidanceSentShort)?.disabled, true);

  // Second test failure inside the SAME dialog -> send button is reset & enabled again.
  await flush(() => findDialogButton("测试连接").click());
  assert.equal(llmTestCalls, 2);
  const reenabledDialogSendBtn = findDialogButton(zhSettings.diagnosticsSendOnceButton);
  assert.ok(reenabledDialogSendBtn && !reenabledDialogSendBtn.disabled, "re-testing in ProviderConfigDialog must re-enable send button");
  await flush(() => reenabledDialogSendBtn.click());
  assert.equal(dialogSendOnceCalls, 2);
  assert.equal(findDialogButton(zhSettings.diagnosticsGuidanceSentShort)?.disabled, true);

  // 3) ProviderStatusCard re-test with new testAttempt re-enables send button even with identical testResult text.
  let cardSendCalls = 0;
  mod.apiClient.defaults.adapter = async (config) => {
    if (config.url === "/diagnostics/send-once") {
      cardSendCalls += 1;
      return {
        data: { success: true, data: { sent: true, eventId: `${String(cardSendCalls).repeat(32)}` } },
        status: 200,
        statusText: "OK",
        headers: {},
        config,
      };
    }
    return { data: { success: true, data: null }, status: 200, statusText: "OK", headers: {}, config };
  };
  const noop = () => {};
  const renderCard = (attempt) => flush(() => rootInstance.render(
    h(
      I18nextProvider,
      { i18n: mod.i18n },
      h(
        QueryClientProvider,
        { client: queryClient },
        h(mod.ProviderStatusCard, {
          item: {
            provider,
            isBalanceLoading: false,
            isBalanceRefreshing: false,
            canRefreshBalance: false,
            isReasoningUpdating: false,
            isTesting: false,
            testResult: "Connection failed",
            testFailed: true,
            testAttempt: attempt,
          },
          onOpenConfig: noop,
          onTest: noop,
          onRefreshModels: noop,
          onRefreshBalance: noop,
          onSetReasoning: noop,
          onSetHiddenModels: noop,
          onRemove: noop,
          isRemoving: false,
          isRefreshingModels: false,
        }),
      ),
    ),
  ));

  await renderCard(1);
  await flush(() => findButton(zhSettings.diagnosticsSendOnceButton).click());
  assert.equal(findButton(zhSettings.diagnosticsGuidanceSentShort)?.disabled, true);
  await renderCard(2);
  assert.equal(findButton(zhSettings.diagnosticsSendOnceButton)?.disabled, false);

  // 4) DirectorPanel transition to a new failed runId/controlVersion/detail re-enables send button.
  const directorQueryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity } },
  });
  const baseView = (runId, controlVersion, detail) => ({
    runId,
    mode: "failed",
    driver: "auto",
    headline: "Failed",
    nextActionGuidance: "Retry",
    detail,
    progress: { done: 1, total: 5 },
    debts: { count: 0, chapterOrders: [] },
    availableActions: [],
    sourceTrace: { planVersion: 1, controlVersion },
  });
  const renderDirector = (view) => flush(() => rootInstance.render(
    h(I18nextProvider, { i18n: mod.i18n }, h(QueryClientProvider, { client: directorQueryClient }, h(MemoryRouter, null, h(mod.DirectorPanel, { view, novelId: "novel-1" })))),
  ));

  await renderDirector(baseView("run-1", 1, "Timeout error A"));
  await flush(() => findButton(zhSettings.diagnosticsSendOnceButton).click());
  assert.equal(findButton(zhSettings.diagnosticsGuidanceSentShort)?.disabled, true);

  await renderDirector(baseView("run-2", 2, "Timeout error B"));
  assert.equal(findButton(zhSettings.diagnosticsSendOnceButton)?.disabled, false);
});

test("diagnostics guidance settings link policy hides dead links in demo and mobile while keeping desktop/web intact", async () => {
  const guidanceMod = await import("../src/lib/diagnosticsGuidancePolicy.ts");
  assert.equal(guidanceMod.canOpenDiagnosticsSettings({ isDemo: false, isMobile: false }), true);
  assert.equal(guidanceMod.canOpenDiagnosticsSettings({ isDemo: true, isMobile: false }), false);
  assert.equal(guidanceMod.canOpenDiagnosticsSettings({ isDemo: false, isMobile: true }), false);
  assert.equal(guidanceMod.canOpenDiagnosticsSettings({ isDemo: true, isMobile: true }), false);

  const clientDir = fileURLToPath(new URL("..", import.meta.url));
  const output = path.join(clientDir, "tests", `.diagnostics-guidance-routes-${process.pid}-${Date.now()}.mjs`);
  const { build } = createRequire(import.meta.resolve("vite"))("esbuild");
  const hadWindow = Object.prototype.hasOwnProperty.call(globalThis, "window");
  const previousWindow = globalThis.window;

  let isMobileMatches = false;
  const mockWindow = {
    location: { href: "http://localhost/", origin: "http://localhost", hash: "", pathname: "/novels" },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    fetch: async () => { throw new Error("unexpected fetch"); },
    matchMedia: (query) => ({
      matches: query.includes("767px") ? isMobileMatches : false,
      media: query,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
    }),
  };
  globalThis.window = mockWindow;

  try {
    await build({
      stdin: {
        resolveDir: clientDir,
        loader: "tsx",
        contents: `
          export { renderToStaticMarkup } from "react-dom/server";
          export { createElement } from "react";
          export { I18nextProvider } from "react-i18next";
          export { i18n, setLocale } from "@/i18n";
          export { ErrorDiagnosticsGuidance } from "@/components/diagnostics/ErrorDiagnosticsGuidance";
          export { setDemoVisitorNamespace } from "@/lib/demoSession";
        `,
      },
      bundle: true,
      platform: "node",
      format: "esm",
      packages: "external",
      jsx: "automatic",
      alias: { "@": path.join(clientDir, "src") },
      define: { "import.meta.env": "{}" },
      outfile: output,
      logLevel: "silent",
      plugins: [nodeStyles],
    });
    const mod = await import(pathToFileURL(output).href);
    await mod.setLocale("zh-CN");
    const renderGuidance = () => mod.renderToStaticMarkup(
      mod.createElement(
        mod.I18nextProvider,
        { i18n: mod.i18n },
        mod.createElement(mod.ErrorDiagnosticsGuidance, { source: "toast_error" }),
      ),
    );

    // 1) Desktop / standard web: settings link visible.
    mod.setDemoVisitorNamespace("");
    isMobileMatches = false;
    const desktopHtml = renderGuidance();
    assert.ok(desktopHtml.includes(zhSettings.diagnosticsGuidanceSettings));
    assert.ok(desktopHtml.includes(zhSettings.diagnosticsSendOnceButton));
    assert.ok(desktopHtml.includes(zhSettings.diagnosticsGuidanceFeedback));

    // 2) Demo mode (even outside DemoRuntime provider, matching <Toaster />): settings link hidden.
    mod.setDemoVisitorNamespace("visitor-demo-1");
    isMobileMatches = false;
    const demoHtml = renderGuidance();
    assert.equal(demoHtml.includes(zhSettings.diagnosticsGuidanceSettings), false);
    assert.ok(demoHtml.includes(zhSettings.diagnosticsSendOnceButton));
    assert.ok(demoHtml.includes(zhSettings.diagnosticsGuidanceFeedback));
    assert.ok(demoHtml.includes(zhSettings.diagnosticsGuidancePurposeNote));

    // 3) Mobile viewport: settings link hidden, local actions remain.
    mod.setDemoVisitorNamespace("");
    isMobileMatches = true;
    const mobileHtml = renderGuidance();
    assert.equal(mobileHtml.includes(zhSettings.diagnosticsGuidanceSettings), false);
    assert.ok(mobileHtml.includes(zhSettings.diagnosticsSendOnceButton));
    assert.ok(mobileHtml.includes(zhSettings.diagnosticsGuidanceFeedback));
    assert.ok(mobileHtml.includes(zhSettings.diagnosticsGuidancePurposeNote));

    mod.setDemoVisitorNamespace("");
  } finally {
    if (hadWindow) {
      globalThis.window = previousWindow;
    } else {
      delete globalThis.window;
    }
    if (fs.existsSync(output)) {
      fs.unlinkSync(output);
    }
  }
});

test("desktop diagnostics preference toggle writes strictly sequentially and rolls back on server failure", async () => {
  const cardSource = fs.readFileSync(path.join(root, "components/layout/DiagnosticsSettingsCard.tsx"), "utf8");
  assert.doesNotMatch(cardSource, /Promise\.all\(\[\s*setDesktopDiagnosticsEnabled/);
  assert.match(cardSource, /syncDesktopDiagnosticsPreference/);

  const { syncDesktopDiagnosticsPreference } = await import("../src/lib/desktopDiagnosticsToggle.ts");

  // 1) Strict serialization: server write starts only after main write resolves.
  const events = [];
  let inFlight = 0;
  let maxInFlight = 0;
  await syncDesktopDiagnosticsPreference({
    nextEnabled: true,
    previousEnabled: false,
    setDesktopMainEnabled: async (value) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      events.push(`main:${value}:start`);
      await new Promise((resolve) => setTimeout(resolve, 10));
      events.push(`main:${value}:end`);
      inFlight -= 1;
    },
    setLocalServerEnabled: async (value) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      events.push(`server:${value}:start`);
      await new Promise((resolve) => setTimeout(resolve, 5));
      events.push(`server:${value}:end`);
      inFlight -= 1;
    },
  });
  assert.equal(maxInFlight, 1);
  assert.deepEqual(events, ["main:true:start", "main:true:end", "server:true:start", "server:true:end"]);

  // 2) Main write failure aborts before touching local server.
  let serverCalled = false;
  await assert.rejects(
    () => syncDesktopDiagnosticsPreference({
      nextEnabled: true,
      previousEnabled: false,
      setDesktopMainEnabled: async () => { throw new Error("main-write-failed"); },
      setLocalServerEnabled: async () => { serverCalled = true; },
    }),
    /main-write-failed/,
  );
  assert.equal(serverCalled, false);

  // 3) Server write failure rolls back main preference to previousEnabled and rethrows original error.
  const rollbackCalls = [];
  await assert.rejects(
    () => syncDesktopDiagnosticsPreference({
      nextEnabled: true,
      previousEnabled: false,
      setDesktopMainEnabled: async (value) => { rollbackCalls.push(value); },
      setLocalServerEnabled: async () => { throw new Error("server-sync-failed"); },
    }),
    /server-sync-failed/,
  );
  assert.deepEqual(rollbackCalls, [true, false]);
});
