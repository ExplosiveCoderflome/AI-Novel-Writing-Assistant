import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_LLM_LIVE_CACHE_POLICY,
  clearAllLlmLiveCaches,
  llmLiveCacheKey,
  loadLlmLiveCache,
  sanitizeSessionForCache,
  saveLlmLiveCache,
  selectRecentLlmLiveSessions,
} from "./llmLiveCache.ts";
import { setDemoVisitorNamespace } from "../demoSession.ts";

test("同一任务 ID 的访客缓存按体验空间隔离，普通模式保留原键", () => {
  setDemoVisitorNamespace("visitor-a");
  const a = llmLiveCacheKey("same-task");
  setDemoVisitorNamespace("visitor-b");
  assert.notEqual(llmLiveCacheKey("same-task"), a);
  setDemoVisitorNamespace("");
  assert.equal(llmLiveCacheKey("same-task"), "llm-live:same-task");
});

test("AI 实况本地缓存按作用域隔离并只保留最近 30 次调用", () => {
  const sessions = Array.from({ length: 32 }, (_, index) => ({
    context: { interactionId: `session-${index}` },
    phase: "completed",
    updatedAt: new Date(index * 1_000).toISOString(),
  }));

  assert.equal(llmLiveCacheKey(null), "llm-live:global");
  assert.equal(llmLiveCacheKey(" task-1 "), "llm-live:task-1");
  assert.deepEqual(
    selectRecentLlmLiveSessions(sessions).map((session) => session.context.interactionId),
    sessions.slice(2).map((session) => session.context.interactionId),
  );
});

test("不支持 IndexedDB 的客户端会跳过缓存而不影响实况", async () => {
  assert.deepEqual(await loadLlmLiveCache("llm-live:test"), []);
});

test('old snapshots keep legacy absence and new cache fields survive storage selection',()=>{const usage={promptTokens:1000,completionTokens:100,totalTokens:1100};const old={context:{interactionId:'old'},phase:'completed',updatedAt:new Date().toISOString(),tokenUsage:usage};const fresh={...old,context:{interactionId:'new'},tokenUsage:{...usage,inputCache:{cacheHitTokens:800,cacheMissTokens:200,cacheWriteTokens:null,cacheUsageStatus:'reported'}}};const [a,b]=selectRecentLlmLiveSessions([old,fresh]);assert.equal(a.tokenUsage.inputCache,undefined);assert.equal(b.tokenUsage.inputCache.cacheHitTokens,800)});

test("#628: sanitizeSessionForCache caps promptText, reasoning tail, and attempts while keeping true totalReasoningChars", () => {
  const session = {
    context: {
      interactionId: "s-trunc",
      label: "test",
      mode: "structured",
      promptText: "HEAD-" + "x".repeat(100),
    },
    seq: 1,
    phase: "completed",
    phaseMessage: "done",
    preview: "ok",
    totalChars: 2,
    reasoning: "0123456789abcdefghij",
    totalReasoningChars: 999,
    attempts: [
      { invocationId: "a1", attemptIndex: 1, kind: "main", status: "failed", startedAt: "2026-01-01T00:00:00Z" },
      { invocationId: "a2", attemptIndex: 2, kind: "retry", status: "failed", startedAt: "2026-01-01T00:00:01Z" },
      { invocationId: "a3", attemptIndex: 3, kind: "fallback", status: "completed", startedAt: "2026-01-01T00:00:02Z" },
    ],
    startedAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:03Z",
  };
  const sanitized = sanitizeSessionForCache(session, {
    ...DEFAULT_LLM_LIVE_CACHE_POLICY,
    maxPromptChars: 12,
    maxReasoningChars: 8,
    maxAttempts: 2,
  });
  assert.equal(sanitized.context.promptText.length, 12);
  assert.equal(sanitized.context.promptTextTruncated, true);
  assert.equal(sanitized.context.promptTextTotalChars, 105);
  assert.equal(sanitized.reasoning, "cdefghij");
  assert.equal(sanitized.reasoningTruncated, true);
  assert.equal(sanitized.totalReasoningChars, 999);
  assert.deepEqual(sanitized.attempts.map((a) => a.invocationId), ["a2", "a3"]);
  assert.equal(sanitized.attemptsTruncated, true);
});

test("#628: memory-only policy skips IndexedDB read/write without errors", async () => {
  const memoryOnly = { ...DEFAULT_LLM_LIVE_CACHE_POLICY, enabled: false };
  await saveLlmLiveCache("llm-live:mem-only", [], memoryOnly);
  assert.deepEqual(await loadLlmLiveCache("llm-live:mem-only", memoryOnly), []);
});

test("#628: clearAllLlmLiveCaches removes all task-scoped live keys in current namespace only", async () => {
  const deleted = [];
  const storeKeys = [
    "llm-live:global",
    "llm-live:task-1",
    "llm-live:task-2",
    "demo:visitor-a:llm-live:global",
    "demo:visitor-a:llm-live:task-9",
    "chat-store:main",
    "novel-draft:123",
  ];
  const ops = {
    listKeys: async () => storeKeys,
    deleteKeys: async (targetKeys) => { deleted.push(...targetKeys); },
  };

  setDemoVisitorNamespace("");
  const removedDefault = await clearAllLlmLiveCaches(ops);
  assert.equal(removedDefault, 3);
  assert.deepEqual(deleted, ["llm-live:global", "llm-live:task-1", "llm-live:task-2"]);

  deleted.length = 0;
  setDemoVisitorNamespace("visitor-a");
  const removedDemo = await clearAllLlmLiveCaches(ops);
  assert.equal(removedDemo, 2);
  assert.deepEqual(deleted, ["demo:visitor-a:llm-live:global", "demo:visitor-a:llm-live:task-9"]);
  setDemoVisitorNamespace("");
});
