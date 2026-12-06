const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const sharp = require("sharp");
const yauzl = require("yauzl");

function replace(t, object, name, implementation) {
  const original = object[name];
  object[name] = implementation;
  t.after(() => { object[name] = original; });
}

test("comic media regressions (#336, #337, #338)", async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "comic-media-regressions-"));
  process.env.AI_NOVEL_RUNTIME = "desktop";
  process.env.AI_NOVEL_APP_DATA_DIR = directory;
  process.env.DATABASE_URL = `file:${path.join(directory, "test.db")}`;
  const { prisma } = require("../dist/db/prisma.js");
  t.after(async () => { await prisma.$disconnect(); await fs.rm(directory, { recursive: true, force: true }); });
  const { createApp } = require("../dist/app.js");
  const { comicCharacterImageService: character } = require("../dist/services/comic/ComicCharacterImageService.js");
  const { comicPanelImageService: panel } = require("../dist/services/comic/ComicPanelImageService.js");
  const { comicBubbleLayoutService: bubble } = require("../dist/services/comic/ComicBubbleLayoutService.js");
  const { comicCharacterAssetService: asset } = require("../dist/services/comic/ComicCharacterAssetService.js");
  const { comicSceneService: scene } = require("../dist/services/comic/ComicSceneService.js");
  const { comicExportService: exporter } = require("../dist/services/comic/ComicExportService.js");
  const { dramaCharacterImageService: dramaCharacter } = require("../dist/services/drama/DramaCharacterImageService.js");
  const { dramaShotKeyframeService: dramaShot } = require("../dist/services/drama/visual/DramaShotKeyframeService.js");
  const { comicSpriteSheetService: sprite } = require("../dist/services/comic/ComicSpriteSheetService.js");
  const runner = require("../dist/services/image/runtime/runner.js");

  await t.test("current comic and drama images revalidate; archives retain immutable caching", async (t) => {
    const filePath = path.join(directory, "current.png");
    await fs.writeFile(filePath, "first image");
    const file = { filePath, mimeType: "image/png" };
    for (const method of ["resolveSheetFile", "resolveExpressionFile", "resolveFaceRegionFile", "resolveArchivedSheetFile"]) t.mock.method(character, method, async () => file);
    t.mock.method(panel, "getPanelImageFile", async () => ({ buffer: await fs.readFile(filePath), ext: "png" }));
    t.mock.method(bubble, "getLetteredImageFile", () => fs.readFile(filePath));
    t.mock.method(asset, "serveAssetImage", async () => file);
    t.mock.method(scene, "serveSceneImage", async () => file);
    for (const method of ["resolveExistingImagePath", "resolveArchivedImagePath"]) t.mock.method(dramaCharacter, method, async () => file);
    for (const method of ["resolveExistingKeyframePath", "resolveArchivedKeyframePath"]) t.mock.method(dramaShot, method, async () => file);
    const server = http.createServer(createApp());
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    const base = `http://127.0.0.1:${server.address().port}/api`;
    const current = [
      "/comic/character-images/id/sheet", "/comic/character-images/id/expressions", "/comic/character-images/id/face",
      "/comic/panel-images/id/panel", "/comic/panel-images/id/lettered", "/comic/character-assets/id/image", "/comic/scenes/id/image",
      "/drama/shot-images/id/keyframe", "/drama/character-images/id/character-sheet", "/drama/character-images/id/portrait",
      ...["front", "side", "back"].map(view => `/drama/character-images/id/three-view/${view}`),
    ];
    for (const route of current) {
      await fs.writeFile(filePath, "first image");
      const first = await fetch(base + route);
      assert.equal(first.status, 200, route);
      assert.equal(first.headers.get("cache-control"), "no-cache", route);
      const etag = first.headers.get("etag");
      assert.ok(etag, route);
      await first.arrayBuffer();
      const unchanged = await fetch(base + route, { headers: { "if-none-match": etag, "cache-control": "max-age=0" } });
      assert.equal(unchanged.status, 304, route);
      await fs.writeFile(filePath, "a different regenerated image");
      const changed = await fetch(base + route, { headers: { "if-none-match": etag, "cache-control": "max-age=0" } });
      assert.equal(changed.status, 200, route);
      assert.equal(await changed.text(), "a different regenerated image", route);
    }
    for (const route of ["/comic/character-images/id/sheet/v1", "/drama/shot-images/id/keyframe/v1", "/drama/character-images/id/character-sheet/v1"]) {
      const response = await fetch(base + route);
      assert.equal(response.status, 200, route);
      assert.match(response.headers.get("cache-control"), /max-age=86400, immutable/, route);
      await response.arrayBuffer();
    }
  });

  await t.test("model reference contains only the frontal view, with no added labels, in the requested dimensions", async () => {
    const sheet = path.join(directory, "sheet.png");
    const color = (width, height, background) => sharp({ create: { width, height, channels: 3, background } }).png().toBuffer();
    // Existing sheet contract: face | front | side | back. Each view has a unique solid color.
    await sharp({ create: { width: 900, height: 600, channels: 3, background: "blue" } }).composite([
      { input: await color(300, 600, "yellow"), left: 0, top: 0 },
      { input: await color(200, 600, "red"), left: 300, top: 0 },
      { input: await color(200, 600, "green"), left: 500, top: 0 },
    ]).png().toFile(sheet);
    const result = await sprite.buildSpriteSheet({ references: [{ filePath: sheet, kind: "character_sheet" }], size: "1024x1536" });
    try {
      const { data, info } = await sharp(result.filePath).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      assert.equal(info.width, 1024); assert.equal(info.height, 1536);
      let red = 0;
      for (let i = 0; i < data.length; i += info.channels) {
        const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
        assert.ok((r > 240 && g < 10 && b < 10) || (r > 240 && g > 240 && b > 240), `unexpected pixel ${r},${g},${b}`);
        if (g < 10) red++;
      }
      assert.ok(red > 10000);
    } finally { await result.cleanup(); }
    await assert.rejects(fs.access(result.filePath));
  });

  await t.test("reference exclusions happen before composition, all retained references reach the provider, and temporary files are cleaned", async (t) => {
    const firstPath = path.join(directory, "face-a.png"), secondPath = path.join(directory, "face-b.png");
    for (const [filePath, background] of [[firstPath, "red"], [secondPath, "blue"]]) await sharp({ create: { width: 100, height: 100, channels: 3, background } }).png().toFile(filePath);
    const names = ["A", "B"];
    replace(t, prisma.comicPanel, "findUnique", async () => ({ order: 1, visualPrompt: "A and B talk", characterRefs: JSON.stringify(names), imageData: null,
      episode: { project: { stylePreset: '{"imageSize":"1024x1536"}', characters: names.map((name, i) => ({ id: String(i), name, sheetData: '{"status":"done"}' })), characterAssets: [], scenes: [] } } }));
    t.mock.method(character, "resolveFaceRegionFile", async id => ({ filePath: id === "0" ? firstPath : secondPath }));
    t.mock.method(character, "resolveExpressionRegionFile", async () => null);
    let generatedPath;
    let expectedRed = true;
    t.mock.method(runner, "runImageGeneration", async (_adapter, input) => {
      assert.equal(input.size, "1536x1024");
      assert.equal(input.refImagePaths.length, 1);
      generatedPath = input.refImagePaths[0];
      const { data, info } = await sharp(generatedPath).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      assert.equal(info.width, 1536); assert.equal(info.height, 1024);
      const hasRed = data.some((value, index) => index % 3 === 0 && value > 240 && data[index + 1] < 10);
      const hasBlue = data.some((value, index) => index % 3 === 2 && value > 240 && data[index - 1] < 10);
      assert.equal(hasRed, expectedRed); assert.equal(hasBlue, true);
      assert.equal(input.referenceImages.length, expectedRed ? 2 : 1);
      return { status: "done" };
    });
    await panel.generatePanelImage("id", "openai", { sizeOverride: "1536x1024" });
    await assert.rejects(fs.access(generatedPath));
    expectedRed = false;
    await panel.generatePanelImage("id", "openai", { sizeOverride: "1536x1024", excludedReferenceImageUrls: ["/api/comic/character-images/0/face"] });
    await assert.rejects(fs.access(generatedPath));
    t.mock.method(runner, "runImageGeneration", async (_adapter, input) => {
      generatedPath = input.refImagePaths[0];
      throw new Error("provider failed");
    });
    await assert.rejects(panel.generatePanelImage("id", "openai"), /provider failed/);
    await assert.rejects(fs.access(generatedPath));
    t.mock.method(runner, "runImageGeneration", async (_adapter, input) => {
      assert.equal(input.refImagePaths, undefined); assert.equal(input.referenceImages, undefined);
      return { status: "done" };
    });
    await panel.generatePanelImage("id", "openai", { excludedReferenceImageUrls: names.map((_, i) => `/api/comic/character-images/${i}/face`) });
  });

  await t.test("unreadable references are skipped without failing the panel generation", async (t) => {
    const goodPath = path.join(directory, "good-face.png"), brokenPath = path.join(directory, "broken-face.png");
    await sharp({ create: { width: 100, height: 100, channels: 3, background: "red" } }).png().toFile(goodPath);
    await fs.writeFile(brokenPath, "not an image");
    const names = ["A", "B"];
    replace(t, prisma.comicPanel, "findUnique", async () => ({ order: 1, visualPrompt: "A and B talk", characterRefs: JSON.stringify(names), imageData: null,
      episode: { project: { stylePreset: '{"imageSize":"1024x1536"}', characters: names.map((name, i) => ({ id: String(i), name, sheetData: '{"status":"done"}' })), characterAssets: [], scenes: [] } } }));
    replace(t, character, "resolveExpressionRegionFile", async () => null);
    let captured;
    t.mock.method(runner, "runImageGeneration", async (_adapter, input) => { captured = input; return { status: "done" }; });

    // One damaged face reference: the remaining reference still reaches the provider.
    replace(t, character, "resolveFaceRegionFile", async id => ({ filePath: id === "0" ? brokenPath : goodPath }));
    await panel.generatePanelImage("id", "openai");
    assert.equal(captured.refImagePaths.length, 1);
    assert.deepEqual(captured.referenceImages.map(ref => ref.label), ["B · 面部参考"]);
    await assert.rejects(fs.access(captured.refImagePaths[0]));

    // Every reference damaged: fall back to prompt-only generation instead of returning a 500.
    replace(t, character, "resolveFaceRegionFile", async () => ({ filePath: brokenPath }));
    await panel.generatePanelImage("id", "openai");
    assert.equal(captured.refImagePaths, undefined);
    assert.equal(captured.referenceImages, undefined);
  });

  await t.test("a 30000px export remains downloadable and slices default to 16000px in reading order", async (t) => {
    const { resolveGeneratedImagesRoot } = require("../dist/runtime/appPaths.js");
    for (const [id, background] of [["panel-a", "red"], ["panel-b", "blue"]]) {
      const dir = path.join(resolveGeneratedImagesRoot(), "comic-panels", id);
      await fs.mkdir(dir, { recursive: true });
      await sharp({ create: { width: 400, height: 15000, channels: 3, background } }).png().toFile(path.join(dir, "panel.png"));
    }
    replace(t, prisma.comicEpisode, "findUnique", async () => ({ order: 1, projectId: "project", panels: [{ id: "panel-a" }, { id: "panel-b" }] }));
    let jobs = 0;
    replace(t, prisma.comicExportJob, "create", async () => ({ id: `export-${++jobs}` }));
    replace(t, prisma.comicExportJob, "update", async () => ({}));
    const long = await exporter.exportEpisode("episode", "long_image", { sliceWidth: 400 });
    assert.equal(long.artifacts.length, 1);
    assert.equal((await sharp(long.artifacts[0].filePath).metadata()).height, 30000);
    const sliced = await exporter.exportEpisode("episode", "sliced", { sliceWidth: 400 });
    assert.deepEqual(sliced.artifacts.map(item => [item.index, item.width, item.height]), [[1, 400, 16000], [2, 400, 14000]]);
    const last = await sharp(sliced.artifacts[1].filePath).extract({ left: 0, top: 0, width: 1, height: 1 }).removeAlpha().raw().toBuffer();
    assert.deepEqual([...last], [0, 0, 255]);
  });

  await t.test("slice archives preserve file order and bytes through the HTTP download route", async (t) => {
    const { resolveGeneratedImagesRoot } = require("../dist/runtime/appPaths.js");
    const jobDir = path.join(resolveGeneratedImagesRoot(), "comic-exports", "job");
    await fs.mkdir(jobDir, { recursive: true });
    const filenames = ["slice-001.png", "slice-002.png"];
    for (const filename of filenames) await fs.writeFile(path.join(jobDir, filename), filename);
    t.mock.method(exporter, "getExportJob", async id => id === "job" ? { status: "done", artifacts: JSON.stringify(filenames.map(name => ({ url: `/api/comic/export-jobs/job/artifacts/${name}` }))) } : null);
    const server = http.createServer(createApp());
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    const base = `http://127.0.0.1:${server.address().port}/api/comic/export-jobs`;
    const response = await fetch(`${base}/job/archive`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-disposition"), /attachment; filename="?comic-job.zip"?/);
    const buffer = Buffer.from(await response.arrayBuffer());
    const entries = await new Promise((resolve, reject) => yauzl.fromBuffer(buffer, { lazyEntries: true }, (error, zip) => {
      if (error) return reject(error);
      const entries = [];
      zip.on("error", reject); zip.on("end", () => resolve(entries));
      zip.on("entry", entry => zip.openReadStream(entry, (error, stream) => {
        if (error) return reject(error);
        const chunks = [];
        stream.on("data", chunk => chunks.push(chunk)); stream.on("error", reject);
        stream.on("end", () => { entries.push([entry.fileName, Buffer.concat(chunks).toString()]); zip.readEntry(); });
      }));
      zip.readEntry();
    }));
    assert.deepEqual(entries, filenames.map(name => [name, name]));
    assert.equal((await fetch(`${base}/missing/archive`)).status, 404);
  });
});
