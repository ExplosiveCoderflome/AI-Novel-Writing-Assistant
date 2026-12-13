import test from "node:test";
import assert from "node:assert/strict";
import { setDemoVisitorNamespace } from "../demoSession.ts";
import { activateHostedModel, authorizePendingCalls, clearModelProfile, DEMO_MODEL_PRESETS, defaultDemoModel,
  formatDemoTokenBudget, matchDemoModelPreset, normalizeDemoProfile, putModelProfile, readTabModel, resolveTabKey, restoreModelProfile,
  storeTabModel } from "./index.ts";
import { readModelFeedback, requiresModelCorrection } from "./index.ts";

const profile = { ...defaultDemoModel };
const model = { profile, apiKey: "fixture-tab-secret" };
const remote = { profile, profileVersion: "v1" };
const call = { id: "request-1", model: profile.model, baseURL: profile.baseURL, profileVersion: "v1" };
const signal = () => new AbortController().signal;
const json = (value, status = 200) => Response.json(value, { status });

test("改接口或改模型时必须主动填写适用的密钥", () => {
  assert.equal(resolveTabKey(profile, "", model), model.apiKey);
  assert.throws(() => resolveTabKey({ ...profile, baseURL: "https://alternate.example/v1" }, "", model));
  assert.throws(() => resolveTabKey({ ...profile, model: "another" }, "", model));
  assert.throws(() => resolveTabKey(profile, "", null));
  assert.equal(resolveTabKey(profile, "new-test-key", null), "new-test-key");
});

test("模型信息和密钥只使用当前访客的 sessionStorage，受限标签页可回退到内存", () => {
  const records = new Map();
  const storage = {
    getItem: key => records.get(key) ?? null,
    setItem: (key, value) => records.set(key, value),
    removeItem: key => records.delete(key),
  };
  function useVisitor(id) {
    delete globalThis.window;
    setDemoVisitorNamespace(id);
    globalThis.window = { sessionStorage: storage };
  }
  try {
    useVisitor("visitor-a");
    storeTabModel("visitor-a", model);
    assert.deepEqual(readTabModel("visitor-a"), model);
    assert.deepEqual([...records.keys()], ["demo:visitor-a:browser-model:v1"]);
    useVisitor("visitor-b");
    assert.equal(readTabModel("visitor-b"), null);
    assert.throws(() => readTabModel("visitor-a"));
    globalThis.window.sessionStorage = null;
    storeTabModel("visitor-b", model);
    assert.deepEqual(readTabModel("visitor-b"), model);
    storeTabModel("visitor-b", null);
    assert.equal(readTabModel("visitor-b"), null);
    useVisitor("visitor-a");
    storeTabModel("visitor-a", null);
    assert.equal(records.size, 0);
  } finally {
    delete globalThis.window;
    setDemoVisitorNamespace("");
  }
});

test("重新进入时仅使用相同配置，网关重启后重新登记公开信息", async t => {
  setDemoVisitorNamespace("v");
  const requests = [];
  t.mock.method(globalThis, "fetch", async (path, options) => {
    requests.push({ path, options });
    return json(options.method === "GET" ? { configured: false } : { configured: true, ...remote });
  });
  const result = await restoreModelProfile("v", model, signal());
  assert.deepEqual(result.remote, remote);
  assert.equal(result.ready, true);
  assert.deepEqual(requests.map(entry => entry.options.method), ["GET", "PUT"]);
  assert.deepEqual(JSON.parse(requests[1].options.body), profile);
  await putModelProfile("v", { ...profile, apiKey: model.apiKey }, signal());
  assert.equal(JSON.stringify(requests).includes(model.apiKey), false);
  assert.equal(requests.every(({ path, options }) => path === "/api/demo/model" && options.redirect === "error"), true);
});

test("缺少标签页密钥或另一标签更新了配置时只能手动设置", async t => {
  setDemoVisitorNamespace("v");
  const calls = t.mock.method(globalThis, "fetch", async () => json({ configured: true,
    profile: { ...profile, baseURL: "https://api.openai.com/v1" }, profileVersion: "v2" }));
  assert.equal((await restoreModelProfile("v", null, signal())).ready, false);
  const mismatch = await restoreModelProfile("v", model, signal());
  assert.equal(mismatch.ready, false);
  assert.match(mismatch.message, /重新|核对/);
  assert.equal(calls.mock.calls.every(entry => entry.arguments[1].method === "GET"), true);
});

test("只在匹配的一次请求上交付密钥，重复或过期的请求安全结束", async t => {
  setDemoVisitorNamespace("v");
  const requests = [];
  t.mock.method(globalThis, "fetch", async (path, options) => {
    requests.push({ path, options });
    if (options.method === "GET") return json({ configured: true, requests: [call, call] });
    return json({}, 404);
  });
  assert.equal(await authorizePendingCalls("v", model, remote, signal()), "ok");
  assert.deepEqual(requests.map(value => value.path), ["/api/demo/model/requests", "/api/demo/model/requests/request-1/authorize"]);
  assert.equal(requests[0].options.body, undefined);
  assert.deepEqual(JSON.parse(requests[1].options.body), { apiKey: model.apiKey });
  assert.equal(requests[1].options.mode, "same-origin");
  assert.equal(requests[1].options.redirect, "error");
});

