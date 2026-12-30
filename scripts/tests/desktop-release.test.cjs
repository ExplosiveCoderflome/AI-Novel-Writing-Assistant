const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createRequire } = require("node:module");
const {
  readVersion, assertReleaseTag, runReleaseChecks, checkRevision, verifyUpload, assertPgLiveProof,
  releaseChecks, writeBuildManifest, assertBuildManifest, assertAllBuildManifests, assertSafeArtifactName,
  assertUpdateMetadataMatchesManifest,
} = require("../desktop-release/guard.cjs");
const { resolvePublishMode, normalizeBuildEnvironment } = require("../../desktop/scripts/run-electron-builder.cjs");
const { mergeMacLatestYml, collectUploadPlan, uploadAssets, publishDraft } = require("../desktop-release/publish-artifacts.cjs");
const { evaluatePreflightCandidate } = require("../desktop-release/reuse-verified-checks.cjs");
const { applyStagingPercentageToYaml, parseStagingPercentage, planRolloutAction, executePromote, executeHalt } = require("../desktop-release/rollout-control.cjs");

function fixture(t, version = "1.2.3") {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "anw-release-guard-test-"));
  fs.mkdirSync(path.join(directory, "desktop"));
  fs.writeFileSync(path.join(directory, "desktop/package.json"), JSON.stringify({ version }));
  fs.mkdirSync(path.join(directory, ".tmp"));
  fs.writeFileSync(path.join(directory, ".tmp/pg-live-gate.json"), JSON.stringify({ schema: 1, status: "passed", head: "tested-head", runId: "run", runAttempt: "1" }));
  fs.mkdirSync(path.join(directory, ".tmp/release-checks"));
  fs.writeFileSync(path.join(directory, ".tmp/release-checks/release-checks-run-1.json"), JSON.stringify({
    schema: 1, status: "passed", head: "tested-head", runId: "run", runAttempt: "1", desktopVersion: version,
    checks: releaseChecks,
  }));
  t.after(() => { assert.equal(path.dirname(directory), os.tmpdir()); fs.rmSync(directory, { recursive: true, force: true }); });
  return directory;
}
function gitFixture(overrides = {}) {
  return args => {
    const key = args.join(" ");
    if (key in overrides) return typeof overrides[key] === "function" ? overrides[key]() : overrides[key];
    if (key === "status --porcelain") return "";
    if (key.startsWith("rev-parse ")) return "tested-head";
    if (key.startsWith("merge-base ")) return "";
    throw new Error(`Unexpected git call: ${key}`);
  };
}
const ci = { GITHUB_ACTIONS: "true", GITHUB_REF_TYPE: "tag", GITHUB_REF_NAME: "v1.2.3", GITHUB_REF: "refs/tags/v1.2.3", GITHUB_RUN_ID: "run", GITHUB_RUN_ATTEMPT: "1" };

test("release version is stable and the only allowed tag is the exact package version", t => {
  assert.equal(readVersion(fixture(t)), "1.2.3");
  assertReleaseTag("v1.2.3", "1.2.3");
  for (const version of ["desktop-1.2.3", "1.2.3-r1", "01.2.3", "", null]) assert.throws(() => readVersion(fixture(t, version)), /stable/);
  for (const tag of ["v1.2.4", "desktop-v1.2.3", "main", "beta", "v1.2.3-r1", undefined]) assert.throws(() => assertReleaseTag(tag, "1.2.3"), /must be v1.2.3/);
});

test("a failed check stops the release sequence and all test writes use isolated storage", t => {
  const calls = [];
  assert.throws(() => runReleaseChecks(fixture(t), { env: { DATABASE_URL: "file:/production.db", AI_NOVEL_APP_DATA_DIR: "/production", AI_NOVEL_ACCESS_TOKEN: "production-secret" },
    run: (args, options) => { calls.push({ args, options }); if (args[0] === "test:all") throw new Error("failing test"); },
  }), /Release checks failed.*test:all/);
  assert.equal(calls.length, 3);
  for (const { options } of calls) {
    assert.equal(options.env.NODE_ENV, "test");
    assert.equal(options.env.AI_NOVEL_DATABASE_MODE, "sqlite");
    assert.equal(options.env.AI_NOVEL_ACCESS_TOKEN, "");
    assert.notEqual(options.env.DATABASE_URL, "file:/production.db");
    assert.match(options.env.DATABASE_URL, /anw-release-check-/);
    assert.match(options.env.AI_NOVEL_APP_DATA_DIR, /anw-release-check-/);
    const database = path.resolve(options.env.DATABASE_URL.slice("file:".length));
    assert.equal(database, path.join(path.dirname(options.env.AI_NOVEL_APP_DATA_DIR), "tests.sqlite"));
    assert.equal(fs.statSync(database).size, 0);
  }
});

test("successful checks include typecheck, all server/client tests, quality and desktop/script contracts", t => {
  const calls = [];
  runReleaseChecks(fixture(t), { env: {}, run: args => calls.push(args.join(" ")) });
  assert.deepEqual(calls, [
    "typecheck",
    "--filter @ai-novel/server prisma:deploy",
    "test:all",
    "--filter @ai-novel/server test:quality",
    "--filter @ai-novel/desktop build",
    "test:release-guards",
    "test:pg-live",
  ]);
});

test("CI portable release checks do not require PG proof while checkRevision still does", t => {
  const root = fixture(t);
  const calls = [];
  runReleaseChecks(root, { env: { GITHUB_ACTIONS: "true" }, run: args => calls.push(args.join(" ")) });
  assert.deepEqual(calls, [
    "typecheck",
    "--filter @ai-novel/server prisma:deploy",
    "test:all",
    "--filter @ai-novel/server test:quality",
    "--filter @ai-novel/desktop build",
    "test:release-guards",
  ]);
  assert.equal(calls.includes("test:pg-live"), false);
  fs.unlinkSync(path.join(root, ".tmp/pg-live-gate.json"));
  assert.throws(() => checkRevision(root, {
    env: { GITHUB_ACTIONS: "true", GITHUB_RUN_ID: "run", GITHUB_RUN_ATTEMPT: "1" },
    git: gitFixture(),
    runChecks: () => {},
  }), /PG live gate/);
});

test("a dirty tree never runs checks and an edited or replaced tested revision is rejected", t => {
  const root = fixture(t);
  let checked = false;
  assert.throws(() => checkRevision(root, { git: gitFixture({ "status --porcelain": " M file" }), runChecks: () => { checked = true; } }), /clean/);
  assert.equal(checked, false);
  let head = "old";
  assert.throws(() => checkRevision(root, { git: gitFixture({ "rev-parse HEAD": () => head }), runChecks: () => { head = "new"; } }), /tested revision changed/);
  assert.throws(() => checkRevision(root, { git: gitFixture(), runChecks: () => { fs.writeFileSync(path.join(root, "desktop/package.json"), '{"version":"1.2.4"}'); } }), /tested revision changed/);
});

