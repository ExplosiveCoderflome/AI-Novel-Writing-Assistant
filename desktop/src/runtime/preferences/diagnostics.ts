import fs from "node:fs";
import path from "node:path";
import { resolveDesktopAppDataDir } from "../paths";

const DIAGNOSTICS_PREFERENCE_VERSION = 1;
const DIAGNOSTICS_PREFERENCE_FILE = "diagnostics.json";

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
  const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  const payload = JSON.stringify({ version: DIAGNOSTICS_PREFERENCE_VERSION, enabled: Boolean(preference.enabled) }, null, 2);
  fs.writeFileSync(tempPath, `${payload}\n`, "utf8");
  fs.renameSync(tempPath, filePath);
  return { enabled: Boolean(preference.enabled) };
}
