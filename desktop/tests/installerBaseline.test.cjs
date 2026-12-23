const test = require("node:test");
const assert = require("node:assert/strict");
const { fetchBaselineInstaller } = require("../scripts/verify-desktop-installer.cjs");

test("upgrade check retries a temporary baseline gateway failure without changing the asset", async () => {
  const statuses = [504, 503, 200];
  const delays = [];
  const response = await fetchBaselineInstaller("baseline.exe", async url => {
    assert.equal(url, "baseline.exe");
    return new Response("installer", {status: statuses.shift()});
  }, async ms => delays.push(ms));
  assert.equal(await response.text(), "installer");
  assert.deepEqual(delays, [5000, 10000]);
});

test("upgrade check stops on a missing baseline or a persistent outage", async () => {
  for (const [status, expected] of [[404, 1], [504, 3]]) {
    let calls = 0;
    await assert.rejects(fetchBaselineInstaller("baseline.exe", async () => {
      calls++;
      return new Response(null, {status});
    }, async () => {}), new RegExp("HTTP " + status));
    assert.equal(calls, expected);
  }
});
