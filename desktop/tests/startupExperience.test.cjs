const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const {
  createDebouncedWindowStateSaver,
  createWindowStateStore,
  DEFAULT_WINDOW_HEIGHT,
  DEFAULT_WINDOW_WIDTH,
  isWindowVisibleOnDisplays,
  MIN_WINDOW_HEIGHT,
  MIN_WINDOW_WIDTH,
} = require("../dist/runtime/preferences/windowState");

function loadServerHelpers() {
  const exports = {};
  const distRuntimeDir = path.join(__dirname, "../dist/runtime");
  vm.runInNewContext(fs.readFileSync(path.join(distRuntimeDir, "server.js"), "utf8"), {
    exports,
    module: { exports },
    __dirname: distRuntimeDir,
    process,
    console,
    setTimeout,
    fetch,
    require(name) {
      if (name === "electron") {
        return { utilityProcess: {} };
      }
      if (name.startsWith("./")) {
        return require(path.join(distRuntimeDir, name));
      }
      return require(name);
    },
  });
  return exports;
}

test("desktop window state persists bounds, clamps minimums, tolerates corruption, and rejects off-screen coordinates", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "anw-win-state-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const filePath = path.join(dir, "preferences", "window-state.json");
  const store = createWindowStateStore(filePath);

  assert.deepEqual(store.read(), {
    width: DEFAULT_WINDOW_WIDTH,
    height: DEFAULT_WINDOW_HEIGHT,
    isMaximized: false,
  });

  const primaryDisplay = [{ x: 0, y: 0, width: 1920, height: 1080 }];
  assert.equal(store.write({ width: 1600, height: 900, x: 120, y: 80, isMaximized: true }), true);
  assert.deepEqual(store.read(primaryDisplay), {
    width: 1600,
    height: 900,
    x: 120,
    y: 80,
    isMaximized: true,
  });

  // Saved position on a disconnected secondary monitor falls back to centered position while preserving size.
  assert.equal(store.write({ width: 1320, height: 860, x: 3200, y: 100, isMaximized: false }), true);
  assert.deepEqual(store.read(primaryDisplay), {
    width: 1320,
    height: 860,
    isMaximized: false,
  });
  assert.equal(isWindowVisibleOnDisplays({ x: 3200, y: 100, width: 1320, height: 860 }, primaryDisplay), false);

  // Small values are clamped to minimum window size.
  assert.equal(store.write({ width: 500, height: 400, x: 50, y: 50, isMaximized: false }), true);
  assert.deepEqual(store.read(primaryDisplay), {
    width: MIN_WINDOW_WIDTH,
    height: MIN_WINDOW_HEIGHT,
    x: 50,
    y: 50,
    isMaximized: false,
  });

  // Corrupted file recovers safely to defaults.
  fs.writeFileSync(filePath, "{invalid-json", "utf8");
  assert.deepEqual(store.read(primaryDisplay), {
    width: DEFAULT_WINDOW_WIDTH,
    height: DEFAULT_WINDOW_HEIGHT,
    isMaximized: false,
  });
});

test("desktop server health polling uses progressive fast backoff instead of fixed 500ms sleep", () => {
  const { resolveHealthPollDelayMs } = loadServerHelpers();
  assert.equal(resolveHealthPollDelayMs(0), 80);
  assert.equal(resolveHealthPollDelayMs(1), 100);
  assert.equal(resolveHealthPollDelayMs(2), 150);
  assert.equal(resolveHealthPollDelayMs(3), 250);
  assert.equal(resolveHealthPollDelayMs(4), 400);
  assert.equal(resolveHealthPollDelayMs(99), 400);
});

test("debounced window state saver coalesces rapid resize/move events and flushes immediately on close", async () => {
  let writes = 0;
  const saver = createDebouncedWindowStateSaver(() => {
    writes += 1;
  }, 40);

  saver.schedule();
  saver.schedule();
  saver.schedule();
  assert.equal(writes, 0);

  await new Promise((resolve) => setTimeout(resolve, 70));
  assert.equal(writes, 1);

  saver.schedule();
  saver.flush();
  assert.equal(writes, 2);

  await new Promise((resolve) => setTimeout(resolve, 70));
  assert.equal(writes, 2);
});