test("批次中任一请求的地址、模型、配置版本或请求标识不匹配时整批不发送密钥", async t => {
  setDemoVisitorNamespace("v");
  let mismatch;
  const fetch = t.mock.method(globalThis, "fetch", async () => json({ requests: [call, { ...call, ...mismatch }] }));
  for (mismatch of [{ baseURL: "https://elsewhere.example" }, { model: "other-model" }, { profileVersion: "v2" }, { id: "../other" }]) {
    assert.equal(await authorizePendingCalls("v", model, remote, signal()), "changed");
  }
  assert.equal(fetch.mock.calls.length, 4);
  assert.equal(fetch.mock.calls.every(entry => entry.arguments[1].body === undefined), true);
});

test("等待授权期间若访客切换或页面中止，旧密钥不会发送", async t => {
  const controller = new AbortController();
  let change = () => setDemoVisitorNamespace("new-visitor");
  const fetch = t.mock.method(globalThis, "fetch", async () => { change(); return json({ requests: [call] }); });
  setDemoVisitorNamespace("old-visitor");
  await assert.rejects(authorizePendingCalls("old-visitor", model, remote, signal()));
  setDemoVisitorNamespace("old-visitor");
  change = () => controller.abort();
  await assert.rejects(authorizePendingCalls("old-visitor", model, remote, controller.signal));
  assert.equal(fetch.mock.calls.every(entry => entry.arguments[1].body === undefined), true);
});

test("空轮询在网关重启后返回缺配置状态，同名模型更换版本也会停止授权", async t => {
  setDemoVisitorNamespace("v");
  const responses = [
    { configured: false, requests: [] },
    { configured: true, requests: [], profileVersion: "other-version" },
  ];
  const fetch = t.mock.method(globalThis, "fetch", async () => json(responses.shift()));
  assert.equal(await authorizePendingCalls("v", model, remote, signal()), "missing");
  assert.equal(await authorizePendingCalls("v", model, remote, signal()), "changed");
  assert.equal(fetch.mock.calls.every(entry => entry.arguments[1].body === undefined), true);
});

test("忙碌和失效响应不显示原始上游错误，删除配置无须上传密钥", async t => {
  setDemoVisitorNamespace("v");
  const calls = t.mock.method(globalThis, "fetch", async (_path, options) => options.method === "DELETE"
    ? json({ configured: false }) : json({ error: model.apiKey }, 409));
  await assert.rejects(putModelProfile("v", profile, signal()), error => error.status === 409 && !error.message.includes(model.apiKey));
  await clearModelProfile("v", signal());
  assert.equal(calls.mock.calls[1].arguments[1].body, undefined);
  assert.throws(() => normalizeDemoProfile({ ...profile, baseURL: "https://host.example/v1?key=secret" }), /HTTPS/);
});

test("回访缺少标签页密钥只读取公开配置，不补传或重新登记密钥", async t => {
  setDemoVisitorNamespace("v");
  const fetch = t.mock.method(globalThis, "fetch", async () => json({ configured: false }));
  assert.deepEqual(await restoreModelProfile("v", null, signal()), { ready: false, remote: null, message: "" });
  assert.equal(fetch.mock.calls.length, 1);
  assert.equal(fetch.mock.calls[0].arguments[1].method, "GET");
  assert.equal(fetch.mock.calls[0].arguments[1].body, undefined);
});

test("密钥或模型被拒绝后停止授权，不向等待中的重试请求再次发送旧密钥", async t => {
  setDemoVisitorNamespace("v");
  const at = Date.now();
  const feedback = { profileVersion: "v1", lastSuccessAt: null,
    lastFailure: { code: "DEMO_UPSTREAM_AUTH", message: model.apiKey, at } };
  const fetch = t.mock.method(globalThis, "fetch", async () => json({ configured: true,
    profileVersion: "v1", feedback, requests: [call] }));
  let observed;
  assert.equal(await authorizePendingCalls("v", model, remote, signal(), value => { observed = value; }), "rejected");
  assert.equal(observed.lastFailure.code, "DEMO_UPSTREAM_AUTH");
  assert.equal(JSON.stringify(observed).includes(model.apiKey), false);
  assert.equal(requiresModelCorrection(observed), true);
  assert.equal(fetch.mock.calls.length, 1);
  assert.equal(fetch.mock.calls[0].arguments[1].body, undefined);
});

