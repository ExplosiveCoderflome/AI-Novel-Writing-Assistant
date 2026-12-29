import fs from "node:fs";
import path from "node:path";
import {
  formatDiagnosticsIssueReport,
  sanitizeDiagnosticRecord,
  summarizeDiagnosticRecords,
  type DiagnosticRequestRecord,
  type DiagnosticsExportMeta,
  type DiagnosticsSummary,
} from "@ai-novel/shared/diagnostics";
import { resolveLogsRoot } from "../../runtime/appPaths";

const DEFAULT_MAX_RECORDS = 200;
const STORE_FILENAME = "diagnostics-requests.ndjson";

export interface LocalDiagnosticStoreOptions {
  filePath?: string;
  maxRecords?: number;
  persist?: boolean;
}

export class LocalDiagnosticStore {
  private readonly filePath: string | null;
  private readonly maxRecords: number;
  private readonly persist: boolean;
  private records: DiagnosticRequestRecord[] = [];
  private persistedLines = 0;
  private loaded = false;

  constructor(options: LocalDiagnosticStoreOptions = {}) {
    this.maxRecords = Math.max(10, Math.min(1000, options.maxRecords ?? DEFAULT_MAX_RECORDS));
    this.persist = options.persist !== false;
    this.filePath = this.persist
      ? options.filePath ?? path.join(resolveLogsRoot(), STORE_FILENAME)
      : null;
  }

  private ensureLoaded(): void {
    if (this.loaded) {
      return;
    }
    this.loaded = true;
    if (!this.filePath) {
      return;
    }
    try {
      if (!fs.existsSync(this.filePath)) {
        return;
      }
      const raw = fs.readFileSync(this.filePath, "utf8");
      const lines = raw.split(/\r?\n/).filter(Boolean);
      const loadedRecords: DiagnosticRequestRecord[] = [];
      for (const line of lines.slice(-this.maxRecords)) {
        try {
          const parsed: unknown = JSON.parse(line);
          if (parsed && typeof parsed === "object") {
            loadedRecords.push(sanitizeDiagnosticRecord(parsed as DiagnosticRequestRecord));
          }
        } catch {
          // Skip malformed lines without failing startup or export.
        }
      }
      this.records = loadedRecords;
      this.persistedLines = lines.length;
    } catch {
      // Unreadable disk log should never block runtime requests.
    }
  }

  private compactIfNeeded(): void {
    if (!this.filePath || this.persistedLines <= this.maxRecords * 2) {
      return;
    }
    try {
      const directory = path.dirname(this.filePath);
      fs.mkdirSync(directory, { recursive: true });
      const tempPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
      const content = this.records.map((entry) => JSON.stringify(entry)).join("\n");
      fs.writeFileSync(tempPath, content ? `${content}\n` : "", "utf8");
      fs.renameSync(tempPath, this.filePath);
      this.persistedLines = this.records.length;
    } catch {
      // Best-effort compaction.
    }
  }

  record(entry: DiagnosticRequestRecord, extraSecrets: readonly string[] = []): DiagnosticRequestRecord {
    this.ensureLoaded();
    const sanitized = sanitizeDiagnosticRecord(entry, extraSecrets);
    this.records.push(sanitized);
    if (this.records.length > this.maxRecords) {
      this.records = this.records.slice(-this.maxRecords);
    }
    if (this.filePath) {
      try {
        fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
        fs.appendFileSync(this.filePath, `${JSON.stringify(sanitized)}\n`, "utf8");
        this.persistedLines += 1;
        this.compactIfNeeded();
      } catch {
        // Disk write failures must not interrupt model requests.
      }
    }
    return sanitized;
  }

  listRecent(limit = this.maxRecords): DiagnosticRequestRecord[] {
    this.ensureLoaded();
    const bounded = Math.max(1, Math.min(this.maxRecords, limit));
    return this.records.slice(-bounded).reverse();
  }

  getSummary(): DiagnosticsSummary {
    this.ensureLoaded();
    return summarizeDiagnosticRecords(this.records);
  }

  exportMarkdown(meta: DiagnosticsExportMeta): string {
    this.ensureLoaded();
    return formatDiagnosticsIssueReport({
      meta,
      records: this.records,
      maxRows: 100,
    });
  }

  clear(): void {
    this.records = [];
    this.persistedLines = 0;
    this.loaded = true;
    if (this.filePath) {
      try {
        fs.rmSync(this.filePath, { force: true });
      } catch {
        // Ignore cleanup failures.
      }
    }
  }
}

export const localDiagnosticStore = new LocalDiagnosticStore();