test("mismatched tags and branch workflow dispatch cannot reach upload checks", t => {
  const root = fixture(t);
  for (const env of [{ ...ci, GITHUB_REF_NAME: "v1.2.4" }, { ...ci, GITHUB_REF_NAME: "desktop-v1.2.3" }, { ...ci, GITHUB_REF_TYPE: "branch", GITHUB_REF_NAME: "main", GITHUB_REF: "refs/heads/main" }]) {
    let checks = 0;
    assert.throws(() => verifyUpload(root, { env, git: gitFixture(), runChecks: () => { checks++; } }));
    assert.equal(checks, 0);
  }
});

test("the release tag must point to HEAD and its commit must belong to main", t => {
  const root = fixture(t);
  assert.throws(() => verifyUpload(root, { env: ci, git: gitFixture({ "rev-parse refs/tags/v1.2.3^{commit}": "other-head" }), runChecks: () => {} }), /current release commit/);
  assert.throws(() => verifyUpload(root, { env: ci, git: gitFixture({ "merge-base --is-ancestor HEAD refs/remotes/origin/main": () => { throw new Error("not main"); } }), runChecks: () => {} }), /contained in main/);
});

test("an upload uses only the same clean passing CI artifact", t => {
  const root = fixture(t);
  let head = "tested-head";
  const git = gitFixture({
    "rev-parse HEAD": () => head,
    "rev-parse refs/tags/v1.2.3^{commit}": () => head,
  });
  assert.equal(verifyUpload(root, { env: ci, git, runChecks: () => { throw new Error("must not run portable checks"); } }), "v1.2.3");
  let checks = 0;
  const runChecks = () => { checks++; };
  assert.equal(verifyUpload(root, { env: ci, git, runChecks }), "v1.2.3");
  assert.equal(verifyUpload(root, { env: ci, git, runChecks }), "v1.2.3");
  assert.equal(checks, 0);
  assert.equal(verifyUpload(root, { env: ci, git, runChecks, forceTests: true }), "v1.2.3");
  assert.equal(checks, 0);
  const failChecks = () => { throw new Error("rerun failed"); };
  assert.equal(verifyUpload(root, { env: ci, git, runChecks: failChecks, forceTests: true }), "v1.2.3");
  assert.equal(verifyUpload(root, { env: ci, git, runChecks: failChecks }), "v1.2.3");
  head = "new-head";
  fs.writeFileSync(path.join(root, ".tmp/pg-live-gate.json"), JSON.stringify({ schema: 1, status: "passed", head, runId: "run", runAttempt: "1" }));
  fs.writeFileSync(path.join(root, ".tmp/release-checks/release-checks-run-1.json"), JSON.stringify({
    schema: 1, status: "passed", head, runId: "run", runAttempt: "1", desktopVersion: "1.2.3",
    checks: releaseChecks,
  }));
  assert.equal(verifyUpload(root, { env: ci, git, runChecks }), "v1.2.3");
  assert.equal(checks, 0);
  assert.throws(() => checkRevision(root, { git: gitFixture({ "status --porcelain": " M file" }), runChecks }), /clean/);
  assert.equal(checks, 0);
});

test("local uploads require the matching tag to be pushed before contacting the publisher", t => {
  const root = fixture(t);
  const remoteCall = "ls-remote --tags origin refs/tags/v1.2.3 refs/tags/v1.2.3^{}";
  assert.throws(() => verifyUpload(root, { env: {}, git: gitFixture({ [remoteCall]: "" }), runChecks: () => {} }), /before uploading/);
  assert.equal(verifyUpload(root, { env: {}, git: gitFixture({ [remoteCall]: "annotation\trefs/tags/v1.2.3\ntested-head\trefs/tags/v1.2.3^{}" }), runChecks: () => {} }), "v1.2.3");
});

test("all supported publish flag spellings share the guard and ambiguous flags are rejected", () => {
  for (const args of [["--publish", "always"], ["--publish=always"], ["-p", "always"]]) {
    assert.equal(resolvePublishMode(args), "always");
    assert.throws(() => normalizeBuildEnvironment({}, args), /no GH_TOKEN/);
  }
  assert.equal(resolvePublishMode(["--dir", "--win"]), undefined);
  assert.equal(resolvePublishMode(["--publish=never"]), "never");
  assert.throws(() => resolvePublishMode(["--publish", "never", "-p", "always"]), /exactly one/);
});

test("workflow publishes only on pushed version tags and manual dispatch is verification only", () => {
  const repoRoot = path.resolve(__dirname, "../..");
  const req = createRequire(require.resolve("electron-builder/package.json", { paths: [path.join(repoRoot, "desktop")] }));
  const workflow = req("js-yaml").load(fs.readFileSync(path.join(repoRoot, ".github/workflows/desktop-release.yml"), "utf8"));
  assert.deepEqual(workflow.on.push.tags, ["v*"]);
  assert.equal(workflow.permissions.contents, "read");
  assert.equal(workflow.jobs["release-checks"].needs, undefined);
  assert.ok(!workflow.jobs["release-checks"].steps.some(step => step.uses?.startsWith("actions/download-artifact")));
  for (const name of ["build-windows", "build-mac", "build-linux"]) {
    assert.match(workflow.jobs[name].if, /event_name == 'push'/);
    assert.match(workflow.jobs[name].if, /ref_type == 'tag'/);
    assert.equal(workflow.jobs[name].permissions?.contents, "read");
    assert.ok(workflow.jobs[name].steps.some(step => step.run?.includes("--publish never")));
    assert.ok(!workflow.jobs[name].steps.some(step => /\bGH_TOKEN\b/.test(JSON.stringify(step)) && step.run?.includes("publish always")));
    assert.ok(!Object.keys(workflow.jobs[name].env || {}).includes("GH_TOKEN"));
  }
  const publish = workflow.jobs["publish-release"];
  assert.deepEqual(publish.needs, ["pg-live-gate", "release-checks", "build-source", "build-windows", "build-mac", "build-linux"]);
  assert.equal(publish.permissions.contents, "write");
  assert.ok(publish.steps.some(step => step.run === "node scripts/desktop-release/publish-artifacts.cjs"));
  assert.ok(!publish.steps.some(step => step.run?.includes("stage:desktop")));
  assert.ok(!publish.steps.some(step => step.run?.includes("run-electron-builder")));
  assert.ok(!publish.steps.some(step => step.run?.includes("publish:desktop:release")));
  assert.match(workflow.jobs["verify-only"].if, /workflow_dispatch/);
  assert.ok(!workflow.jobs["verify-only"].steps.some(step => step.run?.includes("--publish always")));
  assert.deepEqual(workflow.jobs["verify-only"].needs, ["pg-live-gate", "preflight-tests", "build-windows", "build-mac", "build-linux"]);
  assert.match(publish.if, /needs.pg-live-gate.result == 'success'/);
  assert.match(publish.if, /needs.release-checks.result == 'success'/);
  assert.match(publish.if, /needs.build-source.outputs.reuse == 'true'/);
  assert.equal(publish.steps.filter(step => step.with?.["run-id"] === "${{ needs.build-source.outputs.id }}").length, 4);
  assert.deepEqual(workflow.jobs["preflight-tests"].strategy.matrix.suite, Object.keys(require("../desktop-release/candidate.cjs").suites));
  assert.equal(workflow.jobs["preflight-tests"].needs, undefined);
});

