const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { saveNovelExport } = require("../dist/runtime/saveNovelExport");

const bytes = new Uint8Array([0, 255, 128, 10]);
const downloads = path.resolve("Downloads");

test("desktop only writes the selected file after confirmation, retaining binary content", async () => {
  for (const extension of ["txt", "md", "json", "zip"]) {
    const fileName = "梅雨信箱." + extension;
    const selected = path.join(downloads, "改名." + extension);
    const events = [];
    const result = await saveNovelExport({ fileName, content: bytes }, downloads, async options => {
      assert.equal(options.title, fileName);
      assert.equal(options.defaultPath, path.join(downloads, fileName));
      assert.deepEqual(options.filters[0].extensions, [extension]);
      events.push("confirmed");
      return { canceled: false, filePath: selected };
    }, async (target, data) => {
      assert.equal(target, selected);
      assert.deepEqual(data, bytes);
      await Promise.resolve();
      events.push("written");
    });
    assert.deepEqual(events, ["confirmed", "written"]);
    assert.equal(result.cancelled, false);
  }
});

test("cancel never writes a temporary file and a failed write is not success", async () => {
  const input = { fileName: "书稿.txt", content: bytes };
  const cancel = await saveNovelExport(input, downloads, async () => ({ canceled: true }), assert.fail);
  assert.equal(cancel.cancelled, true);
  await assert.rejects(saveNovelExport(input, downloads, async () => ({ canceled: false, filePath: "selected.txt" }),
    async () => { throw new Error("disk full"); }), /disk full/);
  await assert.rejects(saveNovelExport({ ...input, fileName: "unknown.bin" }, downloads, assert.fail, assert.fail), /文件名/);
});
