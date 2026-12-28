import test from "node:test";
import assert from "node:assert/strict";
import * as presentation from "../src/pages/settings/models/providerPresentation.ts";
import { presentUiFeedback, setLocale } from "../src/i18n/index.ts";

test("provider address: preview fills resolved URL and first model, preserving other fields", () => {
  const initial = { baseURL: "https://gateway.invalid/", model: "", name: "自定义" };
  const resolvedBaseURL = "https://gateway.invalid/v1";
  const updated = presentation.applyProviderPreview(initial, initial.baseURL, { models: ["gpt-4o"], resolvedBaseURL });
  assert.deepEqual(updated, { ...initial, baseURL: resolvedBaseURL, model: "gpt-4o" });
  assert.deepEqual(presentation.applyProviderPreview(updated, resolvedBaseURL, { models: ["another"] }), updated);
  assert.deepEqual(presentation.applyProviderPreview(updated, initial.baseURL, { models: ["other"], resolvedBaseURL: "https://old.invalid" }), updated);
});

test("provider address: preview request snapshot rejects changed URL, key, auth mode or protocol", () => {
  const base = { baseURL: "https://gateway.invalid/", key: "key-1", authMode: "bearer", requestProtocol: "openai_compatible" };
  assert.equal(presentation.previewRequestMatches(base, { ...base, baseURL: " https://gateway.invalid/ " }), true);
  for (const change of [
    { baseURL: "https://other.invalid/" },
    { key: "key-2" },
    { key: undefined },
    { authMode: "x-api-key" },
    { requestProtocol: "anthropic" },
  ]) {
    assert.equal(presentation.previewRequestMatches(base, { ...base, ...change }), false, JSON.stringify(change));
  }
});

test("provider address: settings and onboarding show the Chinese server error unchanged", async () => {
  await setLocale("zh-CN");
  const message = "目标地址返回了网页内容而非 JSON 数据，请检查 API 地址是否缺少 /v1 路径。";
  const error = new Error(message);
  assert.equal(presentUiFeedback(presentation.modelError(error, "previewFailed")), message);
  assert.equal(presentUiFeedback(error), message);
});

test("provider address: API presentation retains both attempts when the second path rejects authentication", async () => {
  const { presentApiError } = await import("../src/i18n/index.ts");
  await setLocale("zh-CN");
  const error = "原地址：目标地址返回了网页内容而非 JSON 数据，请检查 API 地址是否缺少 /v1 路径。 已尝试补全 /v1 路径：获取模型列表失败（HTTP 403）。鉴权失败，请检查 API Key 和访问权限。";
  const uiMessage = { key: "settingsPages:modelManagement.modelFetchDetail", params: { error } };
  const { title } = presentApiError(400, { error, uiMessage });
  assert.equal(title, "未能获取模型列表，请检查 API URL，或手动填写一个默认模型。" + error);
});

test("provider address: English errors explain HTML, authentication and stale edits", async t => {
  const { presentApiError } = await import("../src/i18n/index.ts");
  await setLocale("en");
  t.after(() => setLocale("zh-CN"));
  for (const [name, expected] of [
    ["modelEndpointHtml", /HTML.*\/v1/],
    ["modelEndpointRetryHtml", /\/v1.*HTML/],
    ["modelEndpointAuth", /Authentication.*401/],
    ["modelEndpointRetryAuth", /Authentication.*\/v1.*401/],
    ["modelConfigVersionConflict", /Refresh/],
  ]) {
    const uiMessage = { key: "serviceErrors:" + name, params: { status: 401 } };
    assert.match(presentApiError(name === "modelConfigVersionConflict" ? 409 : 400, { uiMessage }).title, expected);
  }
  for (const [name, expected, params] of [
    ["modelEndpointNotFound", /not found.*404/, { status: 404 }],
    ["modelEndpointMethodNotAllowed", /does not support listing models.*405/, { status: 405 }],
    ["modelEndpointHttpTimeout", /timed out.*408/, { status: 408 }],
    ["modelEndpointRateLimited", /Too many requests.*429/, { status: 429 }],
    ["modelEndpointServiceError", /Could not fetch.*500/, { status: 500 }],
    ["modelEndpointInvalidJson", /valid JSON/, undefined],
    ["modelEndpointRequestTimeout", /timed out/i, undefined],
    ["modelEndpointNetwork", /Could not connect/i, undefined],
    ["modelEndpointEmptyList", /empty/i, undefined],
    ["modelEndpointMissingUrl", /No usable API URL/, undefined],
    ["modelEndpointUrlInvalid", /URL format/, undefined],
    ["modelEndpointUrlCredentials", /without a username/, undefined],
    ["modelConnectionEmptyRoot", /returned no content/, undefined],
    ["modelConnectionNotFound", /not found \(404\)/, undefined],
    ["modelConnectionInvalidJson", /valid JSON.*request protocol/, undefined],
    ["modelConnectionTimeout", /connection test timed out/i, undefined],
    ["modelConnectionNetwork", /Could not connect/i, undefined],
  ]) {
    const uiMessage = { key: "serviceErrors:" + name, ...(params ? { params } : {}) };
    const title = presentApiError(400, { uiMessage }).title;
    assert.match(title, expected, name);
    assert.doesNotMatch(title, /[\u4e00-\u9fff]/, name);
  }
});
