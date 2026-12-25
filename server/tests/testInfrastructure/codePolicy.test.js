const test = require("node:test");
const assert = require("node:assert/strict");
const {
  inspectSource,
  inspectFileLineCount,
} = require("../../scripts/quality/check-code-policy.cjs");

test("code policy rejects async Promise executors and executable debug/error shortcuts", () => {
  const errors = inspectSource('new Promise(async (resolve) => resolve(1)); debugger; eval("1"); throw "lost stack";');
  assert.equal(errors.length, 4);
});

test("code policy detects suppressed checking without rejecting quoted examples", () => {
  assert.equal(inspectSource('// @ts-ignore\nconst a = 1;').length, 1);
  assert.equal(inspectSource('const example = "@ts-ignore debugger eval()";').length, 0);
  assert.equal(inspectSource('new Promise(resolve => resolve(1)); throw new Error("detail");').length, 0);
});

test("code policy rejects newly oversized server TypeScript files while tracking grandfathered baseline", () => {
  const oversized = Array.from({ length: 1305 }, (_, i) => `const line${i} = ${i};`).join("\n");
  const withinLimit = Array.from({ length: 1200 }, (_, i) => `const line${i} = ${i};`).join("\n");
  assert.equal(inspectFileLineCount(oversized, "services/novel/newFatFile.ts").length, 1);
  assert.equal(inspectFileLineCount(withinLimit, "services/novel/cleanFile.ts").length, 0);
  assert.equal(inspectFileLineCount(oversized, "services/world/worldStructure.ts").length, 0);
});