test("PG gate proof rejects missing, stale, failed and other-run evidence", t => {
  const root = fixture(t);
  assertPgLiveProof(root, ci, "tested-head");
  for (const [env, head] of [[ci, "other"], [{ ...ci, GITHUB_RUN_ID: "other" }, "tested-head"], [{ ...ci, GITHUB_RUN_ATTEMPT: "2" }, "tested-head"]]) {
    assert.throws(() => assertPgLiveProof(root, env, head), /PG live gate/);
  }
  fs.writeFileSync(path.join(root, ".tmp/pg-live-gate.json"), '{"status":"failed"}');
  assert.throws(() => assertPgLiveProof(root, ci, "tested-head"), /PG live gate/);
  fs.unlinkSync(path.join(root, ".tmp/pg-live-gate.json"));
  assert.throws(() => verifyUpload(root, { env: ci, git: gitFixture(), runChecks: () => {} }), /PG live gate/);
});

test("trusted release checks reject missing, stale, failed, incomplete, and mismatched artifacts", t => {
  const root = fixture(t);
  const artifact = path.join(root, ".tmp/release-checks/release-checks-run-1.json");
  const valid = JSON.parse(fs.readFileSync(artifact, "utf8"));
  for (const mutation of [
    value => ({ ...value, head: "other" }),
    value => ({ ...value, runId: "other" }),
    value => ({ ...value, runAttempt: "2" }),
    value => ({ ...value, desktopVersion: "1.2.4" }),
    value => ({ ...value, status: "failed" }),
    value => ({ ...value, checks: value.checks.slice(0, -1) }),
  ]) {
    fs.writeFileSync(artifact, JSON.stringify(mutation(valid)));
    assert.throws(() => verifyUpload(root, { env: ci, git: gitFixture(), runChecks: () => {} }), /Trusted release checks artifact/);
  }
  fs.unlinkSync(artifact);
  assert.throws(() => verifyUpload(root, { env: ci, git: gitFixture(), runChecks: () => {} }), /artifact is missing/);
});

test("PG suite fails without explicit configuration without touching the release proof", t => {
  const { spawnSync } = require("node:child_process");
  const env = { ...process.env };
  delete env.PG_ADMIN_URL;
  const repoRoot = path.resolve(__dirname, "../..");
  const defaultProof = path.join(repoRoot, ".tmp/pg-live-gate.json");
  const before = fs.existsSync(defaultProof)
    ? { bytes: fs.readFileSync(defaultProof), mtimeMs: fs.statSync(defaultProof).mtimeMs }
    : null;
  const isolatedDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "anw-pg-proof-negative-"));
  t.after(() => { assert.equal(path.dirname(isolatedDirectory), os.tmpdir()); fs.rmSync(isolatedDirectory, { recursive: true, force: true }); });
  env.PG_LIVE_PROOF_PATH = path.join(isolatedDirectory, "pg-live-gate.json");
  const result = spawnSync(process.execPath, [path.resolve(__dirname, "../acceptance/pg-cloud-harness.cjs")], { env, encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /PG_ADMIN_URL is required/);
  assert.equal(fs.existsSync(defaultProof), before !== null);
  if (before) {
    assert.deepEqual(fs.readFileSync(defaultProof), before.bytes);
    assert.equal(fs.statSync(defaultProof).mtimeMs, before.mtimeMs);
  }
  const { selectTestFiles } = require("../../server/scripts/run-tests.cjs");
  for (const mode of ["fast", "integration", "all"]) assert.ok(!selectTestFiles(mode).some(file => file.endsWith("pgCloudAcceptance.harness.test.js")));
  assert.deepEqual(selectTestFiles("pg-live").map(file => path.basename(file)), ["pgCloudAcceptance.harness.test.js"]);
});

test("every desktop workflow requires provisioned PG and fail-closed upload proofs", () => {
  const root = path.resolve(__dirname, "../..");
  const req = createRequire(require.resolve("electron-builder/package.json", { paths: [path.join(root, "desktop")] }));
  const load = name => req("js-yaml").load(fs.readFileSync(path.join(root, `.github/workflows/${name}.yml`), "utf8"));
  const gate = load("pg-live-gate").jobs["pg-live"];
  assert.equal(gate["runs-on"], "ubuntu-latest");
  assert.equal(gate.services.postgres.image, "postgres:17");
  assert.ok(!gate.if);
  assert.ok(!gate["continue-on-error"]);
  assert.ok(gate.steps.some(step => step.run === "pnpm test:pg-live" && step.env.PG_ADMIN_URL));
  const upload = gate.steps.find(step => step.uses?.startsWith("actions/upload-artifact"));
  assert.equal(upload.with.path, ".tmp/pg-live-gate.json");
  assert.equal(upload.with["if-no-files-found"], "error");
  assert.match(upload.with.name, /github.run_id/);
  assert.match(upload.with.name, /github.run_attempt/);

  const release = load("desktop-release");
  assert.equal(release.jobs["pg-live-gate"].uses, "./.github/workflows/pg-live-gate.yml");
  assert.equal(release.jobs["release-checks"].needs, undefined);
  const releaseUpload = release.jobs["release-checks"].steps.find(step => step.uses?.startsWith("actions/upload-artifact"));
  assert.match(releaseUpload.with.name, /github.run_id/);
  assert.match(releaseUpload.with.name, /github.run_attempt/);
  assert.match(releaseUpload.with.path, /release-checks-/);
  const publish = release.jobs["publish-release"];
  assert.ok(publish.needs.includes("pg-live-gate"));
  assert.ok(publish.needs.includes("release-checks"));
  assert.ok(publish.steps.some(step => step.uses?.startsWith("actions/download-artifact") && step.with.name === upload.with.name));
  assert.ok(publish.steps.some(step => step.uses?.startsWith("actions/download-artifact") && step.with.name === releaseUpload.with.name));
  assert.ok(publish.steps.some(step => step.run === "node scripts/desktop-release/publish-artifacts.cjs"));
  assert.ok(!publish.steps.some(step => step.run === "pnpm typecheck"));
  assert.ok(release.jobs["verify-only"].needs.includes("pg-live-gate"));
  assert.ok(release.jobs["verify-only"].steps.some(step => step.uses?.startsWith("actions/download-artifact") && step.with.name === upload.with.name));

  const beta = load("desktop-beta-release");
  assert.equal(beta.jobs["pg-live-gate"].uses, "./.github/workflows/pg-live-gate.yml");
  assert.equal(beta.jobs["release-checks"].needs, undefined);
  assert.deepEqual(beta.jobs["publish-beta"].needs, ["pg-live-gate", "release-checks"]);
  assert.ok(beta.jobs["publish-beta"].steps.some(step => step.run === "node scripts/desktop-release/verify-proof.cjs"));
});

