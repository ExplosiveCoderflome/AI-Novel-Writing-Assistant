require("../scripts/testing/sqlite-preload.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const { HumanMessage } = require("@langchain/core/messages");
const { prisma } = require("../dist/db/prisma");
const factory = require("../dist/llm/factory.js");
const { saveUseProviderDefaultOutputLimit } = require("../dist/platform/llm/execution");

function buildJsonResponse(payload) {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function installMockFetch(t, responder) {
  const originalFetch = global.fetch;
  const captured = [];
  global.fetch = async (url, init = {}) => {
    const rawBody = typeof init.body === "string" ? init.body : "";
    const parsedBody = rawBody ? JSON.parse(rawBody) : null;
    captured.push({ url: String(url), method: init.method ?? "GET", body: parsedBody, headers: init.headers });
    return responder(String(url), parsedBody, init);
  };
  t.after(() => {
    global.fetch = originalFetch;
  });
  return captured;
}

test("Stage 0 baseline: OpenAI Chat, OpenAI Responses, Anthropic Messages, custom relay, and Ollama honor output limits and provider-default omission", async (t) => {
  await saveUseProviderDefaultOutputLimit(false);
  t.after(async () => {
    await saveUseProviderDefaultOutputLimit(false);
  });

  const captured = installMockFetch(t, (url) => {
    if (url.includes("/responses")) {
      return buildJsonResponse({
        id: "resp_stage0",
        object: "response",
        status: "completed",
        model: "gpt-5",
        output: [
          {
            id: "msg_1",
            type: "message",
            role: "assistant",
            status: "completed",
            content: [{ type: "output_text", text: "ok-responses", annotations: [] }],
          },
        ],
        usage: { input_tokens: 10, output_tokens: 4, total_tokens: 14 },
      });
    }
    if (url.includes("/messages")) {
      return buildJsonResponse({
        id: "msg_stage0",
        type: "message",
        role: "assistant",
        model: "claude-sonnet-4-5",
        content: [{ type: "text", text: "ok-anthropic" }],
        stop_reason: "end_turn",
        usage: { input_tokens: 10, output_tokens: 4 },
      });
    }
    return buildJsonResponse({
      id: "chatcmpl_stage0",
      object: "chat.completion",
      model: "fixture-model",
      choices: [
        {
          index: 0,
          message: { role: "assistant", content: "ok-chat" },
          finish_reason: "stop",
        },
      ],
      usage: { prompt_tokens: 10, completion_tokens: 4, total_tokens: 14 },
    });
  });

  // 1. OpenAI Chat (custom relay) with explicit maxTokens
  factory.setProviderSecretCache("custom_stage0_chat", {
    key: "sk-stage0",
    model: "relay-chat-model",
    baseURL: "https://relay-chat.invalid/v1",
    requestProtocol: "openai_compatible",
    authMode: "bearer",
  });
  t.after(() => factory.setProviderSecretCache("custom_stage0_chat", null));

  const chatResolved = await factory.resolveLLMClientOptions("custom_stage0_chat", { maxTokens: 4096 });
  assert.equal(chatResolved.requestProtocol, "openai_compatible");
  assert.equal(chatResolved.maxTokens, 4096);
  const chatLlm = factory.createLLMFromResolvedOptions(chatResolved);
  await chatLlm.invoke([new HumanMessage("ping")]);
  assert.equal(captured.at(-1).body.max_tokens ?? captured.at(-1).body.max_completion_tokens, 4096);

  // 2. OpenAI Responses (custom relay) with explicit maxTokens
  factory.setProviderSecretCache("custom_stage0_resp", {
    key: "sk-stage0",
    model: "gpt-5",
    baseURL: "https://relay-resp.invalid/v1",
    requestProtocol: "openai_responses",
    authMode: "bearer",
  });
  t.after(() => factory.setProviderSecretCache("custom_stage0_resp", null));

  const respResolved = await factory.resolveLLMClientOptions("custom_stage0_resp", { maxTokens: 6144 });
  assert.equal(respResolved.requestProtocol, "openai_responses");
  assert.equal(respResolved.maxTokens, 6144);
  const respLlm = factory.createLLMFromResolvedOptions(respResolved);
  await respLlm.invoke([new HumanMessage("ping")]);
  assert.equal(captured.at(-1).body.max_output_tokens, 6144);

  // 3. Anthropic Messages with explicit maxTokens
  factory.setProviderSecretCache("anthropic", {
    key: "sk-ant-stage0",
    model: "claude-sonnet-4-5",
    baseURL: "https://anthropic.invalid",
    requestProtocol: "anthropic",
    authMode: "x-api-key",
  });
  t.after(() => factory.setProviderSecretCache("anthropic", null));

  const antResolved = await factory.resolveLLMClientOptions("anthropic", { maxTokens: 5120 });
  assert.equal(antResolved.requestProtocol, "anthropic");
  assert.equal(antResolved.maxTokens, 5120);
  const antLlm = factory.createLLMFromResolvedOptions(antResolved);
  await antLlm.invoke([new HumanMessage("ping")]);
  assert.equal(captured.at(-1).body.max_tokens, 5120);

  // 4. Local Ollama (openai_compatible, no API key)
  factory.setProviderSecretCache("ollama", {
    key: undefined,
    model: "qwen3:8b",
    baseURL: "http://127.0.0.1:11434/v1",
    requestProtocol: "openai_compatible",
    authMode: "none",
  });
  t.after(() => factory.setProviderSecretCache("ollama", null));

  const ollamaResolved = await factory.resolveLLMClientOptions("ollama", { maxTokens: 3072 });
  assert.equal(ollamaResolved.requestProtocol, "openai_compatible");
  assert.equal(ollamaResolved.maxTokens, 3072);
  const ollamaLlm = factory.createLLMFromResolvedOptions(ollamaResolved);
  await ollamaLlm.invoke([new HumanMessage("ping")]);
  assert.equal(captured.at(-1).body.max_tokens ?? captured.at(-1).body.max_completion_tokens, 3072);

  // 5. Provider default output limit enabled: OpenAI Chat & Responses omit limit; Anthropic still sends max_tokens
  await saveUseProviderDefaultOutputLimit(true);

  const chatDefaultResolved = await factory.resolveLLMClientOptions("custom_stage0_chat", { maxTokens: 4096 });
  assert.equal(chatDefaultResolved.maxTokens, undefined);
  assert.equal(chatDefaultResolved.budgetTrace.source, "provider");
  await factory.createLLMFromResolvedOptions(chatDefaultResolved).invoke([new HumanMessage("ping")]);
  assert.equal(captured.at(-1).body.max_tokens, undefined);
  assert.equal(captured.at(-1).body.max_completion_tokens, undefined);

  const respDefaultResolved = await factory.resolveLLMClientOptions("custom_stage0_resp", { maxTokens: 6144 });
  assert.equal(respDefaultResolved.maxTokens, undefined);
  assert.equal(respDefaultResolved.budgetTrace.source, "provider");
  await factory.createLLMFromResolvedOptions(respDefaultResolved).invoke([new HumanMessage("ping")]);
  assert.equal(captured.at(-1).body.max_output_tokens, undefined);

  const antDefaultResolved = await factory.resolveLLMClientOptions("anthropic", { maxTokens: 5120 });
  assert.equal(antDefaultResolved.maxTokens, 5120);
  assert.notEqual(antDefaultResolved.budgetTrace.source, "provider");
  await factory.createLLMFromResolvedOptions(antDefaultResolved).invoke([new HumanMessage("ping")]);
  assert.equal(captured.at(-1).body.max_tokens, 5120);

  // Ensure SQLite DB stayed isolated and clean
  const settingRow = await prisma.appSetting.findUnique({ where: { key: "llm.useProviderDefaultOutputLimit" } });
  assert.equal(settingRow?.value, "true");
});
