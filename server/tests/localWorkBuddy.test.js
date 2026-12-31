const assert = require("node:assert/strict");
const test = require("node:test");
const transport = require("../dist/llm/localAgents/process.js");
const { discoverWorkBuddy, runWorkBuddy } = require("../dist/llm/localAgents/workbuddy.js");

const request = {
  provider: "local-workbuddy", model: "test-model", effort: "medium",
  signal: new AbortController().signal, system: "private system instructions", text: "a private draft",
};

function response(id, data) {
  return { type: "control_response", response: { subtype: "success", request_id: id, response: data } };
}
const signedIn = response("novel-init", { currentModelId: request.model, account: { nickname: "private-account" } });
const signedOut = response("novel-init", { account: null, models: [{ id: "advertised" }] });
const success = { type: "result", subtype: "success", is_error: false, result: "one two" };

function record(t, events) {
  const captured = { sent: [] };
  t.mock.method(transport, "cli", async function* (options) {
    captured.args = options.args;
    captured.init = JSON.parse(options.input);
    for (const event of events) {
      yield { line: JSON.stringify(event), send: packet => captured.sent.push(packet) };
    }
  });
  return captured;
}

async function generate() {
  const chunks = [];
  for await (const chunk of runWorkBuddy(request)) chunks.push(chunk);
  return chunks;
}

test("WorkBuddy ignores the built-in catalog while signed out and never submits a turn", async t => {
  const captured = record(t, [signedOut]);
  assert.deepEqual(await discoverWorkBuddy(request.signal), { provider: request.provider, state: "login", models: [] });
  await assert.rejects(generate(), { agentReason: "login" });
  assert.deepEqual(captured.sent, []);
});

test("WorkBuddy lists enabled models and only declared reasoning levels, without account data", async t => {
  const captured = record(t, [signedIn, response("novel-models", {
    availableModels: [{ modelId: "off" }, { modelId: request.model, name: "Test" }, { modelId: "auto" }],
    rawModels: [
      { id: "off", disabled: true },
      { id: request.model, reasoning: { supportedEfforts: ["medium", "unknown"], defaultEffort: "medium" },
        contextWindow: { defaultLength: 32000 } },
      { id: "auto", maxInputTokens: 9000 },
    ],
  })]);
  const result = await discoverWorkBuddy(request.signal);
  assert.equal(result.defaultModel, request.model);
  assert.deepEqual(result.models.map(m => m.id), [request.model, "auto"]);
  assert.deepEqual(result.models[0].efforts, ["medium"]);
  assert.equal(result.models[0].contextWindow, 32000);
  assert.equal(result.models[1].contextWindow, undefined);
  assert.doesNotMatch(JSON.stringify(result), /private-account/);
  assert.deepEqual(captured.sent.map(packet => packet.request.subtype), ["get_available_models"]);
});

test("WorkBuddy sends private text on stdin, streams text once and reports usage", async t => {
  const captured = record(t, [signedIn,
    { type: "stream_event", event: { type: "content_block_delta", delta: { type: "thinking_delta", thinking: "hidden" } } },
    { type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "one" } } },
    { type: "assistant", message: { content: [{ type: "text", text: "one two" }], stop_reason: "end_turn" } },
    { ...success, usage: { input_tokens: 5, cache_read_input_tokens: 3, output_tokens: 2 },
      modelUsage: { [request.model]: { contextWindow: 65536 } } },
  ]);
  const chunks = await generate();
  assert.deepEqual(chunks.map(chunk => chunk.text), ["one", " two"]);
  assert.equal(chunks.at(-1).usage.total_tokens, 10);
  assert.equal(chunks.at(-1).contextWindow, 65536);
  assert.doesNotMatch(captured.args.join(" "), /private/);
  assert.equal(captured.init.request.systemPrompt, request.system);
  assert.equal(captured.sent.length, 1);
  assert.equal(captured.sent[0].message.content[0].text, request.text);
  assert.equal(captured.args[captured.args.indexOf("--tools") + 1], "");
  assert.ok(captured.args.includes("--strict-mcp-config"));
  assert.ok(captured.args.includes("--no-session-persistence"));
});

for (const [label, events, reason] of [
  ["model changed", [response("novel-init", { account: { uid: 1 }, currentModelId: "other" })], "model"],
  ["unexpected tool", [signedIn, { type: "control_request" }], "tool"],
  ["interrupted success", [signedIn, { ...success, terminal_reason: "aborted_streaming" }], "incomplete"],
  ["missing terminal event", [signedIn], "incomplete"],
  ["credits", [signedIn, { ...success, is_error: true, errors_info: [{ code: 14018, status: 429 }] }], "workBuddyQuota"],
  ["rate limit", [signedIn, { ...success, is_error: true, errors_info: [{ code: 6002 }] }], "workBuddyRateLimit"],
]) {
  test("WorkBuddy rejects " + label, async t => {
    record(t, events);
    await assert.rejects(generate(), { agentReason: reason });
  });
}