function writeUpdateYml(distDir, version, updateFile, packageName) {
  const packagePath = path.join(distDir, packageName);
  const size = fs.statSync(packagePath).size;
  const sha512 = require("node:crypto").createHash("sha512").update(fs.readFileSync(packagePath)).digest("base64");
  fs.writeFileSync(path.join(distDir, updateFile), [
    `version: ${version}`,
    "files:",
    `  - url: ${packageName}`,
    `    sha512: ${sha512}`,
    `    size: ${size}`,
    `path: ${packageName}`,
    `sha512: ${sha512}`,
    "releaseDate: '2026-01-01T00:00:00.000Z'",
    "",
  ].join("\n"));
}

function writeFakeBuildTree(root, version = "1.2.3") {
  const buildsRoot = path.join(root, ".tmp", "desktop-builds");
  const filesByPlatform = {
    "win-x64": {
      packages: [
        `Biz-Novel-Studio-${version}-setup-x64.exe`,
        `Biz-Novel-Studio-${version}-setup-x64.exe.blockmap`,
        `Biz-Novel-Studio-${version}-portable-x64.exe`,
      ],
      updateFile: "latest.yml",
      updatePackage: `Biz-Novel-Studio-${version}-setup-x64.exe`,
    },
    "mac-x64": {
      packages: [
        `Biz-Novel-Studio-${version}-mac-x64.dmg`,
        `Biz-Novel-Studio-${version}-mac-x64.dmg.blockmap`,
      ],
      updateFile: "latest-mac.yml",
      updatePackage: `Biz-Novel-Studio-${version}-mac-x64.dmg`,
    },
    "mac-arm64": {
      packages: [
        `Biz-Novel-Studio-${version}-mac-arm64.dmg`,
        `Biz-Novel-Studio-${version}-mac-arm64.dmg.blockmap`,
      ],
      updateFile: "latest-mac.yml",
      updatePackage: `Biz-Novel-Studio-${version}-mac-arm64.dmg`,
    },
    "linux-x64": {
      packages: [`Biz-Novel-Studio-${version}-linux-x86_64.AppImage`],
      updateFile: "latest-linux.yml",
      updatePackage: `Biz-Novel-Studio-${version}-linux-x86_64.AppImage`,
    },
  };
  for (const [platformKey, spec] of Object.entries(filesByPlatform)) {
    const distDir = path.join(buildsRoot, platformKey);
    fs.mkdirSync(distDir, { recursive: true });
    for (const name of spec.packages) {
      fs.writeFileSync(path.join(distDir, name), `${platformKey}:${name}:payload`);
    }
    writeUpdateYml(distDir, version, spec.updateFile, spec.updatePackage);
    writeBuildManifest(root, {
      env: { GITHUB_RUN_ID: "run", GITHUB_RUN_ATTEMPT: "1" },
      git: () => "tested-head",
      platformKey,
      distDir,
    });
  }
  return buildsRoot;
}

test("build manifest negative matrix rejects identity, digest, update-file and path failures", t => {
  const root = fixture(t);
  const buildsRoot = writeFakeBuildTree(root);
  assert.equal(Object.keys(assertAllBuildManifests(root, ci, "tested-head", "1.2.3", buildsRoot)).length, 4);

  const winDir = path.join(buildsRoot, "win-x64");
  const manifestPath = path.join(winDir, "build-manifest.json");
  const valid = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const setup = path.join(winDir, "Biz-Novel-Studio-1.2.3-setup-x64.exe");
  const originalSetup = fs.readFileSync(setup);

  for (const mutation of [
    value => ({ ...value, head: "other" }),
    value => ({ ...value, runId: "other" }),
    value => ({ ...value, runAttempt: "2" }),
    value => ({ ...value, desktopVersion: "9.9.9" }),
    value => ({ ...value, os: "linux" }),
    value => ({ ...value, arch: "arm64" }),
    value => ({ ...value, status: "failed" }),
  ]) {
    fs.writeFileSync(manifestPath, JSON.stringify(mutation(valid)));
    assert.throws(() => assertBuildManifest(root, ci, "tested-head", "1.2.3", "win-x64", winDir), /build manifest/);
  }
  fs.writeFileSync(manifestPath, JSON.stringify(valid));

  fs.writeFileSync(setup, "tampered");
  assert.throws(() => assertBuildManifest(root, ci, "tested-head", "1.2.3", "win-x64", winDir), /digest mismatch/);
  fs.writeFileSync(setup, originalSetup);

  fs.writeFileSync(path.join(winDir, "latest.yml"), "version: 1.2.3\nfiles: []\n");
  assert.throws(() => assertBuildManifest(root, ci, "tested-head", "1.2.3", "win-x64", winDir), /Update metadata|digest mismatch|missing package/);
  writeUpdateYml(winDir, "1.2.3", "latest.yml", "Biz-Novel-Studio-1.2.3-setup-x64.exe");
  const mismatched = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const ymlEntry = mismatched.files.find((file) => file.name === "latest.yml");
  const ymlStat = fs.statSync(path.join(winDir, "latest.yml"));
  ymlEntry.size = ymlStat.size;
  ymlEntry.sha256 = require("node:crypto").createHash("sha256").update(fs.readFileSync(path.join(winDir, "latest.yml"))).digest("hex");
  ymlEntry.sha512 = require("node:crypto").createHash("sha512").update(fs.readFileSync(path.join(winDir, "latest.yml"))).digest("base64");
  const setupEntry = mismatched.files.find((file) => file.name.endsWith("-setup-x64.exe"));
  fs.writeFileSync(path.join(winDir, "latest.yml"), [
    "version: 1.2.3",
    "files:",
    `  - url: ${setupEntry.name}`,
    "    sha512: intentionally-wrong",
    `    size: ${setupEntry.size}`,
    `path: ${setupEntry.name}`,
    "sha512: intentionally-wrong",
    "",
  ].join("\n"));
  ymlEntry.size = fs.statSync(path.join(winDir, "latest.yml")).size;
  ymlEntry.sha256 = require("node:crypto").createHash("sha256").update(fs.readFileSync(path.join(winDir, "latest.yml"))).digest("hex");
  ymlEntry.sha512 = require("node:crypto").createHash("sha512").update(fs.readFileSync(path.join(winDir, "latest.yml"))).digest("base64");
  fs.writeFileSync(manifestPath, JSON.stringify(mismatched));
  assert.throws(() => assertUpdateMetadataMatchesManifest(winDir, mismatched), /Update metadata digest mismatch/);
  assert.throws(() => assertBuildManifest(root, ci, "tested-head", "1.2.3", "win-x64", winDir), /Update metadata digest mismatch/);
  writeUpdateYml(winDir, "1.2.3", "latest.yml", "Biz-Novel-Studio-1.2.3-setup-x64.exe");
  writeBuildManifest(root, {
    env: { GITHUB_RUN_ID: "run", GITHUB_RUN_ATTEMPT: "1" },
    git: () => "tested-head",
    platformKey: "win-x64",
    distDir: winDir,
  });
  assertBuildManifest(root, ci, "tested-head", "1.2.3", "win-x64", winDir);

  fs.unlinkSync(path.join(winDir, "latest.yml"));
  assert.throws(() => writeBuildManifest(root, {
    env: { GITHUB_RUN_ID: "run", GITHUB_RUN_ATTEMPT: "1" },
    git: () => "tested-head",
    platformKey: "win-x64",
    distDir: winDir,
  }), /Missing update metadata/);
  writeUpdateYml(winDir, "1.2.3", "latest.yml", "Biz-Novel-Studio-1.2.3-setup-x64.exe");
  writeBuildManifest(root, {
    env: { GITHUB_RUN_ID: "run", GITHUB_RUN_ATTEMPT: "1" },
    git: () => "tested-head",
    platformKey: "win-x64",
    distDir: winDir,
  });

  assert.throws(() => assertSafeArtifactName("../escape.exe"), /unsafe/);
  assert.throws(() => assertSafeArtifactName("sub/dir.exe"), /unsafe/);
  const mutated = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  mutated.files.push({ name: "link-setup.exe", size: 1, sha256: "x", sha512: "y" });
  fs.writeFileSync(manifestPath, JSON.stringify(mutated));
  assert.throws(() => assertBuildManifest(root, ci, "tested-head", "1.2.3", "win-x64", winDir), /unexpected file/);

  // Keep the expected entry count and suffix so the check reaches the filesystem.
  mutated.files.pop();
  const linkedSetup = "link-setup-x64.exe";
  const linkPath = path.join(winDir, linkedSetup);
  try {
    fs.symlinkSync(setup, linkPath);
  } catch (error) {
    if (process.platform !== "win32" || error.code !== "EPERM") throw error;
    // Windows without file symlink privileges still supports real directory junctions.
    const target = path.join(root, "junction-target");
    fs.mkdirSync(target);
    fs.symlinkSync(target, linkPath, "junction");
  }
  assert.ok(fs.lstatSync(linkPath).isSymbolicLink());
  mutated.files.find(file => file.name === path.basename(setup)).name = linkedSetup;
  fs.writeFileSync(manifestPath, JSON.stringify(mutated));
  assert.throws(() => assertBuildManifest(root, ci, "tested-head", "1.2.3", "win-x64", winDir), /must be a regular file/);
});

