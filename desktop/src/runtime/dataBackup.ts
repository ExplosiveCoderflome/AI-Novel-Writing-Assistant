import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { appendDesktopLog, logDesktopError } from "./logging";
import { createSanitizedRelaunchArgs } from "./dataImport";
import { resolveDesktopAppDataDir } from "./paths";

export const RESTORE_BACKUP_ARG_PREFIX = "--ai-novel-restore-backup=";

const BACKUP_FORMAT = "biz-novel-studio-backup";
const BACKUP_FORMAT_VERSION = 1;
const SQLITE_HEADER = Buffer.from("SQLite format 3\u0000", "utf8");
const DESKTOP_DATABASE_FILE_NAME = "dev.db";
const DATABASE_SIDE_CAR_SUFFIXES = ["", "-wal", "-shm"] as const;
const KNOWN_APPLICATION_TABLES = ["Novel", "APIKey", "AppSetting", "KnowledgeDocument", "OutlineProject"] as const;
const PRECOMPRESSED_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".avif", ".zip", ".gz", ".mp4"]);
const MAX_ZIP_ENTRIES = 10_000;
const MAX_ZIP_UNCOMPRESSED_BYTES = 4 * 1024 * 1024 * 1024; // 4 GiB

export class BackupLimitError extends Error {
  constructor(readonly reason: "files" | "size") {
    super(reason === "files" ? "Backup archive contains too many files."
      : "Backup archive exceeds the ZIP size or maximum allowed uncompressed size.");
  }
}

function checkBackupLimits(entries: number, uncompressedBytes: number): void {
  if (entries > MAX_ZIP_ENTRIES) throw new BackupLimitError("files");
  if (uncompressedBytes > MAX_ZIP_UNCOMPRESSED_BYTES) throw new BackupLimitError("size");
}

type DatabaseRow = Record<string, unknown>;

interface SqliteStatement {
  get(...params: unknown[]): DatabaseRow | undefined;
}

interface SqliteDatabase {
  prepare(sql: string): SqliteStatement;
  backup(destinationFile: string): Promise<{ totalPages: number; remainingPages: number }>;
  close(): void;
}

type SqliteDatabaseConstructor = new (
  filePath: string,
  options?: {
    readonly?: boolean;
    fileMustExist?: boolean;
  },
) => SqliteDatabase;

const BetterSqlite3 = require("better-sqlite3") as SqliteDatabaseConstructor;

export interface DesktopDataBackupManifest {
  format: typeof BACKUP_FORMAT;
  formatVersion: typeof BACKUP_FORMAT_VERSION;
  exportedAt: string;
  appVersion: string;
  platform: string;
  database: {
    path: "data/dev.db";
    bytes: number;
    sha256: string;
  };
  counts: {
    novels: number;
    outlines: number;
    imageFiles: number;
    dataStorageFiles: number;
  };
}

export interface DesktopDataBackupSnapshot {
  appDataDir: string;
  databasePath: string;
  databaseExists: boolean;
  databaseBytes: number;
  novelCount: number;
  outlineCount: number;
  imageFileCount: number;
  imageBytes: number;
  dataStorageFileCount: number;
  backupDirectory: string;
}

export interface DesktopDataBackupExportResult {
  filePath: string;
  archiveBytes: number;
  exportedAt: string;
  novelCount: number;
  outlineCount: number;
  imageFileCount: number;
  dataStorageFileCount: number;
}

export interface DesktopDataBackupInspection {
  filePath: string;
  archiveBytes: number;
  exportedAt: string;
  appVersion: string;
  platform: string;
  databaseBytes: number;
  novelCount: number;
  outlineCount: number;
  imageFileCount: number;
  dataStorageFileCount: number;
}

export interface DesktopDataBackupRestoreResult {
  restoredFrom: string;
  restoredTo: string;
  backupDirectory: string | null;
  imageFileCount: number;
  dataStorageFileCount: number;
}

interface ZipWriteEntry {
  name: string;
  sourcePath?: string;
  data?: Buffer;
  compress: boolean;
}

