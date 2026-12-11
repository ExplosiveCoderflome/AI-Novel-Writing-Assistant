const test = require("node:test");
const assert = require("node:assert/strict");
const { timelinePromptAdapter } = require("../dist/modules/timeline/timeline-prompt-adapter");

function buildTimelineContext() {
  const event = (i) => ({ title: `事件${i}`, summary: `摘要${i}` });
  const hook = (i) => ({ id: `h${i}`, title: `钩子${i}`, description: `描述${i}`, priority: "medium" });
  return {
    currentChapterIndex: 50,
    currentTime: { label: "第三天" },
    previousEvents: Array.from({ length: 40 }, (_, i) => event(i + 1)),
    plannedEventsThisChapter: [],
    openHooks: Array.from({ length: 20 }, (_, i) => hook(i + 1)),
    addressedHooks: Array.from({ length: 12 }, (_, i) => hook(100 + i)),
    forbiddenEvents: [],
    continuityRequirements: [],
    knownStateChanges: [],
  };
}

test("timeline prompt block defaults keep extraction input lean", () => {
  const block = timelinePromptAdapter.toPromptBlock(buildTimelineContext());
  assert.ok(!block.includes("事件28"), "older events beyond the recent window are trimmed");
  assert.ok(block.includes("事件40"), "most recent events are kept");
  assert.ok(!block.includes("钩子12"), "soft hooks beyond the recent window are trimmed");
  assert.ok(block.includes("钩子20"));
  assert.ok(!block.includes("钩子105"), "addressed hooks beyond the recent window are trimmed");
  assert.ok(block.includes("钩子111"));
});