test("publish artifact planner merges both mac arches, packages before metadata, and never rebuilds", t => {
  const root = fixture(t);
  const buildsRoot = writeFakeBuildTree(root);
  const manifests = assertAllBuildManifests(root, ci, "tested-head", "1.2.3", buildsRoot);
  const plan = collectUploadPlan(buildsRoot, manifests);
  assert.ok(plan.some((item) => item.name === "latest-mac.yml" && item.platformKey === "mac-merged"));
  assert.equal(plan.filter((item) => item.name === "latest-mac.yml").length, 1);
  const firstMetadataIndex = plan.findIndex((item) => item.name.endsWith(".yml"));
  assert.ok(firstMetadataIndex > 0);
  assert.ok(plan.slice(0, firstMetadataIndex).every((item) => !item.name.endsWith(".yml")));
  assert.ok(plan.slice(firstMetadataIndex).every((item) => item.name.endsWith(".yml")));
  const merged = fs.readFileSync(plan.find(item => item.name === "latest-mac.yml").source, "utf8");
  assert.match(merged, /mac-x64\.dmg/);
  assert.match(merged, /mac-arm64\.dmg/);
  assert.equal(plan.some((item) => item.source.includes("electron-builder")), false);

  const both = mergeMacLatestYml(
    path.join(buildsRoot, "mac-x64"),
    path.join(buildsRoot, "mac-arm64"),
    manifests,
  );
  assert.match(both, /mac-x64\.dmg/);
  assert.match(both, /mac-arm64\.dmg/);

  const armManifest = JSON.parse(JSON.stringify(manifests["mac-arm64"]));
  armManifest.files = armManifest.files.map((file) => (
    file.name.endsWith(".dmg") ? { ...file, sha512: "tampered-sha512" } : file
  ));
  assert.throws(() => mergeMacLatestYml(
    path.join(buildsRoot, "mac-x64"),
    path.join(buildsRoot, "mac-arm64"),
    { ...manifests, "mac-arm64": armManifest },
  ), /digest mismatch/);
});

test("local trigger/check keep PG gate and Windows probe remains outside removed quality step", () => {
  const root = path.resolve(__dirname, "../..");
  const trigger = fs.readFileSync(path.join(root, "scripts/trigger-desktop-release.cjs"), "utf8");
  const check = fs.readFileSync(path.join(root, "scripts/desktop-release/check.cjs"), "utf8");
  assert.match(trigger, /checkRevision/);
  assert.match(check, /checkRevision/);
  const req = createRequire(require.resolve("electron-builder/package.json", { paths: [path.join(root, "desktop")] }));
  const release = req("js-yaml").load(fs.readFileSync(path.join(root, ".github/workflows/desktop-release.yml"), "utf8"));
  const verifyOnly = release.jobs["verify-only"];
  assert.ok(verifyOnly.needs.includes("pg-live-gate"));
  assert.equal(verifyOnly["runs-on"], "ubuntu-latest");
  const packageCheck = release.jobs["build-windows"];
  assert.equal(packageCheck["runs-on"], "windows-2022");
  assert.match(packageCheck.if, /workflow_dispatch/);
  assert.ok(packageCheck.steps.some(step => step.run?.includes("--win --x64 --publish never")));
  assert.ok(packageCheck.steps.some(step => step.run === "node desktop/scripts/verify-desktop-package.cjs"));
  assert.ok(verifyOnly.steps.some(step => step.run === "node scripts/desktop-release/candidate.cjs verify"));
  assert.ok(!verifyOnly.steps.some(step => step.run?.includes("--publish always")));
  const win = release.jobs["build-windows"];
  const winSteps = win.steps.map(step => step.run || step.uses || step.name).join("\n");
  assert.match(winSteps, /run-electron-builder\.cjs --win --x64 --publish never/);
  assert.match(winSteps, /write-build-manifest\.cjs/);
  assert.ok(winSteps.indexOf("run-electron-builder.cjs --win") < winSteps.indexOf("write-build-manifest.cjs"));
  assert.ok(!winSteps.includes("test:quality"));
  assert.ok(release.jobs["release-checks"].steps.some(step => step.run === "node scripts/desktop-release/run.cjs"));
  assert.ok(releaseChecks.includes("pnpm --filter @ai-novel/server test:quality"));
  for (const name of ["build-windows", "build-mac", "build-linux"]) {
    assert.ok(release.jobs[name].steps.some(step => step.run === "pnpm stage:desktop"));
    assert.ok(!release.jobs[name].steps.some(step => step.uses?.startsWith("actions/download-artifact")));
  }
  const winProbe = req("js-yaml").load(fs.readFileSync(path.join(root, ".github/workflows/windows-publish-path-verify.yml"), "utf8"));
  assert.ok(winProbe.jobs["windows-publish-path"].steps.some(step => (
    step.run === "node scripts/desktop-release/probe-win-pnpm-spawn.cjs"
  )));
});

