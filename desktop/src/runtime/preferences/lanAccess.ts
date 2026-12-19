import fs from "node:fs";
import path from "node:path";
import { resolveDesktopAppDataDir } from "../paths";

const LAN_ACCESS_PREFERENCE_VERSION = 1;
const LAN_ACCESS_PREFERENCE_FILE = "lan-access.json";

export interface DesktopLanAccessPreference {
  enabled: boolean;
}

function resolvePreferencePath(): string {
  return path.join(resolveDesktopAppDataDir(), "preferences", LAN_ACCESS_PREFERENCE_FILE);
}

export function readDesktopLanAccessPreference(): DesktopLanAccessPreference {
  try {
    const raw = fs.readFileSync(resolvePreferencePath(), "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && "enabled" in parsed && typeof parsed.enabled === "boolean") {
      return { enabled: parsed.enabled };
    }
  } catch {
    // A missing or invalid preference keeps the safe local-only default.
  }
  return { enabled: false };
}

export function writeDesktopLanAccessPreference(preference: DesktopLanAccessPreference): DesktopLanAccessPreference {
  const filePath = resolvePreferencePath();
  const directory = path.dirname(filePath);
  fs.mkdirSync(directory, { recursive: true });
  const tempPath = `${filePath}.${process.pid}.tmp`;
  const payload = JSON.stringify({ version: LAN_ACCESS_PREFERENCE_VERSION, enabled: preference.enabled }, null, 2);
  fs.writeFileSync(tempPath, `${payload}\n`, "utf8");
  fs.renameSync(tempPath, filePath);
  return { enabled: preference.enabled };
}

