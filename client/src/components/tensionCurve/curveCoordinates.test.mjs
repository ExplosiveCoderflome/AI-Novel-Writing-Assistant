import test from "node:test";
import assert from "node:assert/strict";
import {
  CHAPTER_STEP,
  MIN_WIDTH,
  PADDING,
  buildBeatBands,
  chartWidth,
  clampScore,
  pathFromValues,
  pointX,
  selectedScopeMatches,
  snapScore,
  createYScale,
} from "./curveCoordinates.ts";

test("curve coordinates clamp scores, snap steps, and keep a single chapter centered", () => {
  assert.equal(clampScore(-4), 0);
  assert.equal(clampScore(40.4), 40);
  assert.equal(clampScore(140), 100);
  assert.equal(snapScore(42), 40);
  assert.equal(snapScore(43), 45);
  assert.equal(snapScore(42, true), 42);
  assert.equal(chartWidth(1), MIN_WIDTH);
  assert.equal(chartWidth(3), Math.max(MIN_WIDTH, PADDING.left + PADDING.right + 2 * CHAPTER_STEP));
  assert.equal(pointX(0, 1), PADDING.left + (chartWidth(1) - PADDING.left - PADDING.right) / 2);
  assert.equal(pointX(2, 4), PADDING.left + 2 * CHAPTER_STEP);
});

test("scope matching and beat bands follow the selected beat without inventing values", () => {
  const points = [
    { id: "a", chapterOrder: 1, title: "A", value: null, beatKey: "open" },
    { id: "b", chapterOrder: 2, title: "B", value: 20, beatKey: "open" },
    { id: "c", chapterOrder: 3, title: "C", value: 80, beatKey: "turn" },
  ];
  assert.equal(selectedScopeMatches(points[0], "all"), true);
  assert.equal(selectedScopeMatches(points[2], "open"), false);
  assert.equal(selectedScopeMatches(points[2], "turn"), true);
  const bands = buildBeatBands(points, "turn");
  assert.equal(bands.length, 2);
  assert.equal(bands.find((band) => band.key === "turn")?.active, true);
  assert.equal(bands.find((band) => band.key === "open")?.active, false);
  assert.equal(pathFromValues([10], 1, createYScale()), "");
  assert.ok(pathFromValues([10, 40], 2, createYScale()).startsWith("M"));
});
