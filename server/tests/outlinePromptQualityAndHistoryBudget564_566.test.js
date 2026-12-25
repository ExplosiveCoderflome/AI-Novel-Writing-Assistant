const test = require("node:test");
const assert = require("node:assert/strict");
const { getRegisteredPromptAsset } = require("../dist/prompting/registry.js");
const {
  setPromptRunnerStructuredInvokerForTests,
} = require("../dist/prompting/core/promptRunner.js");
const {
  getPromptQualitySnapshot,
  resetPromptQualityTelemetryForTests,
} = require("../dist/prompting/core/promptQualityTelemetry.js");
const { AppError } = require("../dist/middleware/errorHandler.js");
const { OutlineProposalService } = require("../dist/modules/planning/outline/application/OutlineProposalService.js");
const {
  OUTLINE_HISTORY_MAX_CHARS,
  OUTLINE_HISTORY_MIN_CHARS,
  OUTLINE_LARGE_PROMPT_WARN_CHARS,
  OutlineWorkbenchConversation,
  computeOutlineHistoryBudget,
} = require("../dist/modules/planning/outline/conversation/OutlineWorkbenchConversation.js");
const { createEmptyOutlineDocument } = require("../dist/modules/planning/outline/domain/outlineDocument.js");
const { recentAgentDiscussion } = require("../dist/modules/agentConversation/discussionHistory.js");

function makeDocument(extraSummaryChars = 0) {
  const doc = createEmptyOutlineDocument("大纲测试");
  doc.volumes = [{
    nodeId: "vol-1",
    title: "第一卷",
    summary: extraSummaryChars > 0 ? "卷".repeat(extraSummaryChars) : "第一卷摘要",
    order: 0,
    planningDepth: "detailed",
    chapterNodeIds: [],
  }];
  doc.chapters = [];
  return doc;
}

function makeHistoryRows(count, requestChars = 500, replyChars = 1000) {
  return Array.from({ length: count }, (_, idx) => ({
    id: `turn-${idx + 1}`,
    status: "completed",
    requestText: `第${idx + 1}轮要求：` + "甲".repeat(requestChars),
    replyText: `第${idx + 1}轮回复：` + "乙".repeat(replyChars),
  }));
}

function withEnv(key, value, fn) {
  const prev = process.env[key];
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
  try {
    return fn();
  } finally {
    if (prev === undefined) delete process.env[key];
    else process.env[key] = prev;
  }
}

test("#566 outline.edit_proposal@v2 declares semanticRetryPolicy and postValidate, while workbench_dialogue stays untouched", () => {
  const editAsset = getRegisteredPromptAsset("outline.edit_proposal", "v2");
  assert.equal(editAsset.semanticRetryPolicy?.maxAttempts, 1);
  assert.equal(typeof editAsset.postValidate, "function");

  const dialogueAsset = getRegisteredPromptAsset("outline.workbench_dialogue", "v3");
  assert.equal(dialogueAsset.postValidate, undefined);
});