test("连接结果只采用匹配版本的已知类型，忽略服务器附加消息和秘密字段", () => {
  const feedback = { profileVersion: "v1", lastSuccessAt: 123,
    apiKey: model.apiKey, lastFailure: { code: "DEMO_UPSTREAM_REQUEST", message: model.apiKey, at: 124 } };
  assert.equal(readModelFeedback(feedback, "v2"), null);
  const parsed = readModelFeedback(feedback, "v1");
  assert.equal(parsed.lastSuccessAt, 123);
  assert.equal(requiresModelCorrection(parsed), true);
  assert.equal(JSON.stringify(parsed).includes(model.apiKey), false);
  assert.equal(readModelFeedback({ ...feedback, lastFailure: { code: "__proto__", at: 1 } }, "v1").lastFailure, null);
});

test("包含 ModelScope 预设且内置体验模式无需标签页密钥即可就绪", async t => {
  assert.equal(matchDemoModelPreset("https://api-inference.modelscope.cn/v1"), "modelscope");
  assert.ok(DEMO_MODEL_PRESETS.some(preset => preset.id === "modelscope"));
  setDemoVisitorNamespace("v");
  const hostedSummary = {
    configured: true,
    enabled: true,
    available: true,
    providerLabel: "ModelScope",
    model: "Qwen/Qwen2.5-72B-Instruct",
    contextWindow: 128000,
    maxOutputTokens: null,
    turnstileRequired: false,
    turnstileSiteKey: null,
    dailyResetAt: "2026-12-12T16:00:00.000Z",
    visitorUsedRequests: 1,
    visitorDailyRequests: 25,
    visitorRemainingRequests: 24,
    visitorUsedTokens: 1000,
    visitorDailyTokens: 120000,
    visitorRemainingTokens: 119000,
    exhaustedReason: null,
  };
  const hostedProfile = {
    baseURL: "https://api-inference.modelscope.cn/v1",
    model: "Qwen/Qwen2.5-72B-Instruct",
    contextWindow: 128000,
  };
  const calls = [];
  t.mock.method(globalThis, "fetch", async (path, options) => {
    calls.push({ path, options });
    return json({
      configured: true,
      mode: "hosted",
      profile: hostedProfile,
      profileVersion: "hv1",
      hosted: hostedSummary,
    });
  });

  const restored = await restoreModelProfile("v", null, signal());
  assert.equal(restored.ready, true);
  assert.equal(restored.remote.mode, "hosted");
  assert.equal(restored.hosted.visitorRemainingRequests, 24);

  const activated = await activateHostedModel("v", "cf-token", signal());
  assert.equal(activated.remote.mode, "hosted");
  assert.equal(calls[1].path, "/api/demo/model/hosted");
  assert.deepEqual(JSON.parse(calls[1].options.body), { turnstileToken: "cf-token" });

  const exhausted = readModelFeedback({
    profileVersion: "hv1",
    lastSuccessAt: null,
    lastFailure: { code: "DEMO_HOSTED_QUOTA_EXHAUSTED", at: Date.now() },
  }, "hv1");
  assert.equal(requiresModelCorrection(exhausted), true);

  assert.equal(DEMO_MODEL_PRESETS.some((preset) => preset.id === "custom"), false);
  assert.throws(
    () => normalizeDemoProfile({ ...profile, baseURL: "https://unlisted-proxy.example.com/v1" }),
    /白名单/,
  );
  const blocked = readModelFeedback({
    profileVersion: "hv1",
    lastSuccessAt: null,
    lastFailure: { code: "DEMO_CONTENT_BLOCKED", at: Date.now() },
  }, "hv1");
  assert.equal(blocked?.lastFailure?.code, "DEMO_CONTENT_BLOCKED");
  assert.equal(requiresModelCorrection(blocked), false);

  assert.equal(formatDemoTokenBudget(300000, "zh-CN"), "30 万");
  assert.equal(formatDemoTokenBudget(299600, "zh-CN"), "29.9 万");
  assert.equal(formatDemoTokenBudget(185000, "zh-CN"), "18.5 万");
  assert.equal(formatDemoTokenBudget(7400, "zh-CN"), "7,400");
  assert.equal(formatDemoTokenBudget(300000, "en"), "300k");
  assert.equal(formatDemoTokenBudget(299600, "en"), "299.6k");
  assert.equal(formatDemoTokenBudget(7400, "en"), "7.4k");

  const tokenExhausted = readModelFeedback({
    profileVersion: "hv1",
    lastSuccessAt: null,
    lastFailure: { code: "DEMO_HOSTED_TOKEN_QUOTA_EXHAUSTED", at: Date.now() },
  }, "hv1");
  assert.equal(tokenExhausted?.lastFailure?.code, "DEMO_HOSTED_TOKEN_QUOTA_EXHAUSTED");
  assert.equal(tokenExhausted?.lastFailure?.uiMessage?.key, "demo:hostedTokenQuotaExhausted");
  assert.equal(requiresModelCorrection(tokenExhausted), true);
});
