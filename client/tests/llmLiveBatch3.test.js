import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isTerminalLlmLivePhase, updateLlmLiveSession } from "../src/lib/llmLive/sessionState.ts";

test("#627/#628/#629: sessionState handles truncation, target_bound, attempt_recorded, waiting_retry, and unknown future events safely", () => {
  const started = updateLlmLiveSession(undefined, {
    type: "session_started",
    seq: 1,
    at: "2026-12-26T00:00:00Z",
    context: { interactionId: "s1", label: "测试", mode: "structured" },
  });
  assert.ok(started);

  const bound = updateLlmLiveSession(started, {
    type: "target_bound",
    seq: 2,
    at: "2026-12-26T00:00:01Z",
    interactionId: "s1",
    provider: "openai",
    model: "gpt-test",
    reasoningEnabled: true,
    promptText: "0123456789",
    promptTextTruncated: true,
    promptTextTotalChars: 500,
  });
  assert.equal(bound.context.provider, "openai");
  assert.equal(bound.context.model, "gpt-test");
  assert.equal(bound.context.promptTextTruncated, true);
  assert.equal(bound.context.promptTextTotalChars, 500);

  const r1 = updateLlmLiveSession(bound, {
    type: "reasoning_delta",
    seq: 3,
    at: "2026-12-26T00:00:02Z",
    interactionId: "s1",
    content: "abcdefghij1234567890",
    totalReasoningChars: 20,
  }, { maxReasoningChars: 10 });
  assert.equal(r1.reasoning, "1234567890");
  assert.equal(r1.reasoningTruncated, true);
  assert.equal(r1.totalReasoningChars, 20);

  const waiting = updateLlmLiveSession(r1, {
    type: "phase_changed",
    seq: 4,
    at: "2026-12-26T00:00:03Z",
    interactionId: "s1",
    phase: "waiting_retry",
    message: "等待重试",
  });
  assert.equal(waiting.phase, "waiting_retry");
  assert.equal(waiting.completedAt, null);
  assert.equal(isTerminalLlmLivePhase("waiting_retry"), false);

  const withAttempt = updateLlmLiveSession(waiting, {
    type: "attempt_recorded",
    seq: 5,
    at: "2026-12-26T00:00:04Z",
    interactionId: "s1",
    attempt: {
      invocationId: "inv-1",
      attemptIndex: 1,
      kind: "retry",
      provider: "openai",
      model: "gpt-test",
      status: "completed",
      startedAt: "2026-12-26T00:00:04Z",
      tokenUsage: { promptTokens: 20, completionTokens: 10, reasoningTokens: null, totalTokens: 30 },
    },
    totalAttempts: 1,
  });
  assert.equal(withAttempt.attempts.length, 1);
  assert.equal(withAttempt.attempts[0].kind, "retry");

  // Unknown future event type must NOT mark the session failed
  const unchanged = updateLlmLiveSession(withAttempt, {
    type: "future_unknown_event",
    seq: 6,
    at: "2026-12-26T00:00:05Z",
    interactionId: "s1",
  });
  assert.equal(unchanged, withAttempt);
  assert.equal(unchanged.phase, "waiting_retry");
});

