const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  readDesktopLanAccessPreference,
  writeDesktopLanAccessPreference,
} = require("../dist/runtime/preferences/lanAccess");

test("desktop LAN access preference defaults to local-only and persists only the enablement flag", (t) => {
  const appDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "anw-lan-access-"));
  const previous = process.env.AI_NOVEL_APP_DATA_DIR;
  process.env.AI_NOVEL_APP_DATA_DIR = appDataDir;
  t.after(() => {
    if (previous === undefined) delete process.env.AI_NOVEL_APP_DATA_DIR;
    else process.env.AI_NOVEL_APP_DATA_DIR = previous;
    fs.rmSync(appDataDir, { recursive: true, force: true });
  });

  assert.deepEqual(readDesktopLanAccessPreference(), { enabled: false });
  assert.deepEqual(writeDesktopLanAccessPreference({ enabled: true }), { enabled: true });
  assert.deepEqual(readDesktopLanAccessPreference(), { enabled: true });

  const preferencePath = path.join(appDataDir, "preferences", "lan-access.json");
  const persisted = JSON.parse(fs.readFileSync(preferencePath, "utf8"));
  assert.deepEqual(persisted, { version: 1, enabled: true });
  assert.equal(JSON.stringify(persisted).includes("token"), false);

  fs.writeFileSync(preferencePath, "{broken", "utf8");
  assert.deepEqual(readDesktopLanAccessPreference(), { enabled: false });
});
