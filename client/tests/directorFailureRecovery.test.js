import test from "node:test";
import assert from "node:assert/strict";
import {openingRetryChoices, usesOpeningRetry} from "../src/pages/novels/autoDirector/recovery/index.ts";

test("pre-book V1 failures use workflow resume and V2 failures use opening retry", () => {
  assert.equal(usesOpeningRetry({meta: {directorVersion: "v1"}}, "v2"), false);
  assert.equal(usesOpeningRetry({meta: {directorVersion: "v2"}}, "v1"), true);
  assert.equal(usesOpeningRetry(null, "v1"), false);
  assert.equal(usesOpeningRetry(null, "v2"), true);
  for (const directorVersion of ["v1", "v2"]) {
    assert.equal(usesOpeningRetry({meta: {directorVersion}, resumeTarget: {novelId: "saved-book"}}, "v2"), false);
  }
});

test("opening retries distinguish gateways with the same model and omit disabled providers", () => {
  const current = { provider: "custom_gateway", model: "shared" };
  const planner = { provider: "custom_planner", model: "shared" };
  const saved = { provider: "ollama", model: "shared" };
  const active = new Set([current.provider, planner.provider]);
  assert.deepEqual(openingRetryChoices({ current, planner, saved }, active), [
    { source: "current", ...current }, { source: "planner", ...planner },
  ]);
  assert.deepEqual(openingRetryChoices({ current, planner: current, saved }, active),
    [{ source: "current", ...current }]);
  assert.deepEqual(openingRetryChoices({ current: saved, planner, saved }, active),
    [{ source: "planner", ...planner }]);
  assert.deepEqual(openingRetryChoices({ current: { ...current, model: " " }, saved }, active), []);
  active.add(saved.provider);
  assert.deepEqual(openingRetryChoices({ saved }, active), [{ source: "saved", ...saved }]);
});
