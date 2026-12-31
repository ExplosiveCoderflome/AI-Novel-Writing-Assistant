const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const express = require("express");

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "comic-path-safety-"));
const secretFile = path.join(tempDir, "secret.txt");
const imagesRoot = path.join(tempDir, "storage", "generated-images");
const exportDir = path.join(imagesRoot, "comic-exports", "job_valid_1");
fs.mkdirSync(exportDir, { recursive: true });
fs.writeFileSync(secretFile, "TOP_SECRET_DO_NOT_LEAK", "utf8");
fs.writeFileSync(path.join(exportDir, "episode-1.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47]));

process.env.AI_NOVEL_RUNTIME = "desktop";
process.env.AI_NOVEL_APP_DATA_DIR = tempDir;

const { comicExportService } = require("../dist/services/comic/ComicExportService");
const { isSafeComicId, isSafeComicFilename, resolveContainedPath } = require("../dist/services/comic/comicPathSafety");
const comicRouter = require("../dist/modules/comic/http/comicRoutes").default;
const { errorHandler } = require("../dist/middleware/errorHandler");

test.after(() => {
  fs.rmSync(tempDir, { recursive: true, force: true });
});

test("comicPathSafety rejects directory traversal ids and filenames while accepting safe identifiers", () => {
  assert.equal(isSafeComicId("job_valid_1"), true);
  assert.equal(isSafeComicId("cmy9vx90k0000o0es7a66lzbo"), true);
  for (const bad of ["..", "../..", "../../etc", "..\\..\\Windows", "a/b", "a\\b", ".hidden", "job..1", "job%2f1"]) {
    assert.equal(isSafeComicId(bad), false, `expected invalid jobId: ${bad}`);
  }

  assert.equal(isSafeComicFilename("episode-1.png"), true);
  assert.equal(isSafeComicFilename("slice-001.webp"), true);
  for (const bad of ["..", "../secret.txt", "..\\secret.txt", ".env", "a/b.png", "foo..bar.png"]) {
    assert.equal(isSafeComicFilename(bad), false, `expected invalid filename: ${bad}`);
  }

  assert.equal(resolveContainedPath(imagesRoot, "comic-exports", "../../secret.txt"), null);
  assert.equal(resolveContainedPath(imagesRoot, "comic-exports", "job_valid_1", "episode-1.png"), path.join(exportDir, "episode-1.png"));
});

test("comicExportService.getArtifactFile blocks jobId and filename path traversal attempts", async () => {
  const legit = await comicExportService.getArtifactFile("job_valid_1", "episode-1.png");
  assert.ok(legit && legit.ext === "png" && legit.buffer.length === 4);

  for (const [jobId, filename] of [
    ["../../..", "secret.txt"],
    ["..\\..\\..", "secret.txt"],
    ["../..", "secret.txt"],
    ["job_valid_1/../../../..", "secret.txt"],
    ["job_valid_1", "../../../secret.txt"],
    ["job_valid_1", "..\\..\\..\\secret.txt"],
  ]) {
    const result = await comicExportService.getArtifactFile(jobId, filename);
    assert.equal(result, null, `traversal (${jobId}, ${filename}) must return null`);
  }

  assert.equal(await comicExportService.openArtifactArchive("../../.."), null);
});

test("comic export HTTP endpoints reject jobId path traversal payloads with 400 and never leak host files", async (t) => {
  const app = express();
  app.use("/api/comic", comicRouter);
  app.use(errorHandler);
  const server = await new Promise((resolve) => {
    const srv = app.listen(0, "127.0.0.1", () => resolve(srv));
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  // Valid artifact still serves cleanly in non-demo runtime
  const ok = await fetch(`${baseUrl}/api/comic/export-jobs/job_valid_1/artifacts/episode-1.png`);
  assert.equal(ok.status, 200);

  // URL-encoded traversal in jobId or filename must be rejected and never expose secret.txt
  for (const route of [
    "/api/comic/export-jobs/..%2F..%2F../artifacts/secret.txt",
    "/api/comic/export-jobs/..%5C..%5C../artifacts/secret.txt",
    "/api/comic/export-jobs/job_valid_1/artifacts/..%2F..%2F..%2Fsecret.txt",
    "/api/comic/export-jobs/..%2F..%2F../archive",
  ]) {
    const res = await fetch(`${baseUrl}${route}`);
    const body = await res.text();
    assert.ok(res.status === 400 || res.status === 404, `expected 400/404 for ${route}, got ${res.status}`);
    assert.ok(!body.includes("TOP_SECRET_DO_NOT_LEAK"), `host file leaked via ${route}`);
  }
});
