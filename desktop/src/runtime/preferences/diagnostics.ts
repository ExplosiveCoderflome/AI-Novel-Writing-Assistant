import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { resolveDesktopAppDataDir } from "../paths";

const DIAGNOSTICS_PREFERENCE_VERSION = 1;
const DIAGNOSTICS_PREFERENCE_FILE = "diagnostics.json";
const RETRYABLE_RENAME_CODES = new Set(["EPERM", "EACCES", "EBUSY"]);
const MAX_RENAME_ATTEMPTS = 5;
const RENAME_BACKOFF_BASE_MS = 15;
const SLEEP_ARRAY = new Int32Array(new SharedArrayBuffer(4));

function sleepSync(ms: number): void {
  Atomics.wait(SLEEP_ARRAY, 0, 0, ms);
}

function renameWithRetry(tempPath: string, filePath: string): void {
  let lastError: unknown;
  for (let attempt = 1; attempt <= MAX_RENAME_ATTEMPTS; attempt += 1) {
    try {
      fs.renameSync(tempPath, filePath);
      return;
    } catch (error) {
      lastError = error;
      const code = (error as NodeJS.ErrnoException | undefined)?.code;
      if (!code || !RETRYABLE_RENAME_CODES.has(code) || attempt === MAX_RENAME_ATTEMPTS) {
        break;
      }
      sleepSync(RENAME_BACKOFF_BASE_MS * attempt);
    }
  }
  try {
    fs.unlinkSync(tempPath);
  } catch {
    // Ignore cleanup error when propagating the original rename failure.
  }
  throw lastError;
}

export interface DesktopDiagnosticsPreference {
  enabled: boolean;
}

function resolvePreferencePath(appDataDir = resolveDesktopAppDataDir()): string {
  return path.join(appDataDir, "preferences", DIAGNOSTICS_PREFERENCE_FILE);
}

export function readDesktopDiagnosticsPreference(appDataDir = resolveDesktopAppDataDir()): DesktopDiagnosticsPreference {
  try {
    const raw = fs.readFileSync(resolvePreferencePath(appDataDir), "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && "enabled" in parsed && typeof parsed.enabled === "boolean") {
      return { enabled: parsed.enabled };
    }
  } catch {
    // Missing or invalid preference keeps anonymous diagnostics strictly OFF.
  }
  return { enabled: false };
}

export function writeDesktopDiagnosticsPreference(
  preference: DesktopDiagnosticsPreference,
  appDataDir = resolveDesktopAppDataDir(),
): DesktopDiagnosticsPreference {
  const filePath = resolvePreferencePath(appDataDir);
  const directory = path.dirname(filePath);
  fs.mkdirSync(directory, { recursive: true });
  const tempPath = `${filePath}.${process.pid}.${Date.now()}.${crypto.randomUUID()}.tmp`;
  const payload = JSON.stringify({ version: DIAGNOSTICS_PREFERENCE_VERSION, enabled: Boolean(preference.enabled) }, null, 2);
  fs.writeFileSync(tempPath, `${payload}\n`, "utf8");
  renameWithRetry(tempPath, filePath);
  return { enabled: Boolean(preference.enabled) };
}