test("#566 OutlineProposalService.generate retries once when postValidate catches invalid volumeNodeId and recovers", async () => {
  resetPromptQualityTelemetryForTests();
  const doc = makeDocument();
  let createdProposal = null;
  const repository = {
    getCurrent: async () => ({ project: { currentVersion: 1 }, revision: { documentJson: JSON.stringify(doc) } }),
    createProposal: async (data) => { createdProposal = data; return data; },
  };
  const seenMessages = [];
  let calls = 0;

  setPromptRunnerStructuredInvokerForTests(async (input) => {
    calls += 1;
    seenMessages.push(input.messages);
    if (calls === 1) {
      return {
        data: {
          operations: [{
            operationId: "op-1",
            kind: "add_node",
            nodeType: "chapter",
            clientRef: "ch-1",
            fields: { title: "第一章", summary: "开局", volumeNodeId: "vol-nonexistent" },
            reason: "新增第一章",
            affectedNodeIds: [],
            dependsOn: [],
            risks: [],
          }],
        },
        repairUsed: false,
        repairAttempts: 0,
        tokenUsage: { promptTokens: 100, completionTokens: 60, totalTokens: 160 },
      };
    }
    return {
      data: {
        operations: [{
          operationId: "op-1",
          kind: "add_node",
          nodeType: "chapter",
          clientRef: "ch-1",
          fields: { title: "第一章", summary: "开局", volumeNodeId: "vol-1" },
          reason: "新增第一章",
          affectedNodeIds: [],
          dependsOn: [],
          risks: [],
        }],
      },
      repairUsed: false,
      repairAttempts: 0,
      tokenUsage: { promptTokens: 140, completionTokens: 60, totalTokens: 200 },
    };
  });

  try {
    const result = await new OutlineProposalService(repository).generate("proj-1", {
      kind: "edit",
      requestText: "补一章",
    });
    assert.equal(calls, 2);
    assert.ok(createdProposal);
    assert.equal(result.promptId, "outline.edit_proposal");
    const retryText = seenMessages[1].map((msg) => String(msg.content)).join("\n");
    assert.match(retryText, /vol-nonexistent/);
    assert.match(retryText, /不存在/);
    const snapshot = getPromptQualitySnapshot();
    const entry = snapshot.find((item) => item.promptId === "outline.edit_proposal");
    assert.ok(entry);
    assert.equal(entry.semanticRetryStartCount, 1);
    assert.equal(entry.semanticRetryDoneCount, 1);
    assert.equal(entry.semanticRetryRunCount, 1);
  } finally {
    setPromptRunnerStructuredInvokerForTests();
  }
});

test("#566 OutlineProposalService.generate stops after 1 semantic retry when both outputs are invalid", async () => {
  resetPromptQualityTelemetryForTests();
  const doc = makeDocument();
  let created = 0;
  const repository = {
    getCurrent: async () => ({ project: { currentVersion: 1 }, revision: { documentJson: JSON.stringify(doc) } }),
    createProposal: async () => { created += 1; return {}; },
  };
  let calls = 0;

  setPromptRunnerStructuredInvokerForTests(async () => {
    calls += 1;
    return {
      data: {
        operations: [{
          operationId: "op-1",
          kind: "remove_node",
          nodeId: "ghost-node",
          reason: "删掉不存在节点",
          affectedNodeIds: [],
          dependsOn: [],
          risks: [],
        }],
      },
      repairUsed: false,
      repairAttempts: 0,
      tokenUsage: { promptTokens: 100, completionTokens: 40, totalTokens: 140 },
    };
  });

  try {
    await assert.rejects(
      new OutlineProposalService(repository).generate("proj-1", { kind: "edit", requestText: "删节点" }),
      (error) => error instanceof AppError && error.statusCode === 400 && /不存在/.test(error.message),
    );
    assert.equal(calls, 2);
    assert.equal(created, 0);
  } finally {
    setPromptRunnerStructuredInvokerForTests();
  }
});

test("#566 OutlineProposalService.generate makes 1 call with zero semantic retries when output is valid", async () => {
  resetPromptQualityTelemetryForTests();
  const doc = makeDocument();
  const repository = {
    getCurrent: async () => ({ project: { currentVersion: 1 }, revision: { documentJson: JSON.stringify(doc) } }),
    createProposal: async (data) => data,
  };
  let calls = 0;

  setPromptRunnerStructuredInvokerForTests(async () => {
    calls += 1;
    return {
      data: {
        operations: [{
          operationId: "op-1",
          kind: "add_node",
          nodeType: "chapter",
          clientRef: "ch-1",
          fields: { title: "第一章", summary: "开局", volumeNodeId: "vol-1" },
          reason: "新增第一章",
          affectedNodeIds: [],
          dependsOn: [],
          risks: [],
        }],
      },
      repairUsed: false,
      repairAttempts: 0,
      tokenUsage: { promptTokens: 80, completionTokens: 40, totalTokens: 120 },
    };
  });

  try {
    await new OutlineProposalService(repository).generate("proj-1", { kind: "edit", requestText: "补一章" });
    assert.equal(calls, 1);
    const entry = getPromptQualitySnapshot().find((item) => item.promptId === "outline.edit_proposal");
    assert.equal(entry?.semanticRetryStartCount ?? 0, 0);
    assert.equal(entry?.semanticRetryRunCount ?? 0, 0);
  } finally {
    setPromptRunnerStructuredInvokerForTests();
  }
});