interface ParsedZipEntry {
  name: string;
  method: number;
  crc32: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

interface FullStateBackup {
  backupDirectory: string;
  hadDatabase: boolean;
  hadDataStorage: boolean;
  hadGeneratedImages: boolean;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let bit = 0; bit < 8; bit += 1) {
      c = (c & 1) !== 0 ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function computeCrc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function computeFileSha256(filePath: string): string {
  const hash = crypto.createHash("sha256");
  const buffer = fs.readFileSync(filePath);
  hash.update(buffer);
  return hash.digest("hex");
}

function resolveDesktopDatabasePath(appDataDir = resolveDesktopAppDataDir()): string {
  return path.join(appDataDir, "data", DESKTOP_DATABASE_FILE_NAME);
}

function resolveDesktopDataStorageDir(appDataDir = resolveDesktopAppDataDir()): string {
  return path.join(appDataDir, "data", "storage");
}

function resolveDesktopGeneratedImagesDir(appDataDir = resolveDesktopAppDataDir()): string {
  return path.join(appDataDir, "storage", "generated-images");
}

export function resolveDesktopFullBackupRoot(appDataDir = resolveDesktopAppDataDir()): string {
  return path.join(appDataDir, "backups", "full-restores");
}

function normalizeArchivePath(rawName: string): string {
  const normalized = rawName.replace(/\\/g, "/");
  if (!normalized || normalized.includes("\0") || normalized.startsWith("/") || /^[a-zA-Z]:/.test(normalized)) {
    throw new Error(`Unsafe backup entry path: ${rawName}`);
  }
  const segments = normalized.split("/");
  if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) {
    throw new Error(`Unsafe backup entry path: ${rawName}`);
  }
  return normalized;
}

function isAllowedBackupEntryPath(normalizedName: string): boolean {
  return normalizedName === "manifest.json"
    || normalizedName === "data/dev.db"
    || normalizedName.startsWith("data/storage/")
    || normalizedName.startsWith("storage/generated-images/");
}

function writeZipArchive(targetPath: string, entries: ZipWriteEntry[]): void {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const fd = fs.openSync(targetPath, "w");
  const centralRecords: Buffer[] = [];
  let offset = 0;
  let totalUncompressed = 0;

  try {
    for (const entry of entries) {
      const normalizedName = normalizeArchivePath(entry.name);
      const nameBytes = Buffer.from(normalizedName, "utf8");
      const rawData = entry.data ?? fs.readFileSync(entry.sourcePath!);
      totalUncompressed += rawData.length;
      checkBackupLimits(entries.length, totalUncompressed);
      const crc = computeCrc32(rawData);
      const method = entry.compress ? 8 : 0;
      const payload = entry.compress ? zlib.deflateRawSync(rawData, { level: 6 }) : rawData;

      if (offset + 30 + nameBytes.length + payload.length >= 0xffffffff || rawData.length >= 0xffffffff) {
        throw new BackupLimitError("size");
      }

      const localHeader = Buffer.alloc(30 + nameBytes.length);
      localHeader.writeUInt32LE(0x04034b50, 0);
      localHeader.writeUInt16LE(20, 4); // version needed
      localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
      localHeader.writeUInt16LE(method, 8);
      localHeader.writeUInt16LE(0, 10);
      localHeader.writeUInt16LE(0, 12);
      localHeader.writeUInt32LE(crc, 14);
      localHeader.writeUInt32LE(payload.length, 18);
      localHeader.writeUInt32LE(rawData.length, 22);
      localHeader.writeUInt16LE(nameBytes.length, 26);
      localHeader.writeUInt16LE(0, 28);
      nameBytes.copy(localHeader, 30);

      fs.writeFileSync(fd, localHeader);
      if (payload.length > 0) {
        fs.writeFileSync(fd, payload);
      }

      const central = Buffer.alloc(46 + nameBytes.length);
      central.writeUInt32LE(0x02014b50, 0);
      central.writeUInt16LE(20, 4);
      central.writeUInt16LE(20, 6);
      central.writeUInt16LE(0x0800, 8);
      central.writeUInt16LE(method, 10);
      central.writeUInt16LE(0, 12);
      central.writeUInt16LE(0, 14);
      central.writeUInt32LE(crc, 16);
      central.writeUInt32LE(payload.length, 20);
      central.writeUInt32LE(rawData.length, 24);
      central.writeUInt16LE(nameBytes.length, 28);
      central.writeUInt16LE(0, 30);
      central.writeUInt16LE(0, 32);
      central.writeUInt16LE(0, 34);
      central.writeUInt16LE(0, 36);
      central.writeUInt32LE(0, 38);
      central.writeUInt32LE(offset, 42);
      nameBytes.copy(central, 46);
      centralRecords.push(central);

      offset += localHeader.length + payload.length;
    }

    const centralBuffer = Buffer.concat(centralRecords);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(0, 4);
    eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(entries.length, 8);
    eocd.writeUInt16LE(entries.length, 10);
    eocd.writeUInt32LE(centralBuffer.length, 12);
    eocd.writeUInt32LE(offset, 16);
    eocd.writeUInt16LE(0, 20);

    if (centralBuffer.length > 0) {
      fs.writeFileSync(fd, centralBuffer);
    }
    fs.writeFileSync(fd, eocd);
  } finally {
    fs.closeSync(fd);
  }
}

function parseZipCentralDirectory(fd: number, fileSize: number): ParsedZipEntry[] {
  if (fileSize < 22) {
    throw new Error("The selected file is not a valid ZIP backup archive.");
  }

  const tailSize = Math.min(fileSize, 65557);
  const tailOffset = fileSize - tailSize;
  const tailBuffer = Buffer.alloc(tailSize);
  fs.readSync(fd, tailBuffer, 0, tailSize, tailOffset);

  let eocdPos = -1;
  for (let i = tailSize - 22; i >= 0; i -= 1) {
    if (tailBuffer.readUInt32LE(i) === 0x06054b50) {
      const commentLength = tailBuffer.readUInt16LE(i + 20);
      if (i + 22 + commentLength === tailSize) {
        eocdPos = i;
        break;
      }
    }
  }

  if (eocdPos < 0) {
    throw new Error("The selected file is not a valid ZIP backup archive.");
  }

  const totalEntries = tailBuffer.readUInt16LE(eocdPos + 10);
  const centralSize = tailBuffer.readUInt32LE(eocdPos + 12);
  const centralOffset = tailBuffer.readUInt32LE(eocdPos + 16);

  if (totalEntries === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) {
    throw new Error("Unsupported ZIP64 archive format.");
  }
  checkBackupLimits(totalEntries, 0);
  if (centralOffset + centralSize > fileSize) {
    throw new Error("Backup archive directory is truncated or corrupted.");
  }

  const centralBuffer = Buffer.alloc(centralSize);
  fs.readSync(fd, centralBuffer, 0, centralSize, centralOffset);

  const entries: ParsedZipEntry[] = [];
  const seenPaths = new Set<string>();
  let cursor = 0;
  let totalUncompressed = 0;

  for (let index = 0; index < totalEntries; index += 1) {
    if (cursor + 46 > centralBuffer.length || centralBuffer.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error("Backup archive central directory is corrupted.");
    }
    const method = centralBuffer.readUInt16LE(cursor + 10);
    const crc32 = centralBuffer.readUInt32LE(cursor + 16);
    const compressedSize = centralBuffer.readUInt32LE(cursor + 20);
    const uncompressedSize = centralBuffer.readUInt32LE(cursor + 24);
    const nameLength = centralBuffer.readUInt16LE(cursor + 28);
    const extraLength = centralBuffer.readUInt16LE(cursor + 30);
    const commentLength = centralBuffer.readUInt16LE(cursor + 32);
    const localHeaderOffset = centralBuffer.readUInt32LE(cursor + 42);

    const nameEnd = cursor + 46 + nameLength;
    if (nameEnd + extraLength + commentLength > centralBuffer.length) {
      throw new Error("Backup archive entry header is truncated.");
    }
    const rawName = centralBuffer.subarray(cursor + 46, nameEnd).toString("utf8");
    const normalizedName = normalizeArchivePath(rawName);
    const canonicalKey = normalizedName.toLowerCase();
    if (seenPaths.has(canonicalKey)) {
      throw new Error(`Duplicate file entry in backup archive: ${normalizedName}`);
    }
    seenPaths.add(canonicalKey);
    if (!isAllowedBackupEntryPath(normalizedName)) {
      throw new Error(`Unexpected file in backup archive: ${normalizedName}`);
    }
    if (method !== 0 && method !== 8) {
      throw new Error(`Unsupported compression method (${method}) for ${normalizedName}.`);
    }

    totalUncompressed += uncompressedSize;
    checkBackupLimits(totalEntries, totalUncompressed);

    entries.push({
      name: normalizedName,
      method,
      crc32,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });

    cursor = nameEnd + extraLength + commentLength;
  }

  return entries;
}

function readZipEntryData(
  fd: number,
  fileSize: number,
  entry: ParsedZipEntry,
  maxAllowedBytes = MAX_ZIP_UNCOMPRESSED_BYTES,
): Buffer {
  if (entry.localHeaderOffset + 30 > fileSize) {
    throw new Error(`Corrupted entry header for ${entry.name}.`);
  }
  const localHeader = Buffer.alloc(30);
  fs.readSync(fd, localHeader, 0, 30, entry.localHeaderOffset);
  if (localHeader.readUInt32LE(0) !== 0x04034b50) {
    throw new Error(`Invalid local header signature for ${entry.name}.`);
  }
  const localNameLen = localHeader.readUInt16LE(26);
  const localExtraLen = localHeader.readUInt16LE(28);
  const dataOffset = entry.localHeaderOffset + 30 + localNameLen + localExtraLen;
  if (dataOffset + entry.compressedSize > fileSize) {
    throw new Error(`Truncated payload for ${entry.name}.`);
  }

  const effectiveLimit = Math.min(entry.uncompressedSize, Math.max(0, maxAllowedBytes));
  if (entry.uncompressedSize > maxAllowedBytes) {
    throw new Error("Backup archive exceeds maximum allowed uncompressed size.");
  }

  const compressed = Buffer.alloc(entry.compressedSize);
  if (entry.compressedSize > 0) {
    fs.readSync(fd, compressed, 0, entry.compressedSize, dataOffset);
  }
  const data = entry.method === 0
    ? compressed
    : zlib.inflateRawSync(compressed, { maxOutputLength: Math.max(1, effectiveLimit) });
  if (data.length !== entry.uncompressedSize) {
    throw new Error(`Size mismatch while reading ${entry.name}.`);
  }
  if (computeCrc32(data) !== entry.crc32) {
    throw new Error(`Checksum mismatch while reading ${entry.name}.`);
  }
  return data;
}

function ensureSqliteHeader(filePath: string): boolean {
  try {
    const fd = fs.openSync(filePath, "r");
    try {
      const header = Buffer.alloc(SQLITE_HEADER.length);
      const bytesRead = fs.readSync(fd, header, 0, header.length, 0);
      return bytesRead === SQLITE_HEADER.length && header.equals(SQLITE_HEADER);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return false;
  }
}

function tableExists(database: SqliteDatabase, tableName: string): boolean {
  const row = database.prepare(
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1`,
  ).get(tableName);
  return row != null;
}

function countRows(database: SqliteDatabase, tableName: string): number {
  if (!tableExists(database, tableName)) {
    return 0;
  }
  const row = database.prepare(`SELECT COUNT(*) AS count FROM "${tableName}"`).get();
  const count = Number(row?.count ?? 0);
  return Number.isFinite(count) ? count : 0;
}

function inspectSqliteFile(filePath: string): { valid: boolean; novelCount: number; outlineCount: number } {
  if (!fs.existsSync(filePath) || !ensureSqliteHeader(filePath)) {
    return { valid: false, novelCount: 0, outlineCount: 0 };
  }
  let database: SqliteDatabase | null = null;
  try {
    database = new BetterSqlite3(filePath, { readonly: true, fileMustExist: true });
    const hasKnown = KNOWN_APPLICATION_TABLES.some((tableName) => tableExists(database!, tableName));
    if (!hasKnown) {
      return { valid: false, novelCount: 0, outlineCount: 0 };
    }
    return {
      valid: true,
      novelCount: countRows(database, "Novel"),
      outlineCount: countRows(database, "OutlineProject"),
    };
  } catch (error) {
    logDesktopError("desktop.data-backup.db-inspect", error);
    return { valid: false, novelCount: 0, outlineCount: 0 };
  } finally {
    database?.close();
  }
}

function collectDirectoryFiles(rootDir: string, archivePrefix: string): Array<{ archiveName: string; absolutePath: string; size: number }> {
  if (!fs.existsSync(rootDir)) {
    return [];
  }
  const collected: Array<{ archiveName: string; absolutePath: string; size: number }> = [];
  const walk = (currentDir: string, relativePrefix: string): void => {
    const dirents = fs.readdirSync(currentDir, { withFileTypes: true });
    for (const dirent of dirents) {
      if (dirent.isSymbolicLink()) {
        continue;
      }
      const absolutePath = path.join(currentDir, dirent.name);
      const nextRelative = relativePrefix ? `${relativePrefix}/${dirent.name}` : dirent.name;
      if (dirent.isDirectory()) {
        walk(absolutePath, nextRelative);
      } else if (dirent.isFile()) {
        const size = fs.statSync(absolutePath).size;
        collected.push({
          archiveName: `${archivePrefix}/${nextRelative}`,
          absolutePath,
          size,
        });
      }
    }
  };
  walk(rootDir, "");
  return collected;
}

function parseManifest(raw: Buffer): DesktopDataBackupManifest {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.toString("utf8"));
  } catch {
    throw new Error("Backup manifest.json is not valid JSON.");
  }
  if (!parsed || typeof parsed !== "object") {
    throw new Error("Backup manifest.json is malformed.");
  }
  const record = parsed as Partial<DesktopDataBackupManifest>;
  if (record.format !== BACKUP_FORMAT || record.formatVersion !== BACKUP_FORMAT_VERSION) {
    throw new Error("The selected archive is not a supported Biz Novel Studio backup package.");
  }
  if (!record.database || record.database.path !== "data/dev.db" || typeof record.database.sha256 !== "string") {
    throw new Error("Backup manifest is missing database verification metadata.");
  }
  return record as DesktopDataBackupManifest;
}

export function getDesktopDataBackupSnapshot(appDataDir = resolveDesktopAppDataDir()): DesktopDataBackupSnapshot {
  const databasePath = resolveDesktopDatabasePath(appDataDir);
  const databaseExists = fs.existsSync(databasePath);
  const databaseBytes = databaseExists ? fs.statSync(databasePath).size : 0;
  const dbInfo = databaseExists ? inspectSqliteFile(databasePath) : { valid: false, novelCount: 0, outlineCount: 0 };
  const imageFiles = collectDirectoryFiles(resolveDesktopGeneratedImagesDir(appDataDir), "storage/generated-images");
  const dataStorageFiles = collectDirectoryFiles(resolveDesktopDataStorageDir(appDataDir), "data/storage");

  return {
    appDataDir,
    databasePath,
    databaseExists,
    databaseBytes,
    novelCount: dbInfo.novelCount,
    outlineCount: dbInfo.outlineCount,
    imageFileCount: imageFiles.length,
    imageBytes: imageFiles.reduce((sum, file) => sum + file.size, 0),
    dataStorageFileCount: dataStorageFiles.length,
    backupDirectory: resolveDesktopFullBackupRoot(appDataDir),
  };
}

export async function exportDesktopDataBackup(
  targetZipPath: string,
  options: { appVersion?: string; appDataDir?: string } = {},
): Promise<DesktopDataBackupExportResult> {
  const appDataDir = options.appDataDir ?? resolveDesktopAppDataDir();
  const databasePath = resolveDesktopDatabasePath(appDataDir);
  if (!fs.existsSync(databasePath)) {
    throw new Error(`Current desktop database does not exist: ${databasePath}`);
  }

  const normalizedTarget = path.resolve(targetZipPath.trim());
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "ai-novel-backup-export-"));
  const tempDbPath = path.join(tempDir, DESKTOP_DATABASE_FILE_NAME);

  try {
    // Use SQLite Online Backup API so WAL-mode writes are safely captured in a single consistent snapshot.
    const sourceDb = new BetterSqlite3(databasePath, { readonly: true, fileMustExist: true });
    try {
      await sourceDb.backup(tempDbPath);
    } finally {
      sourceDb.close();
    }

    const dbInfo = inspectSqliteFile(tempDbPath);
    if (!dbInfo.valid) {
      throw new Error("Exported database snapshot failed integrity validation.");
    }

    const dbBytes = fs.statSync(tempDbPath).size;
    const imageFiles = collectDirectoryFiles(resolveDesktopGeneratedImagesDir(appDataDir), "storage/generated-images");
    const dataStorageFiles = collectDirectoryFiles(resolveDesktopDataStorageDir(appDataDir), "data/storage");
    const assets = [...dataStorageFiles, ...imageFiles];
    const bytesBeforeManifest = assets.reduce((sum, file) => sum + file.size, dbBytes);
    checkBackupLimits(assets.length + 2, bytesBeforeManifest);
    const dbSha256 = computeFileSha256(tempDbPath);
    const exportedAt = new Date().toISOString();

    const manifest: DesktopDataBackupManifest = {
      format: BACKUP_FORMAT,
      formatVersion: BACKUP_FORMAT_VERSION,
      exportedAt,
      appVersion: options.appVersion ?? "0.0.0",
      platform: `${process.platform}-${process.arch}`,
      database: {
        path: "data/dev.db",
        bytes: dbBytes,
        sha256: dbSha256,
      },
      counts: {
        novels: dbInfo.novelCount,
        outlines: dbInfo.outlineCount,
        imageFiles: imageFiles.length,
        dataStorageFiles: dataStorageFiles.length,
      },
    };

    const manifestData = Buffer.from(JSON.stringify(manifest, null, 2), "utf8");
    checkBackupLimits(assets.length + 2, bytesBeforeManifest + manifestData.length);
    const zipEntries: ZipWriteEntry[] = [
      {
        name: "manifest.json",
        data: manifestData,
        compress: true,
      },
      {
        name: "data/dev.db",
        sourcePath: tempDbPath,
        compress: true,
      },
      ...assets.map((file) => ({
        name: file.archiveName,
        sourcePath: file.absolutePath,
        compress: !PRECOMPRESSED_EXTENSIONS.has(path.extname(file.absolutePath).toLowerCase()),
      })),
    ];

    // Validate on the target filesystem before replacing any existing backup.
    fs.mkdirSync(path.dirname(normalizedTarget), { recursive: true });
    const stagingDir = fs.mkdtempSync(path.join(path.dirname(normalizedTarget), ".novel-backup-"));
    const tempZipPath = path.join(stagingDir, "backup.zip");
    let archiveBytes: number;
    try {
      writeZipArchive(tempZipPath, zipEntries);
      archiveBytes = inspectDesktopDataBackup(tempZipPath).archiveBytes;
      fs.renameSync(tempZipPath, normalizedTarget);
    } finally {
      fs.rmSync(tempZipPath, { force: true });
      fs.rmdirSync(stagingDir);
    }

    appendDesktopLog(
      "desktop.data-backup",
      `Exported full data backup to ${normalizedTarget} (${archiveBytes} bytes, novels=${dbInfo.novelCount}, images=${imageFiles.length}).`,
    );

    return {
      filePath: normalizedTarget,
      archiveBytes,
      exportedAt,
      novelCount: dbInfo.novelCount,
      outlineCount: dbInfo.outlineCount,
      imageFileCount: imageFiles.length,
      dataStorageFileCount: dataStorageFiles.length,
    };
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

export function inspectDesktopDataBackup(zipPath: string): DesktopDataBackupInspection {
  const normalizedPath = path.resolve(zipPath.trim());
  if (!fs.existsSync(normalizedPath)) {
    throw new Error(`The selected backup file does not exist: ${normalizedPath}`);
  }
  const archiveBytes = fs.statSync(normalizedPath).size;
  const fd = fs.openSync(normalizedPath, "r");
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "ai-novel-backup-inspect-"));

  try {
    const entries = parseZipCentralDirectory(fd, archiveBytes);
    const manifestEntry = entries.find((entry) => entry.name === "manifest.json");
    const dbEntry = entries.find((entry) => entry.name === "data/dev.db");
    if (!manifestEntry || !dbEntry) {
      throw new Error("Backup archive is missing manifest.json or data/dev.db.");
    }

    const manifest = parseManifest(readZipEntryData(fd, archiveBytes, manifestEntry));
    const dbData = readZipEntryData(fd, archiveBytes, dbEntry);
    const tempDbPath = path.join(tempDir, DESKTOP_DATABASE_FILE_NAME);
    fs.writeFileSync(tempDbPath, dbData);

    const actualSha256 = crypto.createHash("sha256").update(dbData).digest("hex");
    if (actualSha256 !== manifest.database.sha256) {
      throw new Error("Backup database checksum verification failed. The archive may be corrupted.");
    }

    const dbInfo = inspectSqliteFile(tempDbPath);
    if (!dbInfo.valid) {
      throw new Error("The database inside the backup archive is not a valid Biz Novel Studio database.");
    }

    const imageEntries = entries.filter((entry) => entry.name.startsWith("storage/generated-images/"));
    const dataStorageEntries = entries.filter((entry) => entry.name.startsWith("data/storage/"));

    return {
      filePath: normalizedPath,
      archiveBytes,
      exportedAt: manifest.exportedAt,
      appVersion: manifest.appVersion,
      platform: manifest.platform,
      databaseBytes: dbData.length,
      novelCount: dbInfo.novelCount,
      outlineCount: dbInfo.outlineCount,
      imageFileCount: imageEntries.length,
      dataStorageFileCount: dataStorageEntries.length,
    };
  } finally {
    fs.closeSync(fd);
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

export function extractPendingBackupRestorePath(argv: string[] = process.argv): string | null {
  const pendingArg = argv.find((argument) => argument.startsWith(RESTORE_BACKUP_ARG_PREFIX));
  if (!pendingArg) {
    return null;
  }
  const rawPath = pendingArg.slice(RESTORE_BACKUP_ARG_PREFIX.length).trim();
  return rawPath ? path.resolve(rawPath) : null;
}

export function createBackupRestoreRelaunchArgs(zipPath: string, argv: string[] = process.argv): string[] {
  const sanitizedArgs = createSanitizedRelaunchArgs(argv);
  return [...sanitizedArgs, `${RESTORE_BACKUP_ARG_PREFIX}${path.resolve(zipPath.trim())}`];
}

function createPreRestoreBackup(appDataDir: string): FullStateBackup | null {
  const databasePath = resolveDesktopDatabasePath(appDataDir);
  const dataStorageDir = resolveDesktopDataStorageDir(appDataDir);
  const generatedImagesDir = resolveDesktopGeneratedImagesDir(appDataDir);

  const hasDatabase = DATABASE_SIDE_CAR_SUFFIXES.some((suffix) => fs.existsSync(`${databasePath}${suffix}`));
  const hasDataStorage = fs.existsSync(dataStorageDir);
  const hasGeneratedImages = fs.existsSync(generatedImagesDir);

  if (!hasDatabase && !hasDataStorage && !hasGeneratedImages) {
    return null;
  }

  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backupDirectory = path.join(resolveDesktopFullBackupRoot(appDataDir), `desktop-backup-before-restore-${timestamp}`);
  fs.mkdirSync(backupDirectory, { recursive: true });

  if (hasDatabase) {
    const dbBackupDir = path.join(backupDirectory, "data");
    fs.mkdirSync(dbBackupDir, { recursive: true });
    for (const suffix of DATABASE_SIDE_CAR_SUFFIXES) {
      const sourcePath = `${databasePath}${suffix}`;
      if (!fs.existsSync(sourcePath)) continue;
      fs.copyFileSync(sourcePath, path.join(dbBackupDir, `${DESKTOP_DATABASE_FILE_NAME}${suffix}`));
    }
    if (fs.existsSync(databasePath)) {
      const sourceSize = fs.statSync(databasePath).size;
      const backupDbPath = path.join(dbBackupDir, DESKTOP_DATABASE_FILE_NAME);
      const backupSize = fs.existsSync(backupDbPath) ? fs.statSync(backupDbPath).size : -1;
      if (sourceSize !== backupSize) {
        throw new Error(`Pre-restore database backup verification failed at ${backupDbPath}.`);
      }
    }
  }

  if (hasDataStorage) {
    fs.cpSync(dataStorageDir, path.join(backupDirectory, "data", "storage"), { recursive: true });
  }

  if (hasGeneratedImages) {
    fs.cpSync(generatedImagesDir, path.join(backupDirectory, "storage", "generated-images"), { recursive: true });
  }

  return {
    backupDirectory,
    hadDatabase: hasDatabase,
    hadDataStorage: hasDataStorage,
    hadGeneratedImages: hasGeneratedImages,
  };
}

function removeDatabaseFiles(databasePath: string): void {
  for (const suffix of DATABASE_SIDE_CAR_SUFFIXES) {
    const targetPath = `${databasePath}${suffix}`;
    if (fs.existsSync(targetPath)) {
      fs.rmSync(targetPath, { force: true });
    }
  }
}

function rollbackFromPreRestoreBackup(backup: FullStateBackup, appDataDir: string): void {
  const databasePath = resolveDesktopDatabasePath(appDataDir);
  const dataStorageDir = resolveDesktopDataStorageDir(appDataDir);
  const generatedImagesDir = resolveDesktopGeneratedImagesDir(appDataDir);

  removeDatabaseFiles(databasePath);
  if (backup.hadDatabase) {
    fs.mkdirSync(path.dirname(databasePath), { recursive: true });
    for (const suffix of DATABASE_SIDE_CAR_SUFFIXES) {
      const sourcePath = path.join(backup.backupDirectory, "data", `${DESKTOP_DATABASE_FILE_NAME}${suffix}`);
      if (fs.existsSync(sourcePath)) {
        fs.copyFileSync(sourcePath, `${databasePath}${suffix}`);
      }
    }
  }

  fs.rmSync(dataStorageDir, { recursive: true, force: true });
  if (backup.hadDataStorage) {
    const backupStorage = path.join(backup.backupDirectory, "data", "storage");
    if (fs.existsSync(backupStorage)) {
      fs.cpSync(backupStorage, dataStorageDir, { recursive: true });
    }
  }

  fs.rmSync(generatedImagesDir, { recursive: true, force: true });
  if (backup.hadGeneratedImages) {
    const backupImages = path.join(backup.backupDirectory, "storage", "generated-images");
    if (fs.existsSync(backupImages)) {
      fs.cpSync(backupImages, generatedImagesDir, { recursive: true });
    }
  }
}

export function restoreDesktopDataBackupFromPath(
  zipPath: string,
  appDataDir = resolveDesktopAppDataDir(),
): DesktopDataBackupRestoreResult {
  const inspection = inspectDesktopDataBackup(zipPath);
  const stagingDir = fs.mkdtempSync(path.join(os.tmpdir(), "ai-novel-backup-restore-"));
  const fd = fs.openSync(inspection.filePath, "r");

  try {
    const entries = parseZipCentralDirectory(fd, inspection.archiveBytes);
    let remainingBytes = MAX_ZIP_UNCOMPRESSED_BYTES;
    for (const entry of entries) {
      if (entry.name === "manifest.json") continue;
      const data = readZipEntryData(fd, inspection.archiveBytes, entry, remainingBytes);
      remainingBytes -= data.length;
      const outputPath = path.join(stagingDir, ...entry.name.split("/"));
      fs.mkdirSync(path.dirname(outputPath), { recursive: true });
      fs.writeFileSync(outputPath, data);
    }
  } finally {
    fs.closeSync(fd);
  }

  const backup = createPreRestoreBackup(appDataDir);
  const databasePath = resolveDesktopDatabasePath(appDataDir);
  const dataStorageDir = resolveDesktopDataStorageDir(appDataDir);
  const generatedImagesDir = resolveDesktopGeneratedImagesDir(appDataDir);

  appendDesktopLog(
    "desktop.data-backup",
    `Restoring full data backup from ${inspection.filePath} into ${appDataDir}.`,
  );

  try {
    const stagedDbPath = path.join(stagingDir, "data", DESKTOP_DATABASE_FILE_NAME);
    const stagedDataStorageDir = path.join(stagingDir, "data", "storage");
    const stagedGeneratedImagesDir = path.join(stagingDir, "storage", "generated-images");

    fs.mkdirSync(path.dirname(databasePath), { recursive: true });
    removeDatabaseFiles(databasePath);
    fs.copyFileSync(stagedDbPath, databasePath);

    fs.rmSync(dataStorageDir, { recursive: true, force: true });
    if (fs.existsSync(stagedDataStorageDir)) {
      fs.cpSync(stagedDataStorageDir, dataStorageDir, { recursive: true });
    }

    fs.rmSync(generatedImagesDir, { recursive: true, force: true });
    if (fs.existsSync(stagedGeneratedImagesDir)) {
      fs.cpSync(stagedGeneratedImagesDir, generatedImagesDir, { recursive: true });
    }

    const restoredInfo = inspectSqliteFile(databasePath);
    if (!restoredInfo.valid) {
      throw new Error("Restored database failed integrity verification.");
    }

    appendDesktopLog(
      "desktop.data-backup",
      `Full data backup restore finished. backup=${backup?.backupDirectory ?? "none"}, images=${inspection.imageFileCount}.`,
    );

    return {
      restoredFrom: inspection.filePath,
      restoredTo: appDataDir,
      backupDirectory: backup?.backupDirectory ?? null,
      imageFileCount: inspection.imageFileCount,
      dataStorageFileCount: inspection.dataStorageFileCount,
    };
  } catch (error) {
    if (backup) {
      try {
        rollbackFromPreRestoreBackup(backup, appDataDir);
        appendDesktopLog(
          "desktop.data-backup",
          `Full data backup restore failed. Rolled back from ${backup.backupDirectory}.`,
          "warn",
        );
      } catch (rollbackError) {
        logDesktopError("desktop.data-backup.rollback", rollbackError);
      }
    }
    throw error;
  } finally {
    fs.rmSync(stagingDir, { recursive: true, force: true });
  }
}