test("non-publish desktop pack verify builds three platforms without Release upload", () => {
  const root = path.resolve(__dirname, "../..");
  const req = createRequire(require.resolve("electron-builder/package.json", { paths: [path.join(root, "desktop")] }));
  const pack = req("js-yaml").load(fs.readFileSync(path.join(root, ".github/workflows/desktop-pack-verify.yml"), "utf8"));
  assert.equal(pack.permissions.contents, "read");
  assert.doesNotMatch(JSON.stringify(pack.jobs), /\bsecrets\b/);
  const macSteps = pack.jobs["pack-mac"].steps;
  const dmg = macSteps.findIndex(step => step.run?.includes("--mac dmg"));
  assert.ok(dmg >= 0);
  assert.equal(macSteps[dmg].env?.CSC_FOR_PULL_REQUEST, "true");
  assert.ok(macSteps.findIndex(step => step.run?.includes("verify-mac-signature.cjs")) > dmg);
  assert.ok(!pack.on.workflow_dispatch);
  for (const name of ["pack-windows", "pack-mac", "pack-linux", "verify-pack-contracts"]) {
    assert.equal(pack.jobs[name].permissions?.contents, "read");
    assert.ok(!Object.keys(pack.jobs[name].env || {}).includes("GH_TOKEN"));
    assert.ok(!pack.jobs[name].steps?.some(step => step.run?.includes("--publish always")));
    assert.ok(!pack.jobs[name].steps?.some(step => step.run?.includes("publish-artifacts.cjs")));
  }
  assert.ok(pack.jobs["pack-windows"].steps.some(step => step.run?.includes("--win --x64 --publish never")));
  assert.ok(pack.jobs["pack-windows"].steps.some(step => step.run === "node desktop/scripts/verify-desktop-package.cjs"));
  assert.ok(pack.jobs["pack-windows"].steps.some(step => step.run?.includes("write-build-manifest.cjs --platform win-x64")));
  assert.deepEqual(pack.jobs["pack-mac"].strategy.matrix.arch, ["x64", "arm64"]);
  assert.ok(pack.jobs["pack-mac"].steps.some(step => step.run?.includes("--mac dmg --${{ matrix.arch }} --publish never")));
  assert.ok(pack.jobs["pack-linux"].steps.some(step => step.run?.includes("--linux AppImage --x64 --publish never")));
  assert.deepEqual(pack.jobs["verify-pack-contracts"].needs, ["pack-windows", "pack-mac", "pack-linux"]);
  assert.ok(pack.jobs["verify-pack-contracts"].steps.some(step => (
    step.run === "node scripts/desktop-release/verify-pack-artifacts.cjs --builds-root .tmp/desktop-builds"
  )));
  assert.ok(pack.jobs["verify-pack-contracts"].steps.some(step => (
    step.run === "node --test scripts/tests/desktop-release.test.cjs"
  )));
  const verifySource = fs.readFileSync(path.join(root, "scripts/desktop-release/verify-pack-artifacts.cjs"), "utf8");
  assert.match(verifySource, /assertAllBuildManifests/);
  assert.match(verifySource, /collectUploadPlan/);
  assert.match(verifySource, /AI_NOVEL_PACK_VERIFY_ALLOW_UPLOAD/);
  assert.ok(!verifySource.includes("gh release"));
  assert.ok(!verifySource.includes("publish always"));
});

test("release and pack workflows enforce real packaged desktop launch smoke before manifests", () => {
  const root = path.resolve(__dirname, "../..");
  const req = createRequire(require.resolve("electron-builder/package.json", { paths: [path.join(root, "desktop")] }));
  const load = name => req("js-yaml").load(fs.readFileSync(path.join(root, `.github/workflows/${name}.yml`), "utf8"));

  const release = load("desktop-release");
  assert.ok(release.jobs["build-windows"].steps.some(step => step.run === "node --test desktop/tests/*.test.cjs"));
  assert.ok(release.jobs["build-windows"].steps.some(step => step.run?.includes("verify-desktop-launch.cjs --platform win-x64")));
  assert.ok(release.jobs["build-mac"].steps.some(step => !step.if && step.run?.includes("verify-desktop-launch.cjs --platform mac-${{ matrix.arch }}")));
  assert.ok(release.jobs["build-linux"].steps.some(step => step.run?.includes("verify-desktop-launch.cjs --platform linux-x64")));
  assert.ok(release.jobs["build-windows"].steps.some(step => step.run?.includes("verify-desktop-launch.cjs --platform win-x64")));
  assert.match(release.jobs["build-mac"].if, /workflow_dispatch/);

  const pack = load("desktop-pack-verify");
  assert.ok(pack.jobs["pack-windows"].steps.some(step => step.run === "node --test desktop/tests/*.test.cjs"));
  assert.ok(pack.jobs["pack-windows"].steps.some(step => step.run?.includes("verify-desktop-launch.cjs --platform win-x64")));
  assert.ok(pack.jobs["pack-mac"].steps.some(step => !step.if && step.run?.includes("verify-desktop-launch.cjs --platform mac-${{ matrix.arch }}")));
  assert.ok(pack.jobs["pack-linux"].steps.some(step => step.run?.includes("verify-desktop-launch.cjs --platform linux-x64")));
  for (const job of [pack.jobs["pack-windows"], release.jobs["build-windows"]]) {
    const upgrade = job.steps.findIndex(step => step.run?.includes("verify-desktop-installer.cjs"));
    assert.ok(upgrade > 0 && upgrade < job.steps.findIndex(step => step.run?.includes("write-build-manifest.cjs")));
  }
});

