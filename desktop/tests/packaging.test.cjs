const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");
const builderRequire = createRequire(require.resolve("electron-builder/package.json", { paths: [path.resolve(__dirname, "..")] }));
const { validateConfiguration } = builderRequire("app-builder-lib/out/util/config/config");
const { getFileMatchers } = builderRequire("app-builder-lib/out/fileMatcher");
const { AsarPackager } = builderRequire("app-builder-lib/out/asar/asarUtil");
const { Arch } = builderRequire("builder-util");
const asar = builderRequire("@electron/asar");
const config = require("../electron-builder.config.cjs");
const verifyNative = require("../scripts/packaging/verify-native-runtime.cjs");
const verifyMacSignature = require("../scripts/packaging/verify-mac-signature.cjs");
const { assertSandboxedPreloadSource, verifyPackagedPreloads } = require("../scripts/packaging/verify-preload-sandbox.cjs");
const { normalizeBuildEnvironment } = require("../scripts/run-electron-builder.cjs");
const { stagedRebuildOptions } = require("../scripts/packaging/rebuild-native.cjs");

test("builder schema accepts DMG/AppImage and preserves Windows targets", async () => {
  await validateConfiguration(config, { debug: () => {} });
  assert.deepEqual(config.win.target.map(target => target.target), ["nsis", "portable"]);
  assert.deepEqual(config.mac.target, [{ target: "dmg", arch: ["x64", "arm64"] }]);
  assert.equal(config.mac.identity, "-");
  assert.equal(config.mac.hardenedRuntime, false);
  assert.equal(config.mac.timestamp, "none");
  assert.deepEqual(config.linux.target, [{ target: "AppImage", arch: ["x64"] }]);
  assert.equal(config.linux.executableName, "biz-novel-studio");
  assert.equal(config.npmRebuild, false);
  assert.match(config.beforePack, /rebuild-native/);
  for (const extension of ["ico", "icns", "png"]) assert.ok(fs.statSync(path.join(__dirname, `../builder/app-icon.${extension}`)).size > 0);
  // Disk artifact basenames must stay hyphenated so they match latest*.yml / GitHub Release urls.
  for (const artifactName of [config.mac.artifactName, config.linux.artifactName, config.nsis.artifactName, config.portable.artifactName]) {
    assert.match(artifactName, /^Biz-Novel-Studio-\$\{version\}-/);
    assert.ok(!artifactName.includes(" "), `artifactName must not include spaces: ${artifactName}`);
    assert.ok(!artifactName.includes("${productName}"), "artifactName must not expand productName with spaces");
  }
  assert.throws(() => normalizeBuildEnvironment({ AI_NOVEL_RELEASE_CHANNEL: "release" }, ["--win"]), /signing/);
  assert.equal(normalizeBuildEnvironment({ AI_NOVEL_RELEASE_CHANNEL: "release" }, ["--mac"]).AI_NOVEL_RELEASE_CHANNEL, "release");
  assert.equal(normalizeBuildEnvironment({ AI_NOVEL_RELEASE_CHANNEL: "release" }, ["--linux"]).AI_NOVEL_RELEASE_CHANNEL, "release");
});

function binary(platform, arch) {
  const bytes = Buffer.alloc(256);
  if (platform === "darwin") { bytes.writeUInt32LE(0xfeedfacf); bytes.writeUInt32LE(arch === "x64" ? 0x01000007 : 0x0100000c, 4); }
  if (platform === "linux") { bytes.set([0x7f, 0x45, 0x4c, 0x46]); bytes.writeUInt16LE(arch === "x64" ? 62 : 183, 18); }
  if (platform === "win32") { bytes.write("MZ"); bytes.writeUInt32LE(64, 0x3c); bytes.writeUInt16LE(arch === "x64" ? 0x8664 : 0xaa64, 68); }
  return bytes;
}

const sqliteFile = "node_modules/better-sqlite3/build/Release/better_sqlite3.node";
const schemaFile = "node_modules/@prisma/client/generated-client/schema.prisma";
const sharpFile = "node_modules/@img/sharp-linux-x64/lib/sharp-linux-x64-0.35.1.node";
const libvipsFile = "node_modules/@img/sharp-libvips-linux-x64/lib/libvips-cpp.so.8.18.3";

