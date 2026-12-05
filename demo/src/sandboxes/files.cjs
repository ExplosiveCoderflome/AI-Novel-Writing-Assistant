"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");
const { verifyDatabase } = require("../build/template.cjs");

function unavailable(message, statusCode = 503) {
  return Object.assign(new Error(message), { statusCode, code: statusCode === 507 ? "DEMO_STORAGE_LIMIT" : "DEMO_SANDBOX_UNAVAILABLE" });
}

function ownedPaths(config, visitor) {
  if (!visitor || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(visitor.id)) throw unavailable("访客记录无效。");
  const base = path.join(config.dataDir, "sandboxes");
  const directory = path.join(base, visitor.id);
  const database = path.join(directory, "workspace.db");
  if (visitor.directory !== directory || visitor.databasePath !== database) throw unavailable("访客数据库路径无效。");
  const lease = path.join(directory, ".runtime-lease.sqlite");
  for (const item of [base, directory, database, database + "-wal", database + "-shm", database + "-journal", lease, lease + "-journal", path.join(directory, "tmp")]) {
    if (fs.lstatSync(item, { throwIfNoEntry: false })?.isSymbolicLink()) throw unavailable("访客数据目录包含无效链接。");
  }
  return { base, directory, database };
}

function directoryBytes(item) {
  const stat = fs.lstatSync(item, { throwIfNoEntry: false });
  if (!stat || stat.isSymbolicLink()) return 0;
  if (!stat.isDirectory()) return stat.size;
  return fs.readdirSync(item).reduce((total, name) => total + directoryBytes(path.join(item, name)), 0);
}

function checkStorage(config, visitor, added, reserved) {
  const { directory } = ownedPaths(config, visitor);
  const stat = fs.statfsSync(config.dataDir, { bigint: true });
  if (stat.bavail * stat.bsize < BigInt(config.minFreeBytes + added + reserved)
      || directoryBytes(directory) + added > config.maxSandboxBytes
      || directoryBytes(config.dataDir) + reserved + added > config.maxStorageBytes) {
    throw unavailable("体验存储空间已达上限，请导出作品或稍后再试。", 507);
  }
}

async function createVisitorFiles(config, visitor, manifest) {
  const { directory, database } = ownedPaths(config, visitor);
  await fs.promises.mkdir(directory, { recursive: true, mode: 0o700 });
  await fs.promises.mkdir(path.join(directory, "tmp"), { recursive: true, mode: 0o700 });
  if (fs.existsSync(database)) {
    verifyDatabase(database, manifest.schemaHash, true);
    return;
  }
  const temporary = path.join(directory, "workspace." + randomUUID() + ".tmp");
  try {
    await fs.promises.copyFile(config.templatePath, temporary, fs.constants.COPYFILE_EXCL);
    await fs.promises.chmod(temporary, 0o600);
    const hash = createHash("sha256");
    for await (const chunk of fs.createReadStream(temporary)) hash.update(chunk);
    if (hash.digest("hex") !== manifest.databaseHash) throw unavailable("Demo 模板已改变，请重新校验构建。");
    verifyDatabase(temporary, manifest.schemaHash, true);
    await fs.promises.link(temporary, database);
  } finally {
    await fs.promises.rm(temporary, { force: true });
  }
}

module.exports = { directoryBytes, unavailable, ownedPaths, checkStorage, createVisitorFiles };