test("#564 recentAgentDiscussion keeps 12000 default budget and computeOutlineHistoryBudget scales safely", () => {
  const rows = makeHistoryRows(12, 500, 1000);
  const defaultHistory = recentAgentDiscussion(rows);
  const totalChars = defaultHistory.reduce((sum, item) => sum + item.author.length + (item.assistant?.length ?? 0), 0);
  assert.equal(totalChars, 12_000);

  assert.equal(computeOutlineHistoryBudget(2000, 0), OUTLINE_HISTORY_MAX_CHARS);
  assert.equal(computeOutlineHistoryBudget(4000, 0), OUTLINE_HISTORY_MAX_CHARS);
  assert.equal(computeOutlineHistoryBudget(8000, 0), 8000);
  assert.equal(computeOutlineHistoryBudget(20000, 0), OUTLINE_HISTORY_MIN_CHARS);
  assert.equal(computeOutlineHistoryBudget(30000, 5000), OUTLINE_HISTORY_MIN_CHARS);

  withEnv("OUTLINE_HISTORY_SOFT_CEILING_CHARS", "24000", () => {
    assert.equal(computeOutlineHistoryBudget(16000, 0), 8000);
  });
  withEnv("OUTLINE_HISTORY_SOFT_CEILING_CHARS", "500", () => {
    assert.equal(computeOutlineHistoryBudget(2000, 0), OUTLINE_HISTORY_MAX_CHARS);
  });
});

