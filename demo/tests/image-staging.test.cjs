"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { test } = require("node:test");

test("Demo image stages existing and pnpm-hard-linked build outputs on Node 24", t => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "demo-image-staging-"));
  t.diagnostic("保留的镜像拷贝测试产物：" + scratch);
  const app = path.join(scratch, "app");
  const runtime = path.join(scratch, "runtime", "server");
  const generated = path.join(app, "server/node_modules/.prisma/client");
  const prisma = path.join(runtime, "node_modules/.prisma/client");
  const shared = path.join(app, "shared/dist");
  const deployedShared = path.join(runtime, "node_modules/@ai-novel/shared/dist");
  for (const location of [path.join(app, "server"), runtime]) {
    const packageDir = path.join(location, "node_modules/@prisma/client");
    fs.mkdirSync(packageDir, { recursive: true });
    fs.writeFileSync(path.join(packageDir, "package.json"), JSON.stringify({ name: "@prisma/client" }));
  }
  for (const dir of [generated, prisma, shared, deployedShared]) fs.mkdirSync(dir, { recursive: true });

  const expectations = [];
  for (const [source, target, linked, stale, missing] of [
    [shared, deployedShared, "index.d.ts.map", "index.js", "types/novel.js"],
    [generated, prisma, "default.js", "schema.prisma", "runtime/client.js"],
  ]) {
    fs.writeFileSync(path.join(source, linked), "current linked output");
    fs.linkSync(path.join(source, linked), path.join(target, linked));
    fs.writeFileSync(path.join(source, stale), "current output");
    fs.writeFileSync(path.join(target, stale), "stale deployed output");
    fs.mkdirSync(path.dirname(path.join(source, missing)), { recursive: true });
    fs.writeFileSync(path.join(source, missing), "new nested output");
    expectations.push([source, target, linked, stale, missing]);
  }

  // Execute the actual build-stage heredoc, not a second implementation of its copy policy.
  const dockerfile = fs.readFileSync(path.resolve(__dirname, "../../Dockerfile.demo"), "utf8");
  const script = dockerfile.match(/^RUN node <<'JS'\r?\n([\s\S]*?)^JS$/m)?.[1];
  assert.ok(script, "Dockerfile.demo must contain the build output staging script");
  const fixtureScript = script
    .replaceAll('"/app/server"', JSON.stringify(path.join(app, "server")))
    .replaceAll('"/app/shared/dist"', JSON.stringify(shared))
    .replaceAll('"/opt/runtime/server"', JSON.stringify(runtime));
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const result = spawnSync(process.execPath, ["-e", fixtureScript], { encoding: "utf8" });
    assert.equal(result.status, 0, result.error?.message ?? result.stderr);
    for (const [source, target, linked, stale, missing] of expectations) {
      for (const file of [linked, stale, missing]) {
        assert.equal(fs.readFileSync(path.join(target, file), "utf8"), fs.readFileSync(path.join(source, file), "utf8"));
      }
      assert.equal(fs.readFileSync(path.join(source, stale), "utf8"), "current output", "source output must remain intact");
      assert.equal(fs.statSync(path.join(source, linked)).ino, fs.statSync(path.join(target, linked)).ino);
    }
  }
});
