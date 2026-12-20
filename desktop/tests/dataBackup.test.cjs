const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const zlib = require("node:zlib");
const BetterSqlite3 = require("better-sqlite3");
const {
  createBackupRestoreRelaunchArgs,
  exportDesktopDataBackup,
  extractPendingBackupRestorePath,
  getDesktopDataBackupSnapshot,
  inspectDesktopDataBackup,
  restoreDesktopDataBackupFromPath,
} = require("../dist/runtime/dataBackup");
const {
  createDatabaseImportRelaunchArgs,
  createSanitizedRelaunchArgs,
  extractPendingDatabaseImportPath,
} = require("../dist/runtime/dataImport");

function makeTempDir(t, prefix = "novel-backup-test-") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => {
    assert.equal(path.dirname(dir), os.tmpdir());
    assert.ok(path.basename(dir).startsWith(prefix));
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

function seedAppDataDir(appDataDir, { novelTitle, outlineTitle, imageText, emphasisText, keepOpenWal = false }) {
  const dbPath = path.join(appDataDir, "data", "dev.db");
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new BetterSqlite3(dbPath);
  db.pragma("journal_mode = WAL");
  db.exec(`
    CREATE TABLE IF NOT EXISTS Novel (id TEXT PRIMARY KEY, title TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS OutlineProject (id TEXT PRIMARY KEY, title TEXT NOT NULL, status TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS AppSetting (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `);
  db.prepare("INSERT INTO Novel (id, title) VALUES (?, ?)").run("novel-1", novelTitle);
  db.prepare("INSERT INTO OutlineProject (id, title, status) VALUES (?, ?, 'active')").run("outline-1", outlineTitle);

  const imgPath = path.join(appDataDir, "storage", "generated-images", "covers", "cover-1.png");
  fs.mkdirSync(path.dirname(imgPath), { recursive: true });
  fs.writeFileSync(imgPath, Buffer.from(imageText, "utf8"));

  const emphasisPath = path.join(appDataDir, "data", "storage", "volume-summary-emphasis", "novel-1.json");
  fs.mkdirSync(path.dirname(emphasisPath), { recursive: true });
  fs.writeFileSync(emphasisPath, JSON.stringify({ note: emphasisText }), "utf8");

  const emptyNotePath = path.join(appDataDir, "data", "storage", "volume-summary-emphasis", "empty.txt");
  fs.writeFileSync(emptyNotePath, Buffer.alloc(0));

  if (!keepOpenWal) {
    db.close();
    return null;
  }
  return db;
}

test("full backup exports live WAL SQLite + images + data storage and restores safely with pre-restore backup", async (t) => {
  const deviceADir = makeTempDir(t, "novel-backup-a-");
  const deviceBDir = makeTempDir(t, "novel-backup-b-");
  const transferDir = makeTempDir(t, "novel-backup-zip-");

  // Keep a live WAL writer open on Device A to prove online backup captures committed WAL writes cleanly.
  const openWriter = seedAppDataDir(deviceADir, {
    novelTitle: "A设备连载小说",
    outlineTitle: "A设备总纲",
    imageText: "PNG-DATA-FROM-DEVICE-A",
    emphasisText: "强调卷一主线",
    keepOpenWal: true,
  });
  const archivePath = path.join(transferDir, "device-a-backup.zip");
  try {
    // Perform an additional WAL write without manual checkpointing.
    openWriter.prepare("INSERT INTO Novel (id, title) VALUES (?, ?)").run("novel-2", "WAL实时写入章节书");

    const snapA = getDesktopDataBackupSnapshot(deviceADir);
    assert.equal(snapA.databaseExists, true);
    assert.equal(snapA.novelCount, 2);
    assert.equal(snapA.outlineCount, 1);
    assert.equal(snapA.imageFileCount, 1);
    assert.equal(snapA.dataStorageFileCount, 2);

    const exported = await exportDesktopDataBackup(archivePath, {
      appVersion: "0.9.4",
      appDataDir: deviceADir,
    });
    assert.equal(exported.filePath, archivePath);
    assert.equal(exported.novelCount, 2);
    assert.equal(exported.outlineCount, 1);
    assert.equal(exported.imageFileCount, 1);
    assert.equal(exported.dataStorageFileCount, 2);
    assert.ok(exported.archiveBytes > 0);
  } finally {
    openWriter.close();
  }

  const inspected = inspectDesktopDataBackup(archivePath);
  assert.equal(inspected.appVersion, "0.9.4");
  assert.equal(inspected.novelCount, 2);
  assert.equal(inspected.outlineCount, 1);
  assert.equal(inspected.imageFileCount, 1);
  assert.equal(inspected.dataStorageFileCount, 2);

  // Seed Device B with different existing data that must be backed up before restore.
  seedAppDataDir(deviceBDir, {
    novelTitle: "B设备旧书",
    outlineTitle: "B设备旧大纲",
    imageText: "PNG-DATA-FROM-DEVICE-B",
    emphasisText: "B设备旧强调",
  });
  const staleBImage = path.join(deviceBDir, "storage", "generated-images", "old-only.png");
  fs.writeFileSync(staleBImage, "OLD-ONLY");

  const restored = restoreDesktopDataBackupFromPath(archivePath, deviceBDir);
  assert.equal(restored.restoredFrom, archivePath);
  assert.ok(restored.backupDirectory && fs.existsSync(restored.backupDirectory));
  assert.equal(restored.imageFileCount, 1);
  assert.equal(restored.dataStorageFileCount, 2);

  // Verify Device B now has Device A's exact database, images, and data/storage.
  const verifyDb = new BetterSqlite3(path.join(deviceBDir, "data", "dev.db"), { readonly: true });
  try {
    const titles = verifyDb.prepare("SELECT title FROM Novel ORDER BY id").all().map((r) => r.title);
    assert.deepEqual(titles, ["A设备连载小说", "WAL实时写入章节书"]);
    const outline = verifyDb.prepare("SELECT title FROM OutlineProject WHERE id = 'outline-1'").get();
    assert.equal(outline.title, "A设备总纲");
  } finally {
    verifyDb.close();
  }
  assert.equal(
    fs.readFileSync(path.join(deviceBDir, "storage", "generated-images", "covers", "cover-1.png"), "utf8"),
    "PNG-DATA-FROM-DEVICE-A",
  );
  assert.equal(fs.existsSync(staleBImage), false);
  assert.deepEqual(
    JSON.parse(fs.readFileSync(path.join(deviceBDir, "data", "storage", "volume-summary-emphasis", "novel-1.json"), "utf8")),
    { note: "强调卷一主线" },
  );
  assert.equal(
    fs.readFileSync(path.join(deviceBDir, "data", "storage", "volume-summary-emphasis", "empty.txt")).length,
    0,
  );

  // Verify Device B's pre-restore data was preserved safely in the automatic backup folder.
  const preRestoreDb = new BetterSqlite3(path.join(restored.backupDirectory, "data", "dev.db"), { readonly: true });
  try {
    const oldTitles = preRestoreDb.prepare("SELECT title FROM Novel").all().map((r) => r.title);
    assert.deepEqual(oldTitles, ["B设备旧书"]);
  } finally {
    preRestoreDb.close();
  }
  assert.equal(
    fs.readFileSync(path.join(restored.backupDirectory, "storage", "generated-images", "old-only.png"), "utf8"),
    "OLD-ONLY",
  );
});

test("backup export honors restore limits and preserves the previous archive on failure", async t => {
  const dir = makeTempDir(t);
  seedAppDataDir(dir, { novelTitle: "书", outlineTitle: "大纲", imageText: "IMG", emphasisText: "EMP" });
  const archive = path.join(dir, "backup.zip");
  const images = path.join(dir, "storage", "generated-images");
  // Simulate a large library without creating thousands of temporary files.
  const { readdirSync, statSync, readFileSync } = fs;
  let count = 9996; // plus two storage files, the manifest and the database
  let size = 1;
  let duplicate = false;
  t.mock.method(fs, "readdirSync", (target, ...args) => target === images
    ? Array.from({ length: count }, (_, i) => ({
        name: duplicate ? ["cover.png", "Cover.png"][i] : i + ".png",
        isFile: () => true, isDirectory: () => false, isSymbolicLink: () => false,
      }))
    : readdirSync(target, ...args));
  const isImage = target => typeof target === "string" && path.dirname(target) === images;
  t.mock.method(fs, "statSync", (target, ...args) => isImage(target) ? { size } : statSync(target, ...args));
  t.mock.method(fs, "readFileSync", (target, ...args) => isImage(target) ? Buffer.from("a") : readFileSync(target, ...args));
  const save = () => exportDesktopDataBackup(archive, { appDataDir: dir });
  await save();
  assert.equal(inspectDesktopDataBackup(archive).imageFileCount, count);
  const previous = fs.readFileSync(archive);
  count++;
  await assert.rejects(save(), /too many files/);
  assert.deepEqual(fs.readFileSync(archive), previous);
  count = 2;
  size = 2 ** 31;
  await assert.rejects(save(), /uncompressed size/);
  assert.deepEqual(fs.readFileSync(archive), previous);
  // Case-distinct files on one device can collide after transfer to another.
  size = 1;
  duplicate = true;
  await assert.rejects(save(), /Duplicate file entry/);
  assert.deepEqual(fs.readFileSync(archive), previous);
  assert.equal(fs.readdirSync(dir).some(name => name.startsWith(".novel-backup-")), false);
  duplicate = false;
  await save();
  assert.equal(inspectDesktopDataBackup(archive).imageFileCount, 2);
});

test("backup inspection rejects corrupted archives and Zip Slip paths", async (t) => {
  const dir = makeTempDir(t, "novel-backup-corrupt-");
  seedAppDataDir(dir, {
    novelTitle: "正常书",
    outlineTitle: "正常大纲",
    imageText: "IMG",
    emphasisText: "EMP",
  });
  const goodZip = path.join(dir, "good.zip");
  await exportDesktopDataBackup(goodZip, { appVersion: "0.9.4", appDataDir: dir });

  // Corrupt a byte inside the compressed payload so CRC / inflate / SHA-256 fails.
  const corruptBytes = Buffer.from(fs.readFileSync(goodZip));
  corruptBytes[Math.floor(corruptBytes.length / 3)] ^= 0xff;
  const corruptZip = path.join(dir, "corrupt.zip");
  fs.writeFileSync(corruptZip, corruptBytes);
  assert.throws(() => inspectDesktopDataBackup(corruptZip));

  // Build a minimal ZIP with a Zip Slip traversal entry name ("../evil.txt").
  const evilName = Buffer.from("../evil.txt", "utf8");
  const evilData = Buffer.from("bad", "utf8");
  const lh = Buffer.alloc(30 + evilName.length);
  lh.writeUInt32LE(0x04034b50, 0);
  lh.writeUInt16LE(20, 4);
  lh.writeUInt32LE(evilData.length, 18);
  lh.writeUInt32LE(evilData.length, 22);
  lh.writeUInt16LE(evilName.length, 26);
  evilName.copy(lh, 30);
  const cd = Buffer.alloc(46 + evilName.length);
  cd.writeUInt32LE(0x02014b50, 0);
  cd.writeUInt16LE(20, 4);
  cd.writeUInt16LE(20, 6);
  cd.writeUInt32LE(evilData.length, 20);
  cd.writeUInt32LE(evilData.length, 24);
  cd.writeUInt16LE(evilName.length, 28);
  cd.writeUInt32LE(0, 42);
  evilName.copy(cd, 46);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(lh.length + evilData.length, 16);
  const evilZip = path.join(dir, "evil.zip");
  fs.writeFileSync(evilZip, Buffer.concat([lh, evilData, cd, eocd]));
  assert.throws(() => inspectDesktopDataBackup(evilZip), /Unsafe backup entry path/);
});

test("backup inspection rejects duplicate ZIP entries and understated inflate output bombs", (t) => {
  const dir = makeTempDir(t, "novel-backup-hardening-");

  function buildRawZip(entries) {
    const locals = [];
    const centrals = [];
    let offset = 0;
    for (const entry of entries) {
      const nameBuf = Buffer.from(entry.name, "utf8");
      const payload = entry.payload;
      const declaredSize = entry.declaredSize ?? payload.length;
      const method = entry.method ?? 0;
      const lh = Buffer.alloc(30 + nameBuf.length);
      lh.writeUInt32LE(0x04034b50, 0);
      lh.writeUInt16LE(20, 4);
      lh.writeUInt16LE(method, 8);
      lh.writeUInt32LE(payload.length, 18);
      lh.writeUInt32LE(declaredSize, 22);
      lh.writeUInt16LE(nameBuf.length, 26);
      nameBuf.copy(lh, 30);
      locals.push(lh, payload);

      const cd = Buffer.alloc(46 + nameBuf.length);
      cd.writeUInt32LE(0x02014b50, 0);
      cd.writeUInt16LE(20, 4);
      cd.writeUInt16LE(20, 6);
      cd.writeUInt16LE(method, 10);
      cd.writeUInt32LE(payload.length, 20);
      cd.writeUInt32LE(declaredSize, 24);
      cd.writeUInt16LE(nameBuf.length, 28);
      cd.writeUInt32LE(offset, 42);
      nameBuf.copy(cd, 46);
      centrals.push(cd);
      offset += lh.length + payload.length;
    }
    const cdBuf = Buffer.concat(centrals);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(entries.length, 8);
    eocd.writeUInt16LE(entries.length, 10);
    eocd.writeUInt32LE(cdBuf.length, 12);
    eocd.writeUInt32LE(offset, 16);
    return Buffer.concat([...locals, cdBuf, eocd]);
  }

  // 1. Duplicate data/dev.db entries (even with differing case) must be rejected before reading
  const dupZip = path.join(dir, "duplicate-db.zip");
  fs.writeFileSync(dupZip, buildRawZip([
    { name: "manifest.json", payload: Buffer.from("{}") },
    { name: "data/dev.db", payload: Buffer.from("first") },
    { name: "data/DEV.db", payload: Buffer.from("second") },
  ]));
  assert.throws(() => inspectDesktopDataBackup(dupZip), /Duplicate file entry/);

  // 2. Deflated stream expanding larger than declared uncompressedSize must abort via maxOutputLength
  const realPayload = Buffer.alloc(64 * 1024, 0x41);
  const compressed = zlib.deflateRawSync(realPayload, { level: 9 });
  const bombZip = path.join(dir, "inflate-bomb.zip");
  fs.writeFileSync(bombZip, buildRawZip([
    { name: "manifest.json", payload: compressed, method: 8, declaredSize: 16 },
    { name: "data/dev.db", payload: Buffer.from("x") },
  ]));
  assert.throws(
    () => inspectDesktopDataBackup(bombZip),
    (err) => err && (err.code === "ERR_BUFFER_TOO_LARGE" || /maxOutputLength|Cannot create a Buffer|exceed/i.test(err.message)),
  );
});

test("backup restore and legacy import relaunch arguments mutually sanitize each other", () => {
  const backupTarget = path.resolve("C:/backups/my-backup.zip");
  const legacyDbTarget = path.resolve("C:/legacy/dev.db");

  const backupArgs = createBackupRestoreRelaunchArgs(backupTarget, ["desktop.exe", "--foo", `--ai-novel-import-db=${legacyDbTarget}`]);
  assert.equal(extractPendingBackupRestorePath(["desktop.exe", ...backupArgs]), backupTarget);
  assert.equal(extractPendingDatabaseImportPath(["desktop.exe", ...backupArgs]), null);

  const importArgs = createDatabaseImportRelaunchArgs(legacyDbTarget, ["desktop.exe", ...backupArgs]);
  assert.equal(extractPendingDatabaseImportPath(["desktop.exe", ...importArgs]), legacyDbTarget);
  assert.equal(extractPendingBackupRestorePath(["desktop.exe", ...importArgs]), null);

  const sanitized = createSanitizedRelaunchArgs(["desktop.exe", ...importArgs]);
  assert.equal(extractPendingBackupRestorePath(["desktop.exe", ...sanitized]), null);
  assert.equal(extractPendingDatabaseImportPath(["desktop.exe", ...sanitized]), null);
  assert.deepEqual(sanitized, ["--foo"]);
});