test("#627/#628/#629: LiveExecutionDialog renders waiting_retry, attempts[], truncation notices, and legacy degradation in zh-CN & en", async () => {
  const { JSDOM } = createRequire(new URL("../../site/package.json", import.meta.url))("jsdom");
  const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost/", pretendToBeVisual: true });
  const rootPath = fileURLToPath(new URL("../", import.meta.url));
  const output = path.join(rootPath, "tests", `.live-batch3-${process.pid}-${Date.now()}.mjs`);
  const restore = [];
  let mounted;
  try {
    for (const [name, value] of Object.entries({
      window: dom.window,
      document: dom.window.document,
      navigator: dom.window.navigator,
      Event: dom.window.Event,
      MouseEvent: dom.window.MouseEvent,
      KeyboardEvent: dom.window.KeyboardEvent,
      CustomEvent: dom.window.CustomEvent,
      NodeFilter: dom.window.NodeFilter,
      getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
      IS_REACT_ACT_ENVIRONMENT: true,
    })) {
      const original = Object.getOwnPropertyDescriptor(globalThis, name);
      restore.push(() => original ? Object.defineProperty(globalThis, name, original) : delete globalThis[name]);
      Object.defineProperty(globalThis, name, { configurable: true, value });
    }
    const { build } = createRequire(import.meta.resolve("vite"))("esbuild");
    await build({
      stdin: {
        resolveDir: rootPath,
        loader: "tsx",
        contents: `
import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import LiveExecutionDialog from './src/components/liveExecution/LiveExecutionDialog';
import {setLocale} from './src/i18n';
export async function mount(sessions){
  await setLocale('zh-CN');
  globalThis.__liveDisplayFeed={clearSessions:()=>{},connected:true,connectionState:'connected',sessions,cacheEnabled:true,setCacheEnabled:()=>{}};
  const root=createRoot(document.getElementById('root'));
  const flush=fn=>act(async()=>{fn?.();await new Promise(resolve=>setTimeout(resolve,0));});
  await flush(()=>root.render(<LiveExecutionDialog/>));
  return {flush,english:()=>act(async()=>{await setLocale('en')}),cleanup:async()=>{await flush(()=>root.unmount());delete globalThis.__liveDisplayFeed;await setLocale('zh-CN')}};
}
`,
      },
      bundle: true,
      platform: "node",
      format: "esm",
      packages: "external",
      jsx: "automatic",
      alias: { "@": path.join(rootPath, "src") },
      define: { "import.meta.env": "{}" },
      outfile: output,
      logLevel: "silent",
      plugins: [{
        name: "stub-live-feed",
        setup(builder) {
          builder.onLoad({ filter: /hooks[\\/]useLlmLiveFeed\.ts$/ }, () => ({
            contents: "export function useLlmLiveFeed(){return globalThis.__liveDisplayFeed}",
            loader: "ts",
          }));
        },
      }],
    });
    const mod = await import(pathToFileURL(output).href);
    const sessions = [
      {
        context: {
          interactionId: "s-new",
          label: "章节规划",
          mode: "structured",
          provider: "openai",
          model: "gpt-backup",
          promptText: "partial prompt",
          promptTextTruncated: true,
        },
        seq: 1,
        phase: "waiting_retry",
        phaseMessage: "等待自动重试",
        preview: "",
        totalChars: 0,
        reasoning: "tail reasoning",
        totalReasoningChars: 99999,
        reasoningTruncated: true,
        attempts: [
          { invocationId: "a1", attemptIndex: 1, kind: "main", provider: "deepseek", model: "deepseek-chat", status: "failed", durationMs: 1200, startedAt: "2026-12-26T00:00:00Z", tokenUsage: null },
          { invocationId: "a2", attemptIndex: 2, kind: "fallback", provider: "openai", model: "gpt-backup", status: "completed", durationMs: 2500, startedAt: "2026-12-26T00:00:02Z", routeDegraded: true, tokenUsage: { promptTokens: 100, completionTokens: 40, reasoningTokens: null, totalTokens: 140 } },
        ],
        totalAttempts: 2,
        startedAt: "2026-12-26T00:00:00Z",
        updatedAt: "2026-12-26T00:00:05Z",
      },
      {
        context: { interactionId: "s-legacy", label: "旧会话", mode: "text", provider: "deepseek", model: "deepseek-chat" },
        seq: 1,
        phase: "completed",
        phaseMessage: "完成",
        preview: "legacy text",
        totalChars: 11,
        reasoning: "",
        totalReasoningChars: 0,
        startedAt: "2026-12-26T00:00:00Z",
        updatedAt: "2026-12-26T00:00:01Z",
        completedAt: "2026-12-26T00:00:01Z",
      },
    ];
    mounted = await mod.mount(sessions);
    const document = dom.window.document;
    await mounted.flush(() => document.querySelector("button[title='查看 AI 创作实况']").click());
    assert.match(document.body.textContent, /等待重试/);
    assert.match(document.body.textContent, /尝试明细（2 次）/);
    assert.match(document.body.textContent, /已截断，仅展示部分内容/);
    assert.match(document.body.textContent, /思考内容已截断/);
    assert.match(document.body.textContent, /已降级/);
    assert.match(document.body.textContent, /本地缓存：开/);
    assert.match(document.body.textContent, /legacy text/);

    await mounted.english();
    assert.match(document.body.textContent, /Waiting to retry/);
    assert.match(document.body.textContent, /Attempts \(2\)/);
    assert.match(document.body.textContent, /Truncated; showing partial content only/);
    assert.match(document.body.textContent, /Local cache: On/);
  } finally {
    await mounted?.cleanup();
    if (fs.existsSync(output)) fs.unlinkSync(output);
    dom.window.close();
    restore.reverse().forEach((restoreGlobal) => restoreGlobal());
  }
});
