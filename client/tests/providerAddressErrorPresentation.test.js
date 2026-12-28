import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

async function buildRuntime(t) {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const output = path.join(root, "tests", `.provider-address-errors-${process.pid}-${Date.now()}.mjs`);
  const { build } = createRequire(import.meta.resolve("vite"))("esbuild");
  try {
    await build({
      stdin: {
        resolveDir: root,
        loader: "ts",
        contents: `
import { AxiosError } from "axios";
import { apiClient } from "./src/api/client";
import { presentApiError, presentErrorMessage, presentUiFeedback, setLocale } from "./src/i18n";
import { modelError } from "./src/pages/settings/models/providerPresentation";
export { presentApiError, presentErrorMessage, presentUiFeedback, setLocale, modelError };
export async function dispatch(body, status) {
  apiClient.defaults.adapter = async config => {
    throw new AxiosError("Request failed with status code " + status, "ERR_BAD_REQUEST", config, undefined, {
      status, statusText: "error", headers: {}, config, data: body,
    });
  };
  try {
    await apiClient.post("/custom-providers/models", {}, { errorPresentation: "inline" });
  } catch (error) {
    return error;
  }
  throw new Error("expected the request to reject");
}`,
      },
      bundle: true,
      platform: "node",
      format: "esm",
      packages: "external",
      alias: { "@": path.join(root, "src") },
      define: { "import.meta.env": "{}" },
      outfile: output,
      logLevel: "silent",
    });
    const runtime = await import(pathToFileURL(output).href);
    t.after(() => {
      if (fs.existsSync(output)) fs.unlinkSync(output);
    });
    return runtime;
  } catch (error) {
    if (fs.existsSync(output)) fs.unlinkSync(output);
    throw error;
  }
}

test("provider address: normalized modelEndpointAuth error keeps the server uiMessage for inline feedback", async t => {
  const runtime = await buildRuntime(t);
  t.after(() => runtime.setLocale("zh-CN"));
  await runtime.setLocale("zh-CN");
  const body = {
    success: false,
    error: "获取模型列表失败（HTTP 403）。鉴权失败，请检查 API Key 和访问权限。",
    uiMessage: { key: "serviceErrors:modelEndpointAuth", params: { status: 403 } },
  };
  const error = await runtime.dispatch(body, 403);
  const expected = "鉴权失败（HTTP 403），请检查 API Key 和访问权限。";
  assert.equal(runtime.presentApiError(403, body).title, expected);
  assert.equal(runtime.presentErrorMessage(error), expected);
  assert.equal(runtime.presentUiFeedback(runtime.modelError(error, "previewFailed")), expected);
  const withDetail = {
    success: false,
    error: "upstream raw",
    message: "详细后端说明",
    uiMessage: { key: "serviceErrors:modelEndpointAuth", params: { status: 403 } },
  };
  const detailError = await runtime.dispatch(withDetail, 403);
  const presented = runtime.presentApiError(403, withDetail);
  assert.equal(runtime.presentErrorMessage(detailError), `${presented.title} ${presented.description}`);
});

test("provider address: normalized modelEndpointRetryAuth error keeps the /v1 retry diagnosis", async t => {
  const runtime = await buildRuntime(t);
  t.after(() => runtime.setLocale("zh-CN"));
  await runtime.setLocale("zh-CN");
  for (const status of [401, 403]) {
    const body = {
      success: false,
      error: `原地址：目标地址返回了网页内容而非 JSON 数据，请检查 API 地址是否缺少 /v1 路径。 已尝试补全 /v1 路径：获取模型列表失败（HTTP ${status}）。鉴权失败，请检查 API Key 和访问权限。`,
      uiMessage: { key: "serviceErrors:modelEndpointRetryAuth", params: { status } },
    };
    const error = await runtime.dispatch(body, 400);
    const expected = `原地址无法获取模型列表，补全 /v1 后鉴权失败（HTTP ${status}），请检查 API Key 和访问权限。`;
    assert.equal(runtime.presentApiError(400, body).title, expected);
    assert.equal(runtime.presentErrorMessage(error), expected);
    assert.equal(runtime.presentUiFeedback(error), expected);
  }
});

test("provider address: normalized modelFetchDetail error keeps the manual default model guidance", async t => {
  const runtime = await buildRuntime(t);
  t.after(() => runtime.setLocale("zh-CN"));
  await runtime.setLocale("zh-CN");
  const detail = "获取模型列表失败（HTTP 404）。模型列表路径不存在，请检查 API 地址。";
  const body = {
    success: false,
    error: `未能获取模型列表，请检查 API URL，或手动填写一个默认模型：${detail}`,
    uiMessage: { key: "settingsPages:modelManagement.modelFetchDetail", params: { error: detail } },
  };
  const error = await runtime.dispatch(body, 400);
  const expected = runtime.presentApiError(400, body).title;
  assert.match(expected, /手动填写一个默认模型/);
  assert.match(expected, /HTTP 404/);
  assert.equal(runtime.presentErrorMessage(error), expected);
  assert.equal(runtime.presentUiFeedback(runtime.modelError(error, "previewFailed")), expected);
  assert.doesNotMatch(runtime.presentErrorMessage(error), /模型或 API 地址不可用（404）/);
});

test("provider address: legacy errors without uiMessage still use explainModelError", async t => {
  const runtime = await buildRuntime(t);
  t.after(() => runtime.setLocale("zh-CN"));
  await runtime.setLocale("zh-CN");
  const forbidden = { success: false, error: "上游服务返回 HTTP 403" };
  const forbiddenError = await runtime.dispatch(forbidden, 403);
  assert.match(runtime.presentApiError(403, forbidden).title, /模型服务拒绝访问（403）/);
  assert.match(runtime.presentErrorMessage(forbiddenError), /模型服务拒绝访问（403）/);
  assert.match(runtime.presentErrorMessage(new Error("fetch failed")), /无法连接模型服务/);
});