function nativeFixture(t, platform, arch) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "anw-native-contract-"));
  const appOutDir = path.join(root, "output");
  const resources = platform === "darwin" ? path.join(appOutDir, "Fixture.app/Contents/Resources") : path.join(appOutDir, "resources");
  const archive = path.join(resources, "app.asar");
  const input = path.join(root, "source");
  const unpackedPath = file => path.join(resources, "app.asar.unpacked", file);
  t.after(() => {
    asar.uncache(archive);
    fs.rmSync(root, { recursive: true, force: true });
  });
  const fixture = {
    [sqliteFile]: binary(platform, arch),
    "dist/preload.js": 'const { contextBridge, ipcRenderer } = require("electron");\n',
    "dist/recoveryPreload.js": 'const { contextBridge, ipcRenderer } = require("electron");\n',
    "node_modules/@prisma/client/generated-client/default.js": "module.exports = {};",
    [schemaFile]: 'datasource db { provider = "sqlite" }',
    ...(platform === "linux" ? { [sharpFile]: binary(platform, arch), [libvipsFile]: binary(platform, arch) } : {}),
  };
  const files = Object.entries(fixture).map(([relative, contents]) => {
    const file = path.join(input, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, contents);
    return file;
  });
  const context = { appOutDir, electronPlatformName: platform, arch: Arch[arch], packager: { appInfo: { productFilename: "Fixture" } } };
  return {
    context, input, unpackedPath,
    async pack(customBuildOptions = config[{ win32: "win", darwin: "mac", linux: "linux" }[platform]]) {
      const destination = path.join(resources, "app");
      const [matcher] = getFileMatchers(config, "asarUnpack", destination, {
        macroExpander: value => value, customBuildOptions, globalOutDir: appOutDir, defaultSrc: input,
      });
      await new AsarPackager({ info: { getWorkspaceRoot: async () => root } }, {
        defaultDestination: destination,
        resourcePath: resources,
        // Exercise the explicit config without electron-builder's heuristic unpacking.
        options: { smartUnpack: false },
        unpackPattern: matcher.createFilter(),
      }).pack([{ src: input, destination, files, metadata: new Map(files.map(file => [file, fs.lstatSync(file)])) }]);
      asar.uncache(archive);
    },
  };
}

test("packaging hook rejects wrong SQLite architecture and a non-SQLite Prisma client on every platform", async t => {
  for (const [platform, arch] of [["win32", "x64"], ["darwin", "x64"], ["darwin", "arm64"], ["linux", "x64"]]) {
    const { context, input, pack, unpackedPath } = nativeFixture(t, platform, arch);
    await pack();
    await verifyNative(context);
    fs.writeFileSync(unpackedPath(sqliteFile), binary(platform, arch === "x64" ? "arm64" : "x64"));
    await assert.rejects(verifyNative(context), /does not match target/);
    fs.writeFileSync(path.join(input, schemaFile), 'datasource db { provider = "postgresql" }');
    await pack();
    await assert.rejects(verifyNative(context), /generated for SQLite/);
  }
});

test("Linux packaging unpacks Sharp's companion library and rejects the old ASAR-only layout", async t => {
  const { context, pack, unpackedPath } = nativeFixture(t, "linux", "x64");
  await pack({});
  assert.ok(fs.existsSync(unpackedPath(sharpFile)));
  assert.ok(!fs.existsSync(unpackedPath(libvipsFile)));
  await assert.rejects(verifyNative(context), /libvips.*app\.asar\.unpacked/);

  await pack();
  assert.ok(fs.existsSync(unpackedPath(libvipsFile)));
  await verifyNative(context);

  fs.writeFileSync(unpackedPath(libvipsFile), binary("linux", "arm64"));
  await assert.rejects(verifyNative(context), /libvips architecture arm64 does not match target x64/);
});

test("Mac updater is disabled without touching the update service", async () => {
  const snapshots = [];
  const exports = {};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../dist/runtime/updater.js"), "utf8"), {
    exports, process: { platform: "darwin", env: {} },
    require: name => {
      if (name === "electron-updater") return { autoUpdater: new Proxy({}, { get: () => { throw new Error("Mac must not access updater"); } }) };
      if (name === "./state") return { createUpdaterSnapshot: input => input, desktopUpdaterStore: { setSnapshot: input => snapshots.push(input) } };
      if (name === "./logging") return {};
      return require(name);
    },
  });
  const controller = exports.initializeDesktopUpdater({ isPackaged: true, isPortable: false, currentVersion: "0.7.1", updateChannel: "release" });
  await controller.checkForUpdates();
  controller.scheduleInitialCheck();
  controller.quitAndInstall();
  assert.equal(snapshots[0].status, "disabled");
  assert.match(snapshots[0].message, /Mac/);
});

test("window icons follow the runtime platform", () => {
  for (const [platform, extension] of [["win32", "ico"], ["darwin", "icns"], ["linux", "png"]]) {
    const exports = {};
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../dist/runtime/paths.js"), "utf8"), {
      exports, require, __dirname: path.resolve(__dirname, "../dist/runtime"),
      process: { platform, env: {}, resourcesPath: path.join(os.tmpdir(), "anw-icon-resources") },
    });
    assert.ok(exports.resolveDesktopWindowIcon().endsWith(`app-icon.${extension}`));
  }
});

test("native rebuild stays inside the staged app for both target architectures", () => {
  for (const arch of ["x64", "arm64"]) {
    const options = stagedRebuildOptions({appDir: "/stage/app", electronVersion: "35.7.5", platform: {nodeName: "darwin"}, arch});
    assert.equal(options.projectRootPath, "/stage/app");
    assert.equal(options.buildPath, "/stage/app");
    assert.equal(options.arch, arch);
    assert.equal(options.electronVersion, "35.7.5");
  }
});