test("same-SHA preflight reuse is strictly fail-closed on event, repo, SHA, version, and freshness", () => {
  const nowMs = Date.parse("2026-12-21T07:00:00.000Z");
  const validRun = {
    id: 12345,
    run_attempt: 2,
    run_started_at: "2026-12-21T06:10:00.000Z",
    head_branch: "beta",
    head_repository: { full_name: "ExplosiveCoderflome/AI-Novel-Writing-Assistant" },
    path: ".github/workflows/desktop-release.yml",
    event: "workflow_dispatch",
    status: "completed",
    conclusion: "success",
    head_sha: "abc123",
    updated_at: "2026-12-21T06:30:00.000Z",
    repository: { full_name: "ExplosiveCoderflome/AI-Novel-Writing-Assistant" },
  };
  const validMarker = {
    repository: validRun.repository.full_name, branch: "beta", runId: "12345", runAttempt: "2",
    schema: 2,
    status: "passed",
    head: "abc123",
    desktopVersion: "0.9.6",
    passedAt: "2026-12-21T06:30:00.000Z",
  };
  const baseArgs = {
    run: validRun,
    marker: validMarker,
    expectedHead: "abc123",
    expectedVersion: "0.9.6",
    expectedRepo: "ExplosiveCoderflome/AI-Novel-Writing-Assistant",
    nowMs,
  };
  assert.equal(evaluatePreflightCandidate(baseArgs).eligible, true);
  for (const changes of [{ head_branch: "feat/test" }, { repository: null }, { head_repository: null },
    { run_attempt: 1 }, { run_attempt: undefined }, { path: "another.yml" }, { updated_at: "2026-12-21T07:00:01Z" }]) {
    assert.equal(evaluatePreflightCandidate({ ...baseArgs, run: { ...validRun, ...changes } }).eligible, false);
  }
  for (const changes of [{ runId: "1" }, { runAttempt: "2-fake" }, { passedAt: "2026-12-21T07:00:01Z" }]) {
    assert.equal(evaluatePreflightCandidate({ ...baseArgs, marker: { ...validMarker, ...changes } }).eligible, false);
  }
  assert.equal(evaluatePreflightCandidate({ ...baseArgs, run: { ...validRun, event: "pull_request" } }).eligible, false);
  assert.equal(evaluatePreflightCandidate({ ...baseArgs, run: { ...validRun, conclusion: "failure" } }).eligible, false);
  assert.equal(evaluatePreflightCandidate({ ...baseArgs, run: { ...validRun, head_sha: "other" } }).eligible, false);
  assert.equal(evaluatePreflightCandidate({ ...baseArgs, run: { ...validRun, updated_at: "2026-12-20T00:00:00.000Z" } }).eligible, false);
  assert.equal(evaluatePreflightCandidate({ ...baseArgs, marker: { ...validMarker, desktopVersion: "0.9.5" } }).eligible, false);
  assert.equal(evaluatePreflightCandidate({ ...baseArgs, marker: { ...validMarker, schema: 1 } }).eligible, false);
});

test("staged rollout metadata injection and emergency halt controls validate inputs strictly", t => {
  assert.equal(parseStagingPercentage(""), null);
  assert.equal(parseStagingPercentage("15"), 15);
  assert.equal(parseStagingPercentage("100"), 100);
  for (const invalid of ["0", "-5", "101", "12.5", "abc"]) {
    assert.throws(() => parseStagingPercentage(invalid), /integer between 1 and 100/);
  }

  const root = fixture(t);
  const buildsRoot = writeFakeBuildTree(root);
  const manifests = assertAllBuildManifests(root, ci, "tested-head", "1.2.3", buildsRoot);
  const stagedPlan = collectUploadPlan(buildsRoot, manifests, { stagingPercentage: 20 });
  const metadataItems = stagedPlan.filter((item) => item.name.endsWith(".yml"));
  assert.equal(metadataItems.length, 3);
  const uploads = [];
  uploadAssets("v1.2.3", stagedPlan, false, (command, args) => uploads.push([command, ...args]));
  assert.equal(uploads.length, 2);
  assert.ok(uploads[0].slice(4).every(name => !name.endsWith(".yml")));
  assert.deepEqual(uploads[1].slice(4).map(name => path.basename(name)).sort(), ["latest-linux.yml", "latest-mac.yml", "latest.yml"]);
  assert.ok(uploads.every(args => args[0] === "gh" && args[2] === "upload" && !args[4].includes("#")));
  assert.throws(() => uploadAssets("v1.2.3", [{ ...metadataItems[0], name: "other.yml" }], true), /basename/);
  assert.throws(() => uploadAssets("v1.2.3", [{ ...metadataItems[0], sha256: "changed" }], true), /digest/);
  for (const item of metadataItems) {
    const content = fs.readFileSync(item.source, "utf8");
    assert.match(content, /stagingPercentage:\s*20/);
  }
  const promotedYaml = applyStagingPercentageToYaml(fs.readFileSync(metadataItems[0].source, "utf8"), 100);
  assert.ok(!promotedYaml.includes("stagingPercentage"));

  const promotePlan = planRolloutAction({ action: "promote", tag: "v0.9.6", percentage: "50", dryRun: true });
  assert.equal(promotePlan.percentage, 50);
  const haltPlan = planRolloutAction({ action: "halt", badTag: "v0.9.5", fallbackTag: "v0.9.4", dryRun: true });
  assert.equal(haltPlan.commands.length, 2);
  assert.deepEqual(haltPlan.commands[0], ["gh", "release", "edit", "v0.9.5", "--draft"]);
  assert.deepEqual(haltPlan.commands[1], ["gh", "release", "edit", "v0.9.4", "--prerelease=false", "--latest"]);
  assert.throws(() => planRolloutAction({ action: "halt", badTag: "v0.9.5", fallbackTag: "v0.9.5" }), /different releases/);
});