test("#564 OutlineWorkbenchConversation dynamically trims history for large docs, keeps document intact, warns on >80k, and still rejects invalid edits", async (t) => {
  const warnings = [];
  t.mock.method(console, "warn", (...args) => { warnings.push(args); });

  const capturedInputs = [];
  let nextOperationDependsOn = [];
  setPromptRunnerStructuredInvokerForTests(async (input) => {
    const human = input.messages.find((msg) => msg._getType() === "human");
    capturedInputs.push(JSON.parse(String(human.content)));
    return {
      data: {
        replyText: "已提出修改建议。",
        answer: {
          kind: "edit",
          payload: {
            operations: [{
              operationId: "op-1",
              kind: "add_node",
              nodeType: "chapter",
              clientRef: "ch-1",
              fields: { title: "新章", summary: "s", volumeNodeId: "vol-1" },
              reason: "r",
              affectedNodeIds: [],
              dependsOn: nextOperationDependsOn,
              risks: [],
            }],
          },
        },
      },
      repairUsed: false,
      repairAttempts: 0,
      tokenUsage: { promptTokens: 100, completionTokens: 50, totalTokens: 150 },
    };
  });

  const makeFakeDb = (doc, historyRows, prior = null) => ({
    outlineProject: {
      findFirst: async () => ({ id: "proj-1", status: "active", currentVersion: 1 }),
      findUnique: async () => ({ id: "proj-1", status: "active", currentVersion: 1, currentRevisionId: "rev-1" }),
      findUniqueOrThrow: async () => ({ updatedAt: new Date() }),
      updateMany: async () => ({ count: 1 }),
    },
    outlineRevision: {
      findUnique: async () => ({ id: "rev-1", projectId: "proj-1", version: 1, documentJson: JSON.stringify(doc) }),
    },
    outlineProposal: {
      findFirst: async () => prior,
      updateMany: async () => ({ count: 1 }),
      create: async ({ data }) => data,
    },
    agentConversationTurn: {
      findMany: async () => historyRows,
      updateMany: async () => ({ count: 1 }),
    },
    $transaction: async (fn) => fn({
      outlineProject: {
        findUniqueOrThrow: async () => ({ updatedAt: new Date() }),
        updateMany: async () => ({ count: 1 }),
      },
      outlineProposal: {
        updateMany: async () => ({ count: 1 }),
        create: async ({ data }) => data,
      },
      agentConversationTurn: {
        updateMany: async () => ({ count: 1 }),
      },
    }),
  });

  try {
    // 1. Small document: history stays up to 12,000 chars
    const smallDoc = makeDocument(10);
    const longHistory = makeHistoryRows(12, 500, 1000);
    await new OutlineWorkbenchConversation(makeFakeDb(smallDoc, longHistory)).generate("proj-1", {
      requestId: "req-1",
      requestText: "补一章",
      baseVersion: 1,
    });
    const smallInput = capturedInputs.at(-1);
    const smallHistoryChars = smallInput.history.reduce((sum, item) => sum + item.author.length + (item.assistant?.length ?? 0), 0);
    assert.equal(smallHistoryChars, OUTLINE_HISTORY_MAX_CHARS);
    assert.equal(warnings.length, 0);

    // 2. Large document (~25k chars): history capped at 2,000 chars, doc & priorProposal intact
    const largeDoc = makeDocument(25_000);
    const prior = {
      id: "prior-1",
      kind: "edit",
      status: "pending",
      baseVersion: 1,
      requestText: "旧请求",
      proposalJson: JSON.stringify({ operations: [{ operationId: "old-op" }] }),
    };
    await new OutlineWorkbenchConversation(makeFakeDb(largeDoc, longHistory, prior)).generate("proj-1", {
      requestId: "req-2",
      requestText: "继续调整",
      baseVersion: 1,
      parentResultId: "prior-1",
    });
    const largeInput = capturedInputs.at(-1);
    const largeHistoryChars = largeInput.history.reduce((sum, item) => sum + item.author.length + (item.assistant?.length ?? 0), 0);
    assert.equal(largeHistoryChars, OUTLINE_HISTORY_MIN_CHARS);
    assert.equal(largeInput.document.volumes[0].summary.length, 25_000);
    assert.deepEqual(largeInput.priorProposal.payload, { operations: [{ operationId: "old-op" }] });
    assert.equal(warnings.length, 0);

    // 3. Huge document (> 80,000 chars): logs length-only warning once
    const hugeDoc = makeDocument(OUTLINE_LARGE_PROMPT_WARN_CHARS + 500);
    await new OutlineWorkbenchConversation(makeFakeDb(hugeDoc, longHistory)).generate("proj-1", {
      requestId: "req-3",
      requestText: "看看全书",
      baseVersion: 1,
    });
    assert.equal(warnings.length, 1);
    assert.equal(warnings[0][0], "[outline] large prompt");
    assert.equal(warnings[0][1].projectId, "proj-1");
    assert.equal(warnings[0][1].targetKind, "story");
    assert.ok(warnings[0][1].documentChars > OUTLINE_LARGE_PROMPT_WARN_CHARS);
    assert.ok(typeof warnings[0][1].historyChars === "number");
    assert.equal("document" in warnings[0][1], false);

    // 4. Scope regression (#566): workbench_dialogue invalid edit is still rejected at service layer (no semantic retry)
    nextOperationDependsOn = ["missing-op"];
    const beforeCalls = capturedInputs.length;
    await assert.rejects(
      new OutlineWorkbenchConversation(makeFakeDb(smallDoc, [])).generate("proj-1", {
        requestId: "req-4",
        requestText: "非法编辑",
        baseVersion: 1,
      }),
      (error) => error instanceof AppError && error.statusCode === 400 && /依赖/.test(error.message),
    );
    assert.equal(capturedInputs.length, beforeCalls + 1);
  } finally {
    setPromptRunnerStructuredInvokerForTests();
  }
});