test("macOS signature verification contract rejects linker-only signatures and requires a CodeResources seal", t => {
  assert.equal(
    verifyMacSignature.resolveMacAppPath("/dist", "x64"),
    path.join("/dist", "mac", "Biz Novel Studio.app"),
  );
  assert.equal(
    verifyMacSignature.resolveMacAppPath("/dist", "arm64"),
    path.join("/dist", "mac-arm64", "Biz Novel Studio.app"),
  );

  assert.doesNotThrow(() => verifyMacSignature.assertMacSignatureDetails([
    "Executable=/dist/mac-arm64/Biz Novel Studio.app/Contents/MacOS/Biz Novel Studio",
    "CodeDirectory v=20400 size=1000 flags=0x2(adhoc) hashes=25+7 location=embedded",
    "Signature=adhoc",
    "Sealed Resources version=2 rules=13 files=42",
  ].join("\n")));

  assert.doesNotThrow(() => verifyMacSignature.assertMacSignatureDetails([
    "Authority=Developer ID Application: Example Studio (TEAMID1234)",
    "Sealed Resources version=2 rules=13 files=42",
  ].join("\n")));

  assert.throws(
    () => verifyMacSignature.assertMacSignatureDetails("CodeDirectory flags=0x20002(adhoc,linker-signed)\nSignature=adhoc"),
    /linker-only/,
  );
  assert.throws(
    () => verifyMacSignature.assertMacSignatureDetails("Signature=adhoc\nSealed Resources=none"),
    /no sealed resources/,
  );

  const root = fs.mkdtempSync(path.join(os.tmpdir(), "anw-mac-sign-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const appPath = path.join(root, "Biz Novel Studio.app");
  fs.mkdirSync(path.join(appPath, "Contents"), { recursive: true });
  assert.throws(() => verifyMacSignature.assertCodeResourcesSeal(appPath), /CodeResources/);
  fs.mkdirSync(path.join(appPath, "Contents", "_CodeSignature"), { recursive: true });
  fs.writeFileSync(path.join(appPath, "Contents", "_CodeSignature", "CodeResources"), "<plist/>");
  assert.ok(verifyMacSignature.assertCodeResourcesSeal(appPath).endsWith("CodeResources"));
});

test("sandboxed preload verifier rejects local, non-sandbox, and dynamic requires", async t => {
  assert.deepEqual(
    assertSandboxedPreloadSource('const { contextBridge } = require("electron"); const url = require("url");', "preload.js"),
    ["electron", "url"],
  );
  assert.throws(
    () => assertSandboxedPreloadSource('const c = require("./runtime/locale/contract");', "preload.js"),
    /disallowed module "\.\/runtime\/locale\/contract"/,
  );
  assert.throws(
    () => assertSandboxedPreloadSource('const fs = require("node:fs");', "preload.js"),
    /disallowed module "node:fs"/,
  );
  assert.throws(
    () => assertSandboxedPreloadSource("const mod = require(target);", "preload.js"),
    /non-literal require/,
  );

  const { context, input, pack } = nativeFixture(t, "win32", "x64");
  await pack();
  const archivePath = path.join(context.appOutDir, "resources", "app.asar");
  assert.equal(verifyPackagedPreloads(archivePath, ["dist/preload.js", "dist/recoveryPreload.js"]).length, 2);

  fs.writeFileSync(
    path.join(input, "dist/preload.js"),
    'const { contextBridge } = require("electron");\nconst contract = require("./runtime/locale/contract");\n',
  );
  await pack();
  await assert.rejects(verifyNative(context), /disallowed module "\.\/runtime\/locale\/contract"/);
});

test("desktop update channel reads packaged app-update.yml before falling back to beta", t => {
  const resourcesDir = fs.mkdtempSync(path.join(os.tmpdir(), "anw-update-channel-"));
  t.after(() => fs.rmSync(resourcesDir, { recursive: true, force: true }));
  const loadPaths = (env = {}) => {
    const exports = {};
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../dist/runtime/paths.js"), "utf8"), {
      exports, require, __dirname: path.resolve(__dirname, "../dist/runtime"),
      process: { platform: "win32", env, resourcesPath: resourcesDir },
    });
    return exports;
  };

  assert.equal(loadPaths({}).resolveDesktopUpdateChannel(), "beta");

  fs.writeFileSync(
    path.join(resourcesDir, "app-update.yml"),
    "provider: github\nowner: CustomOwner\nrepo: CustomRepo\nchannel: release\nreleaseType: release\n",
    "utf8",
  );
  const fromFile = loadPaths({});
  assert.equal(fromFile.resolveDesktopUpdateChannel(), "release");
  assert.deepEqual({ ...fromFile.readDesktopUpdateFeedConfig() }, {
    owner: "CustomOwner",
    repo: "CustomRepo",
    channel: "release",
    releaseType: "release",
  });

  const fromEnv = loadPaths({ AI_NOVEL_UPDATE_CHANNEL: "beta" });
  assert.equal(fromEnv.resolveDesktopUpdateChannel(), "beta");
  assert.equal(fromEnv.readDesktopUpdateFeedConfig().releaseType, "prerelease");
});