test("rollout refuses incomplete releases, validates all metadata first and restores failed uploads", t => {
  const root = fixture(t);
  const buildsRoot = writeFakeBuildTree(root);
  const manifests = assertAllBuildManifests(root, ci, "tested-head", "1.2.3", buildsRoot);
  const files = collectUploadPlan(buildsRoot, manifests, { stagingPercentage: 15 });
  const stable = {
    tagName: "v1.2.3", isDraft: false, isPrerelease: false,
    assets: files.map(file => ({ name: file.name, state: "uploaded", size: fs.statSync(file.source).size, digest: `sha256:${file.sha256}` })),
  };
  const promote = planRolloutAction({ action: "promote", tag: "v1.2.3", percentage: 50 });
  const halt = planRolloutAction({ action: "halt", badTag: "v1.2.4", fallbackTag: "v1.2.3" });
  const invalid = () => JSON.stringify({ ...stable, assets: stable.assets.slice(1) });
  assert.throws(() => executeHalt(halt, invalid), /incomplete/);
  assert.throws(() => executePromote(promote, invalid), /incomplete/);
  assert.throws(() => executeHalt(halt, () => JSON.stringify({ ...stable, isPrerelease: true })), /stable release/);
  const writes = [];
  const fake = args => {
    if (args[1] === "view") return JSON.stringify(stable);
    if (args[1] === "download") return fs.copyFileSync(files.find(item => item.name === args[4]).source, path.join(args[6], args[4]));
    assert.equal(args[1], "upload");
    writes.push([path.basename(args[3]), fs.readFileSync(args[3], "utf8").includes("stagingPercentage: 50")]);
    if (writes.length === 2) throw Error("upload failed");
  };
  const simulateHalt = hidden => {
    let latest = halt.badTag;
    return executeHalt(halt, args => {
      if (args[1] === "download") return fake(args);
      if (args[1] === "edit") {
        if (args.includes("--latest")) latest = args[2];
        return;
      }
      if (args[2] === halt.badTag) return JSON.stringify({ tagName: halt.badTag, isDraft: hidden });
      return JSON.stringify({ ...stable, tagName: args[2] === "--json" ? latest : args[2] });
    });
  };
  assert.throws(() => simulateHalt(false), /still public/);
  simulateHalt(true);
  assert.throws(() => executePromote(promote, args => {
    if (args[4] === "latest-linux.yml") throw Error("missing download");
    return fake(args);
  }), /missing download/);
  assert.equal(writes.length, 0);
  assert.throws(() => executePromote(promote, fake), /upload failed/);
  assert.deepEqual(writes, [["latest.yml", true], ["latest-mac.yml", true], ["latest-mac.yml", false], ["latest.yml", false]]);
});


test("candidate requires every isolated suite receipt for this exact revision and attempt", t => {
  const { suites, receipt, validateReceipts } = require("../desktop-release/candidate.cjs");
  const root = fixture(t);
  const env = { ...ci, GITHUB_SHA: "tested-head" };
  const verify = () => validateReceipts(root, env, env.GITHUB_SHA, "1.2.3");
  assert.deepEqual(suites.client, [["--filter", "@ai-novel/server", "build"], ["--filter", "@ai-novel/client", "test"]]);
  for (const group of Object.keys(suites)) {
    assert.throws(verify);
    const result = receipt(group, env, env.GITHUB_SHA, "1.2.3");
    assert.deepEqual(result.commands[0], ["typecheck"]);
    assert.equal(result.commands[1].at(-1), "prisma:deploy");
    fs.writeFileSync(path.join(root, `${group}.json`), JSON.stringify(result));
  }
  assert.doesNotThrow(verify);
  assert.throws(() => validateReceipts(root, { ...env, GITHUB_RUN_ATTEMPT: "2" }, env.GITHUB_SHA, "1.2.3"));
  assert.throws(() => validateReceipts(root, env, env.GITHUB_SHA, "1.2.4"));
  fs.writeFileSync(path.join(root, "desktop.json"), "{}");
  assert.throws(verify, /receipt/);
});

test("beta build source is revalidated against the original manifests before promotion", t => {
  const { manifestDigests, selectSource, buildEvidence } = require("../desktop-release/candidate.cjs");
  const root = fixture(t);
  const buildsRoot = writeFakeBuildTree(root);
  const candidateBuilds = manifestDigests(buildsRoot);
  const artifacts = Object.keys(candidateBuilds).map(key => ({ name: `desktop-build-${key}-123-2`, expired: false, size_in_bytes: 400 }));
  const candidate = { run: { id: 123, run_attempt: 2 }, marker: { candidateBuilds }, artifacts };
  assert.equal(selectSource({ ...candidate, artifacts: artifacts.slice(1) }), null);
  assert.equal(selectSource({ ...candidate, artifacts: [...artifacts, artifacts[0]] }), null);
  assert.equal(selectSource({ ...candidate, marker: {} }), null);
  const env = { ...ci, GITHUB_EVENT_NAME: "push", GITHUB_REF: "refs/tags/v1.2.3", DESKTOP_BUILD_RUN_ID: "123", DESKTOP_BUILD_RUN_ATTEMPT: "2" };
  const verify = (overrides = {}, lookup = () => candidate) => buildEvidence({ ...env, ...overrides }, "tested-head", "1.2.3", buildsRoot, lookup);
  assert.equal(verify().GITHUB_RUN_ID, "123");
  assert.equal(verify().GITHUB_RUN_ATTEMPT, "2");
  assert.equal(env.GITHUB_RUN_ID, ci.GITHUB_RUN_ID);
  assert.throws(() => verify({ GITHUB_EVENT_NAME: "workflow_dispatch" }), /Invalid/);
  assert.throws(() => verify({ DESKTOP_BUILD_RUN_ATTEMPT: "1" }), /Unverified/);
  assert.throws(() => verify({}, () => null), /Unverified/);
  fs.appendFileSync(path.join(buildsRoot, "win-x64", "build-manifest.json"), " ");
  assert.throws(() => verify(), /manifest changed/);
});

test("publish verifies all remote draft assets and never replaces an existing public release", t => {
  const root = fixture(t);
  const buildsRoot = writeFakeBuildTree(root);
  const plan = collectUploadPlan(buildsRoot, assertAllBuildManifests(root, ci, "tested-head", "1.2.3", buildsRoot));
  const assets = plan.map(item => ({ name: item.name, size: fs.statSync(item.source).size, state: "uploaded", digest: `sha256:${item.sha256}` }));
  const calls = [];
  const execute = (command, args) => {
    calls.push(args);
    if (args[1] === "view") return JSON.stringify({ tagName: "v1.2.3", isDraft: true, isPrerelease: false, assets });
  };
  publishDraft("v1.2.3", plan, execute);
  assert.deepEqual(calls.map(args => args[1]), ["create", "upload", "upload", "view", "edit"]);
  assert.ok(calls[0].includes("--draft") && calls[0].includes("--verify-tag"));
  assert.ok(calls.every(args => !args.includes("--clobber")));
  calls.length = 0;
  assets[0].digest = "stale";
  assert.throws(() => publishDraft("v1.2.3", plan, execute), /Draft verification failed/);
  assert.ok(!calls.some(args => args[1] === "edit"));
});

test("same-SHA preflight reuse builds @ai-novel/shared before @ai-novel/desktop", () => {
  const reuseSrc = fs.readFileSync(path.resolve(__dirname, "../desktop-release/reuse-verified-checks.cjs"), "utf8");
  const sharedBuildIdx = reuseSrc.indexOf('["--filter", "@ai-novel/shared", "build"]');
  const desktopBuildIdx = reuseSrc.indexOf('["--filter", "@ai-novel/desktop", "build"]');
  assert.ok(sharedBuildIdx !== -1, "reuse-verified-checks must build @ai-novel/shared before desktop");
  assert.ok(desktopBuildIdx !== -1, "reuse-verified-checks must build @ai-novel/desktop");
  assert.ok(sharedBuildIdx < desktopBuildIdx, "@ai-novel/shared build must precede @ai-novel/desktop build");
});
