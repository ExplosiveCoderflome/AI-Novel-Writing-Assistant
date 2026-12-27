import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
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
});
