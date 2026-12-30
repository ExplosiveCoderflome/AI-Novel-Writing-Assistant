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

test("provider address: API presentation keeps structured /v1 retry auth without Chinese error interpolation", async () => {
  const { presentApiError } = await import("../src/i18n/index.ts");
  await setLocale("zh-CN");
  const uiMessage = { key: "serviceErrors:modelEndpointRetryAuth", params: { status: 403 } };
  const { title } = presentApiError(400, { uiMessage });
  assert.equal(title, "原地址无法获取模型列表，补全 /v1 后鉴权失败（HTTP 403），请检查 API Key 和访问权限。");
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
    ["modelEndpointRetryNotFound", /original URL.*\/v1.*not found.*404/i, { status: 404 }],
    ["modelEndpointRetryMethodNotAllowed", /original URL.*\/v1.*does not support listing models.*405/i, { status: 405 }],
    ["modelEndpointRetryHttpTimeout", /original URL.*\/v1.*timed out.*408/i, { status: 408 }],
    ["modelEndpointRetryRateLimited", /original URL.*Too many requests.*\/v1.*429/i, { status: 429 }],
    ["modelEndpointRetryServiceError", /original URL.*\/v1.*500/i, { status: 500 }],
    ["modelEndpointRetryInvalidJson", /original URL.*\/v1.*valid JSON/i, undefined],
    ["modelEndpointRetryRequestTimeout", /original URL.*\/v1.*timed out/i, undefined],
    ["modelEndpointRetryNetwork", /original URL.*Could not connect to \/v1/i, undefined],
    ["modelEndpointRetryEmptyList", /original URL.*\/v1.*empty/i, undefined],
    ["modelEndpointRetryFailed", /original URL.*\/v1.*failed/i, undefined],
  ]) {
    const uiMessage = { key: "serviceErrors:" + name, ...(params ? { params } : {}) };
    const title = presentApiError(400, { uiMessage }).title;
    assert.match(title, expected, name);
    assert.doesNotMatch(title, /[\u4e00-\u9fff]/, name);
  }
});

test("provider address: requiresApiKeyForBaseUrlChange protects keyed providers without blocking keyless ones", async t => {
  const { presentApiError } = await import("../src/i18n/index.ts");
  t.after(() => setLocale("zh-CN"));

  assert.equal(presentation.sameProviderBaseUrl("https://api.example.com/v1", "HTTPS://API.EXAMPLE.COM/v1/"), true);
  assert.equal(presentation.sameProviderBaseUrl("https://api.example.com/v1", "https://api.example.com/v1?"), false);
  assert.equal(presentation.sameProviderBaseUrl("https://api.example.com/v1", "https://api.example.com/v1#"), false);
  assert.equal(presentation.sameProviderBaseUrl("https://api.example.com/v1", "https://attacker@api.example.com/v1"), false);

  assert.equal(presentation.requiresApiKeyForBaseUrlChange({
    hasApiKey: true,
    isConfigured: true,
    requiresApiKey: true,
    currentBaseURL: "https://old.example.com/v1",
    draftBaseURL: "https://new.example.com/v1",
    draftKey: "",
  }), true);
  assert.equal(presentation.requiresApiKeyForBaseUrlChange({
    hasApiKey: true,
    isConfigured: true,
    requiresApiKey: true,
    currentBaseURL: "https://old.example.com/v1",
    draftBaseURL: "HTTPS://OLD.EXAMPLE.COM:443/v1/",
    draftKey: "",
  }), false);
  assert.equal(presentation.requiresApiKeyForBaseUrlChange({
    hasApiKey: true,
    isConfigured: true,
    requiresApiKey: true,
    currentBaseURL: "https://old.example.com/v1",
    draftBaseURL: "https://new.example.com/v1",
    draftKey: "new-key",
  }), false);
  assert.equal(presentation.requiresApiKeyForBaseUrlChange({
    hasApiKey: false,
    isConfigured: true,
    requiresApiKey: false,
    currentBaseURL: "http://127.0.0.1:11434/v1",
    draftBaseURL: "http://127.0.0.1:11435/v1",
    draftKey: "",
  }), false);
  assert.equal(presentation.requiresApiKeyForBaseUrlChange({
    hasApiKey: true,
    isConfigured: true,
    requiresApiKey: false,
    currentBaseURL: "https://custom-old.example.com/v1",
    draftBaseURL: "https://custom-new.example.com/v1",
    draftKey: "",
  }), true);

  // Custom providers mirror currentBaseURL as defaultBaseURL; a blank draft collapses to
  // "unchanged" for the key guard and must be blocked by the dedicated URL required check.
  assert.equal(presentation.requiresApiKeyForBaseUrlChange({
    hasApiKey: true,
    isConfigured: true,
    requiresApiKey: false,
    currentBaseURL: "https://custom-old.example.com/v1",
    defaultBaseURL: "https://custom-old.example.com/v1",
    draftBaseURL: "",
    draftKey: "",
  }), false);
  assert.equal(presentation.isMissingCustomProviderBaseUrl({
    isCustom: true,
    draftBaseURL: "",
  }), true);
  assert.equal(presentation.isMissingCustomProviderBaseUrl({
    isCustom: true,
    draftBaseURL: "   ",
  }), true);
  assert.equal(presentation.isMissingCustomProviderBaseUrl({
    isCustom: true,
    draftBaseURL: "https://custom.example.com/v1",
  }), false);
  assert.equal(presentation.isMissingCustomProviderBaseUrl({
    isCustom: false,
    draftBaseURL: "",
  }), false);

  await setLocale("zh-CN");
  assert.match(
    presentApiError(400, { uiMessage: { key: "settingsPages:modelManagement.baseUrlChangeRequiresKey" } }).title,
    /必须重新输入 API Key/,
  );
  assert.match(
    presentApiError(400, { uiMessage: { key: "settingsPages:modelManagement.apiUrlRequired" } }).title,
    /请先填写自定义厂商的 API URL/,
  );
  await setLocale("en");
  assert.match(
    presentApiError(400, { uiMessage: { key: "settingsPages:modelManagement.baseUrlChangeRequiresKey" } }).title,
    /Re-enter the API key/i,
  );
  assert.match(
    presentApiError(400, { uiMessage: { key: "settingsPages:modelManagement.apiUrlRequired" } }).title,
    /Enter the custom provider/i,
  );
});
