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
  assert.equal(model.series[0].points[1].source, null);
  assert.equal(model.series[1].points[1].value, 65);
  assert.equal(model.series[1].id, "revealLevel");
});

test("written chapters stay locked while missing conflict values stay null", async () => {
  const { buildVolumeTensionCurveModel, toEditableConflictSeries, applyTensionCurvePointEdit, buildVolumeTensionCurveChanges, releaseTensionCurvePoints } = await import("./volumeTensionCurve.ts");
  const model = buildVolumeTensionCurveModel({
    chapters: [
      { id: "written", volumeId: "v1", chapterOrder: 1, title: "已写", summary: "", conflictLevel: 40, conflictLevelSource: "user", revealLevel: null, beatKey: "b1" },
      { id: "open", volumeId: "v1", chapterOrder: 2, title: "未写", summary: "", conflictLevel: null, conflictLevelSource: null, revealLevel: 10, beatKey: "b1" },
    ],
    beats: [{ key: "b1", label: "开卷", title: "", summary: "", chapterSpanHint: "", mustDeliver: [] }],
    includeRevealSeries: false,
    lockedChapterIds: new Set(["written"]),
    labels: { conflict: "冲突", reveal: "揭示", wholeVolume: "整卷" },
  });
  const conflict = model.series[0].points;
  assert.equal(conflict[0].locked, true);
  assert.equal(conflict[0].value, 40);
  assert.equal(conflict[1].locked, false);
  assert.equal(conflict[1].value, null);
  assert.equal(conflict[1].source, null);

  const editable = toEditableConflictSeries(model.series);
  assert.equal(editable[0].editable, true);
  assert.equal(editable[0].points[0].locked, true);

  const drafted = applyTensionCurvePointEdit(conflict, "written", 90, "user");
  assert.equal(drafted[0].value, 40);
  const released = releaseTensionCurvePoints(drafted, new Set(["written"]));
  assert.equal(released[0].source, "user");
  const changed = applyTensionCurvePointEdit(released, "open", 55, "user");
  assert.deepEqual(buildVolumeTensionCurveChanges(conflict, changed), [
    { chapterPlanId: "open", conflictLevel: 55, conflictLevelSource: "user" },
  ]);
  const handedBack = applyTensionCurvePointEdit(changed, "open", 0, "ai");
  assert.equal(handedBack[1].value, 55);
  assert.equal(handedBack[1].source, "ai");
  assert.deepEqual(buildVolumeTensionCurveChanges(changed, handedBack), [
    { chapterPlanId: "open", conflictLevel: 55, conflictLevelSource: "ai" },
  ]);
});
