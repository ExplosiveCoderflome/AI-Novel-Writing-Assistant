import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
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
    "diagnosticsReleaseLabel",
  ];

  for (const key of requiredKeys) {
    assert.ok(zhSettings[key], `missing zh-CN settingsPages.${key}`);
    assert.ok(enSettings[key], `missing en settingsPages.${key}`);
  }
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

          export async function renderAll(locale) {
            await setLocale(locale);
            const queryClient = new QueryClient({
              defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity } },
            });
            queryClient.setQueryData(queryKeys.settings.diagnostics, {
              success: true,
              data: {
                runtime: "desktop",
                version: "0.9.10",
                release: "anwa-desktop@0.9.10",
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
              release: "anwa-desktop@0.9.10",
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
      define: { "import.meta.env": "{}" },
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

    globalThis.window = { __AI_NOVEL_RUNTIME__: { mode: "desktop" } };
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
