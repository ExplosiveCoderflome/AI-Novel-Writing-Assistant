import test from "node:test";
import assert from "node:assert/strict";

test("provider connection summary omits missing latency instead of showing 0 ms", async (t) => {
  const { setLocale } = await import("../src/i18n/index.ts");
  const { presentProviderTest } = await import("../src/pages/settings/models/providerPresentation.ts");
  t.after(() => setLocale("zh-CN"));

  const failedPlain = {
    response: {
      success: true,
      data: {
        success: true,
        model: "gemini-3.7-flash",
        latency: null,
        plain: {
          ok: false,
          latency: null,
          error: "模型连接已建立，但返回了空正文，无法确认渠道可用。请检查渠道协议、模型能力及思考设置。",
        },
        structured: {
          ok: true,
          latency: 188,
          error: null,
          strategy: "json_schema",
          reasoningForcedOff: false,
        },
      },
    },
  };

  await setLocale("zh-CN");
  const zh = presentProviderTest(failedPlain);
  assert.doesNotMatch(zh, /0\s*ms/);
  assert.match(zh, /普通连通失败/);
  assert.match(zh, /结构化正常/);

  await setLocale("en");
  const en = presentProviderTest(failedPlain);
  assert.doesNotMatch(en, /0\s*ms/);
  assert.match(en, /Chat connection failed/);
  assert.match(en, /Structured output passed/);
});

test("provider connection summary still shows measured latency", async (t) => {
  const { setLocale } = await import("../src/i18n/index.ts");
  const { presentProviderTest } = await import("../src/pages/settings/models/providerPresentation.ts");
  t.after(() => setLocale("zh-CN"));
  await setLocale("zh-CN");

  const text = presentProviderTest({
    response: {
      success: true,
      data: {
        success: true,
        model: "gemini-3.7-flash",
        latency: 42,
        plain: { ok: true, latency: 42, error: null },
        structured: { ok: true, latency: 80, error: null, strategy: "json_schema", reasoningForcedOff: false },
      },
    },
  });
  assert.match(text, /42/);
  assert.match(text, /普通连通正常/);
});
