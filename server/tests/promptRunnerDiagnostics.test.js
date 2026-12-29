const assert = require("node:assert/strict");
const test = require("node:test");
const { loadRuntimeSource } = require("./novelProduction/sourceHarness.cjs");

test("F1.2 promptRunnerDiagnostics: receipt write failure logs sanitized warning and increments counter without throwing", async () => {
  const warnings = [];
  const origWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(" "));

  let rejectReceipt;
  const receiptAttempted = new Promise((resolve) => {
    rejectReceipt = resolve;
  });

  const diag = loadRuntimeSource("../../../prompting/diagnostics/promptRunnerDiagnostics.ts", {
    "node:crypto": require("node:crypto"),
    "../../services/novel/novelP0Utils": { toText: (v) => (typeof v === "string" ? v : "") },
    "../../services/novel/runtime/chapterContextDeliveryReceipt": {
      recordChapterContextDeliveryReceipt: async () => {
        rejectReceipt();
        throw new Error("DB error Authorization: Bearer secret_abc123 sk-testkey999999");
      },
    },
    "../core/promptQualityTelemetry": { recordPromptQualityEvent: () => {} },
  });

  try {
    diag.resetChapterContextReceiptFailureCountForTests();
    assert.equal(diag.getChapterContextReceiptFailureCount(), 0);

    diag.recordPromptCompletion({
      asset: { id: "novel.chapter.writer", version: "v12", taskType: "writer", mode: "text" },
      output: "正文内容保留",
      context: { blocks: [], selectedBlockIds: [], droppedBlockIds: [], summarizedBlockIds: [], estimatedInputTokens: 10 },
      invocation: {
        promptId: "novel.chapter.writer",
        promptVersion: "v12",
        taskType: "writer",
        novelId: "n1",
        chapterId: "c1",
        stage: "writer_draft",
        contextBlockIds: [],
        droppedContextBlockIds: [],
        summarizedContextBlockIds: [],
        customAddendumBlockIds: [],
        estimatedInputTokens: 10,
        repairUsed: false,
        repairAttempts: 0,
        semanticRetryUsed: false,
        semanticRetryAttempts: 0,
      },
      latencyMs: 5,
    });

    await receiptAttempted;
    await new Promise((resolve) => setImmediate(resolve));

    assert.equal(diag.getChapterContextReceiptFailureCount(), 1);
    assert.equal(warnings.length, 1);
    assert.ok(warnings[0].includes("chapter_context_receipt_write_failed"));
    assert.ok(!warnings[0].includes("secret_abc123"), "Bearer token must be redacted");
    assert.ok(!warnings[0].includes("sk-testkey999999"), "API key must be redacted");
  } finally {
    console.warn = origWarn;
  }
});
