const test = require("node:test");
const assert = require("node:assert/strict");

const { LlmLiveBroker } = require("../dist/platform/llm/live/LlmLiveBroker.js");

test("LLM 实况会话按任务发布片段并保留最新快照", () => {
  const broker = new LlmLiveBroker();
  const taskOneEvents = [];
  const taskTwoEvents = [];
  const stopOne = broker.subscribe({ taskId: "task-1" }, (event) => taskOneEvents.push(event));
  const stopTwo = broker.subscribe({ taskId: "task-2" }, (event) => taskTwoEvents.push(event));

  const session = broker.begin({
    label: "章节正文",
    mode: "text",
    taskId: "task-1",
  });
  session.phase("streaming", "模型正在返回内容");
  session.reasoning("先检查任务");
  session.delta("第一段");
  session.delta("第二段");
  session.usage({ promptTokens: 12, completionTokens: 8, reasoningTokens: 3, totalTokens: 20 });
  session.complete();

  stopOne();
  stopTwo();

  assert.equal(taskTwoEvents.length, 0);
  assert.deepEqual(
    taskOneEvents.map((event) => event.type),
    ["session_started", "phase_changed", "reasoning_delta", "output_delta", "output_delta", "usage_updated", "phase_changed", "session_completed"],
  );
  assert.deepEqual(
    taskOneEvents.map((event) => event.seq),
    [1, 2, 3, 4, 5, 6, 7, 8],
  );
  const [snapshot] = broker.getSnapshots({ taskId: "task-1" });
  assert.equal(snapshot.preview, "第一段第二段");
  assert.equal(snapshot.totalChars, 6);
  assert.equal(snapshot.reasoning, "先检查任务");
  assert.equal(snapshot.totalReasoningChars, 5);
  assert.ok(snapshot.firstResponseAt);
  assert.deepEqual(snapshot.tokenUsage, {
    promptTokens: 12,
    completionTokens: 8,
    reasoningTokens: 3,
    totalTokens: 20,
  });
  assert.equal(snapshot.phase, "completed");
});

test("live system descriptors accompany raw messages without changing creative deltas or phase order", () => {
  const broker = new LlmLiveBroker();
  const events = [];
  broker.subscribe({}, event => events.push(event));
  const session = broker.begin({label:"用户中文调用名",mode:"structured",promptText:"用户中文提示词"});
  assert.equal(broker.getSnapshots({})[0].phaseUiMessage?.key,"liveExecution:presentation.systemConnecting");
  assert.equal(events[0].uiMessage?.key,"liveExecution:presentation.systemConnecting");
  session.reasoning("模型原始中文推理");
  assert.equal(broker.getSnapshots({})[0].phaseUiMessage?.key,"liveExecution:presentation.systemThinking");
  session.delta("模型原始中文正文");
  const descriptor = Object.freeze({key:"liveExecution:presentation.systemChecking"});
  session.phase("validating","正在检查生成结果",descriptor);
  const checking = broker.getSnapshots({})[0];
  assert.equal(checking.phaseMessage,"正在检查生成结果");
  assert.deepEqual(checking.phaseUiMessage,descriptor);
  assert.deepEqual(events.at(-1).uiMessage,descriptor);
  session.phase("applying","项目自定义原始说明");
  assert.equal(broker.getSnapshots({})[0].phaseUiMessage,undefined);
  assert.equal(broker.getSnapshots({})[0].phaseMessage,"项目自定义原始说明");
  session.complete();
  const complete = broker.getSnapshots({})[0];
  assert.equal(complete.phaseUiMessage?.key,"liveExecution:presentation.systemReady");
  assert.equal(complete.preview,"模型原始中文正文");
  assert.equal(complete.reasoning,"模型原始中文推理");
  assert.equal(complete.context.promptText,"用户中文提示词");
  const delta = events.find(event=>event.type==="output_delta");
  assert.equal(delta.content,"模型原始中文正文");
  assert.deepEqual(Object.keys(delta).sort(),["type","seq","at","interactionId","content","totalChars"].sort());
  assert.equal(events.find(event=>event.type==="reasoning_delta").content,"模型原始中文推理");
});

test("live failures preserve original diagnostics and explicitly clear unrelated descriptors", () => {
  const broker = new LlmLiveBroker();
  const events = [];
  broker.subscribe({},event=>events.push(event));
  const session = broker.begin({label:"原始调用",mode:"text"});
  session.fail(new Error("上游原始中文诊断"));
  assert.equal(broker.getSnapshots({})[0].phaseMessage,"上游原始中文诊断");
  assert.equal(broker.getSnapshots({})[0].phaseUiMessage,undefined);
  const known = broker.begin({label:"另一调用",mode:"text"});
  const descriptor = {key:"liveExecution:presentation.systemFailed"};
  known.fail(new Error("保留兼容说明"),descriptor);
  assert.deepEqual(events.at(-1).uiMessage,descriptor);
  const fallback = broker.begin({label:"最后调用",mode:"text"});
  fallback.fail(null);
  assert.equal(events.at(-1).message,"模型调用失败");
  assert.equal(events.at(-1).uiMessage?.key,"liveExecution:presentation.systemFailed");
});
