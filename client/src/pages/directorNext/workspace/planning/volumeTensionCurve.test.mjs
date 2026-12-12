import test from "node:test";
import assert from "node:assert/strict";
import { buildVolumeTensionCurveModel } from "./volumeTensionCurve.ts";

test("buildVolumeTensionCurveModel preserves manual anchor sources and leaves missing values null", () => {
  const model = buildVolumeTensionCurveModel({
    chapters: [
      { id: "p2", volumeId: "v1", chapterOrder: 2, title: "第二章", summary: "", conflictLevel: null, conflictLevelSource: null, revealLevel: 65, beatKey: "b1" },
      { id: "p1", volumeId: "v1", chapterOrder: 1, title: "第一章", summary: "", conflictLevel: 80, conflictLevelSource: "user", revealLevel: 40, beatKey: "b1" },
    ],
    beats: [
      { key: "b1", label: "开卷", title: "开卷抓手", summary: "", chapterSpanHint: "1-2", mustDeliver: [] },
    ],
    includeRevealSeries: true,
    labels: { conflict: "计划冲突强度", reveal: "信息揭示强度", wholeVolume: "整卷" },
  });

  assert.equal(model.hasConflictValues, true);
  assert.equal(model.hasRevealValues, true);
  assert.equal(model.series.length, 2);
  assert.equal(model.series[0].editable, false);
  assert.equal(model.series[0].points[0].chapterOrder, 1);
  assert.equal(model.series[0].points[0].value, 80);
  assert.equal(model.series[0].points[0].source, "user");
  assert.equal(model.series[0].points[1].value, null);
  assert.equal(model.series[1].points[1].value, 65);
});
