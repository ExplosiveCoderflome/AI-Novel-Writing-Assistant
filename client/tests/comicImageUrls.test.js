import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import ts from "typescript-legacy";
import { assetUrl, versionedAssetUrl } from "../src/lib/constants.ts";

function loadComicUrls(apiBaseUrl, apiClient = {}) {
  const source = fs.readFileSync(new URL("../src/api/comic.ts", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } });
  const exports = {};
  new Function("require", "exports", outputText)(name => {
    if (name === "@/lib/constants") return { versionedAssetUrl: (path, version) => versionedAssetUrl(path, version, apiBaseUrl) };
    if (name === "./client") return { apiClient };
    throw new Error(`Unexpected comic dependency: ${name}`);
  }, exports);
  return exports;
}

test("every comic image builder respects the desktop API origin and web proxy", () => {
  const paths = {
    characterSheetImageUrl: "/character-images/id/sheet",
    characterExpressionImageUrl: "/character-images/id/expressions",
    characterFaceImageUrl: "/character-images/id/face",
    panelImageUrl: "/panel-images/id/panel",
    panelLetteredImageUrl: "/panel-images/id/lettered",
    characterAssetImageUrl: "/character-assets/id/image",
    comicSceneImageUrl: "/scenes/id/image",
  };
  for (const [base, origin] of [["http://127.0.0.1:43123/api", "http://127.0.0.1:43123"], ["/api", ""]]) {
    const builders = loadComicUrls(base);
    for (const [name, path] of Object.entries(paths)) {
      assert.equal(builders[name]("id"), `${origin}/api/comic${path}?v=current`, name);
      assert.equal(builders[name]("id", 2), `${origin}/api/comic${path}?v=2`, name);
      assert.notEqual(builders[name]("id", 2), builders[name]("id", 3), name);
    }
  }
});

test("comic exports download through the configured API and bundle multiple slices", async () => {
  const requests = [];
  const blob = new Blob(["image bytes"]);
  const source = fs.readFileSync(new URL("../src/api/comic.ts", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } });
  const exports = {};
  new Function("require", "exports", outputText)(name => {
    if (name === "@/lib/constants") return { versionedAssetUrl };
    if (name === "./client") return { apiClient: { get: async (...args) => { requests.push(args); return { data: blob }; } } };
    throw new Error(`Unexpected dependency: ${name}`);
  }, exports);
  const single = await exports.downloadComicExport({ jobId: "job", artifacts: [{ url: "/api/comic/export-jobs/job/artifacts/episode-1.png" }] });
  assert.equal(single.blob, blob);
  assert.equal(single.fileName, "episode-1.png");
  assert.deepEqual(requests[0], ["/comic/export-jobs/job/artifacts/episode-1.png", { responseType: "blob" }]);
  const multiple = await exports.downloadComicExport({ jobId: "job", artifacts: [{ url: "slice-001.png" }, { url: "slice-002.png" }] });
  assert.equal(multiple.fileName, "comic-job.zip");
  assert.deepEqual(requests[1], ["/comic/export-jobs/job/archive", { responseType: "blob" }]);
  await assert.rejects(exports.downloadComicExport({ jobId: "job", artifacts: [] }), /no files/);
});

test("drama image revisions change the cache key and resolve desktop API URLs", () => {
  const base = "http://127.0.0.1:43123/api";
  const first = versionedAssetUrl("/api/drama/shot-images/shot/keyframe", 1, base);
  assert.equal(first, "http://127.0.0.1:43123/api/drama/shot-images/shot/keyframe?v=1");
  assert.notEqual(first, versionedAssetUrl("/api/drama/shot-images/shot/keyframe", 2, base));
  assert.equal(versionedAssetUrl("/api/drama/character-images/id/portrait", "2026-12-06T01:00:00Z", "/api"),
    "/api/drama/character-images/id/portrait?v=2026-12-06T01%3A00%3A00Z");
});


test("batch estimates retain provider and regeneration scope without URLSearchParams.size", async () => {
  const requests = [];
  const api = loadComicUrls("/api", { get: async url => {
    requests.push(url);
    return { data: { data: { targetPanels: 2, estimatedCentsCost: 8 } } };
  } });
  const original = Object.getOwnPropertyDescriptor(URLSearchParams.prototype, "size");
  Object.defineProperty(URLSearchParams.prototype, "size", { configurable: true, value: undefined });
  try {
    await api.estimateBatchCost("episode", "custom provider", false);
    await api.estimateBatchCost("episode", "openai");
    await api.estimateBatchCost("episode");
    assert.deepEqual(requests, [
      "/comic/episodes/episode/batch/estimate?provider=custom+provider&skipDone=false",
      "/comic/episodes/episode/batch/estimate?provider=openai",
      "/comic/episodes/episode/batch/estimate",
    ]);
  } finally {
    if (original) Object.defineProperty(URLSearchParams.prototype, "size", original);
    else delete URLSearchParams.prototype.size;
  }
});
