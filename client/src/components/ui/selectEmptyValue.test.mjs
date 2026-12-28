import assert from "node:assert/strict";
import test from "node:test";

import { EMPTY_SELECT_SENTINEL, resolveSelectRootValue } from "./selectEmptyValue.ts";

test("empty Select value without empty option stays undefined so placeholder can show", () => {
  assert.equal(resolveSelectRootValue("", false), undefined);
  assert.equal(resolveSelectRootValue(undefined, false), undefined);
  assert.equal(resolveSelectRootValue("world-1", false), "world-1");
});

test("empty Select value with empty option maps to sentinel for Radix item safety", () => {
  assert.equal(resolveSelectRootValue("", true), EMPTY_SELECT_SENTINEL);
  assert.equal(resolveSelectRootValue("world-1", true), "world-1");
  assert.equal(resolveSelectRootValue(undefined, true), undefined);
});
