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
  const { buildVolumeTensionCurveModel, toEditableConflictSeries, applyTensionCurvePointEdit, buildVolumeTensionCurveChanges, handBackTensionCurvePoints } = await import("./volumeTensionCurve.ts");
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

  const drafted = applyTensionCurvePointEdit(conflict, "written", 90);
  assert.equal(drafted[0].value, 40);
  const released = handBackTensionCurvePoints(drafted, conflict, new Set(["written"]));
  assert.equal(released[0].source, "user");
  const changed = applyTensionCurvePointEdit(released, "open", 55);
  assert.deepEqual(buildVolumeTensionCurveChanges(conflict, changed), [
    { chapterPlanId: "open", expected: { chapterOrder: 2, conflictLevel: null, conflictLevelSource: null }, conflictLevel: 55, conflictLevelSource: "user" },
  ]);
});

test("handing dragged points back uses the saved baseline for one point, a beat, and the whole volume", async () => {
  const { applyTensionCurvePointEdit, buildVolumeTensionCurveChanges, handBackTensionCurvePoints } = await import("./volumeTensionCurve.ts");
  const baseline = [
    { id: "anchored", chapterOrder: 1, title: "已固定", value: 55, source: "user", beatKey: "open", locked: false },
    { id: "open", chapterOrder: 2, title: "未固定", value: 40, source: "ai", beatKey: "open", locked: false },
    { id: "empty", chapterOrder: 3, title: "未填", value: null, source: null, beatKey: "turn", locked: false },
    { id: "later", chapterOrder: 4, title: "后段", value: 25, source: "user", beatKey: "turn", locked: false },
  ];
  const dragged = baseline.reduce(
    (points, point) => applyTensionCurvePointEdit(points, point.id, 80),
    baseline,
  );

  const single = handBackTensionCurvePoints(dragged, baseline, new Set(["open"]));
  assert.equal(single.find((point) => point.id === "open").value, 40);
  assert.equal(single.find((point) => point.id === "open").source, "ai");
  assert.equal(single.find((point) => point.id === "anchored").value, 80);
  const singleChanges = buildVolumeTensionCurveChanges(baseline, single);
  assert.equal(singleChanges.some((change) => change.chapterPlanId === "open"), false);
  assert.deepEqual(singleChanges.map((change) => change.chapterPlanId), ["anchored", "empty", "later"]);

  const beat = handBackTensionCurvePoints(dragged, baseline, new Set(["anchored", "open"]));
  assert.equal(beat.find((point) => point.id === "anchored").value, 55);
  assert.equal(beat.find((point) => point.id === "anchored").source, "ai");
  assert.equal(beat.find((point) => point.id === "later").value, 80);
  const beatChanges = buildVolumeTensionCurveChanges(baseline, beat);
  assert.deepEqual(beatChanges.find((change) => change.chapterPlanId === "anchored"), {
    chapterPlanId: "anchored", expected: { chapterOrder: 1, conflictLevel: 55, conflictLevelSource: "user" }, conflictLevel: 55, conflictLevelSource: "ai",
  });
  assert.equal(beatChanges.some((change) => change.chapterPlanId === "open"), false);
  assert.deepEqual(beatChanges.filter((change) => change.chapterPlanId !== "anchored").map((change) => change.chapterPlanId), ["empty", "later"]);

  const volume = handBackTensionCurvePoints(dragged, baseline, new Set(baseline.map((point) => point.id)));
  assert.equal(volume.find((point) => point.id === "empty").value, null);
  assert.equal(volume.find((point) => point.id === "empty").source, null);
  assert.equal(volume.find((point) => point.id === "later").source, "ai");
  assert.deepEqual(buildVolumeTensionCurveChanges(baseline, volume), [
    { chapterPlanId: "anchored", expected: { chapterOrder: 1, conflictLevel: 55, conflictLevelSource: "user" }, conflictLevel: 55, conflictLevelSource: "ai" },
    { chapterPlanId: "later", expected: { chapterOrder: 4, conflictLevel: 25, conflictLevelSource: "user" }, conflictLevel: 25, conflictLevelSource: "ai" },
  ]);
});
