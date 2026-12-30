import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";
import axios from "axios";
import {
  createUiMessageError,
  presentApiError,
  presentErrorMessage,
  setLocale,
} from "../src/i18n/index.ts";

async function carryoverClientHarness() {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const output = path.join(root, "tests", `.carryover-client-${process.pid}-${Date.now()}.mjs`);
  const { build } = createRequire(import.meta.resolve("vite"))("esbuild");
  try {
    await build({
      stdin: {
        resolveDir: root,
        loader: "ts",
        contents: `
          export { apiClient } from "./src/api/client";
          export { generateCreativeCarryoverContract } from "./src/api/creativeCarryoverContract";
          export { notices } from "@/components/ui/toast";
          export { presentErrorMessage, setLocale } from "./src/i18n";
        `,
      },
      bundle: true,
      platform: "node",
      format: "esm",
      packages: "external",
      alias: { "@": path.join(root, "src") },
      define: { "import.meta.env": "{}" },
      outfile: output,
      logLevel: "silent",
      plugins: [
        {
          name: "capture-notifications",
          setup(build) {
            build.onResolve({ filter: /components\/ui\/toast$/ }, () => ({
              path: "toast",
              namespace: "test-toast",
            }));
            build.onLoad({ filter: /.*/, namespace: "test-toast" }, () => ({
              contents: "export const notices = []; export const toast = { error: (...args) => notices.push(args) };",
              loader: "js",
            }));
          },
        },
      ],
    });
    const harness = await import(pathToFileURL(output).href);
    await harness.setLocale("zh-CN");
    return harness;
  } finally {
    if (fs.existsSync(output)) {
      fs.unlinkSync(output);
    }
  }
}

test("承接方案校验失败在两种语言均显示明确缺项与重新生成建议", async (t) => {
  t.after(() => setLocale("zh-CN"));
  const cases = [
    ["en", "carryoverInvalidAdaptationPlan", /hooks.*conflict loops.*payoff pacing.*conversion plan.*chapters 1–3.*regenerate/i],
    ["zh-CN", "carryoverInvalidAdaptationPlan", /钩子.*冲突循环.*爽点节奏.*新书转换方案.*前三章.*重新生成/],
    ["en", "carryoverInvalidContinuationPlan", /final character states.*unresolved threads.*chapters 1–3.*regenerate/i],
    ["zh-CN", "carryoverInvalidContinuationPlan", /终局人物状态.*未完线索.*前三章.*重新生成/],
    ["en", "carryoverIncompletePlan", /carryover plan is incomplete.*regenerate/i],
    ["zh-CN", "carryoverIncompletePlan", /承接方案字段不完整.*重新生成/],
  ];
  for (const [locale, key, expected] of cases) {
    await setLocale(locale);
    const result = presentApiError(422, { uiMessage: { key: `serviceErrors:${key}` } });
    assert.match(result.title, expected, `${locale}:${key}`);
  }
});

test("presentErrorMessage 随界面语言切换实时更新承接方案错误与来源不匹配提示", async (t) => {
  t.after(() => setLocale("zh-CN"));
  const apiStyleError = Object.assign(new Error("initial"), {
    status: 422,
    details: { uiMessage: { key: "serviceErrors:carryoverInvalidAdaptationPlan" } },
    uiMessage: { key: "serviceErrors:carryoverInvalidAdaptationPlan" },
  });
  const mismatchError = createUiMessageError({
    key: "novelSetup:presentation.theCarryoverPlanDoesNotMatchTheSelectedReference",
  });

  await setLocale("zh-CN");
  assert.match(presentErrorMessage(apiStyleError), /钩子.*重新生成/);
  assert.match(presentErrorMessage(mismatchError), /与当前参考作品不一致/);

  await setLocale("en");
  assert.match(presentErrorMessage(apiStyleError), /hooks.*regenerate/i);
  assert.match(presentErrorMessage(mismatchError), /does not match the selected reference/i);
});

test("generateCreativeCarryoverContract 透传 AbortSignal，取消请求不弹网络错误 toast，422 错误支持切换语言", async (t) => {
  const { apiClient, generateCreativeCarryoverContract, notices, presentErrorMessage: present, setLocale: switchLocale } =
    await carryoverClientHarness();
  t.after(() => switchLocale("zh-CN"));

  const controller = new AbortController();
  let capturedConfig;
  apiClient.defaults.adapter = async (config) => {
    capturedConfig = config;
    const cancelError = new axios.CanceledError("canceled", axios.AxiosError.ERR_CANCELED, config);
    throw cancelError;
  };
  await assert.rejects(
    generateCreativeCarryoverContract(
      { mode: "adaptation", bookAnalysisId: "analysis-1" },
      { signal: controller.signal },
    ),
    (error) => axios.isCancel(error) || error.code === "ERR_CANCELED",
  );
  assert.equal(capturedConfig.signal, controller.signal);
  assert.equal(Object.hasOwn(JSON.parse(capturedConfig.data), "signal"), false);
  assert.equal(notices.length, 0);

  apiClient.defaults.adapter = async (config) => {
    throw new axios.AxiosError("Request failed with status code 422", "ERR_BAD_RESPONSE", config, null, {
      status: 422,
      statusText: "Unprocessable Entity",
      headers: {},
      config,
      data: {
        success: false,
        error: "参考创作方案需包含钩子、冲突循环、爽点节奏、新书转换方案和前三章方向。请重新生成。",
        uiMessage: { key: "serviceErrors:carryoverInvalidAdaptationPlan" },
      },
    });
  };
  let caughtError;
  try {
    await generateCreativeCarryoverContract(
      { mode: "adaptation", bookAnalysisId: "analysis-1" },
      { signal: new AbortController().signal },
    );
  } catch (error) {
    caughtError = error;
  }
  assert.ok(caughtError);
  assert.equal(caughtError.status, 422);
  await switchLocale("zh-CN");
  assert.match(present(caughtError), /钩子.*重新生成/);
  await switchLocale("en");
  assert.match(present(caughtError), /hooks.*regenerate/i);
});
