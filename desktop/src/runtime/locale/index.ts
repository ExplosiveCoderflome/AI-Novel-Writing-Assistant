import fs from "node:fs";
import path from "node:path";
import chinese from "./zh-CN";
import english from "./en";

export type DesktopUiLocale = "zh-CN" | "en";
type MessageKey = keyof typeof chinese;

/** The native process owns only its UI preference; writing data and server settings are separate. */
export function createDesktopLocalePreference(directory: string) {
  const file = path.join(directory, "ui-locale.json");
  const temporaryFile = `${file}.tmp`;
  let locale: DesktopUiLocale = "zh-CN";
  try {
    const preference: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
    if (preference && typeof preference === "object" && "uiLocale" in preference && preference.uiLocale === "en") locale = "en";
  } catch {
    // A missing or unreadable UI preference must never prevent desktop startup.
  }

  return {
    get: (): DesktopUiLocale => locale,
    set(value: unknown): boolean {
      if (value !== "en" && value !== "zh-CN") return false;
      locale = value;
      try {
        fs.mkdirSync(directory, { recursive: true });
        fs.writeFileSync(temporaryFile, JSON.stringify({ uiLocale: locale }) + "\n", { mode: 0o600 });
        fs.renameSync(temporaryFile, file);
        return true;
      } catch {
        try { fs.unlinkSync(temporaryFile); } catch { /* No temporary preference to remove. */ }
        return false;
      }
    },
    text(key: MessageKey, params: Record<string, string | number> = {}): string {
      const message: string = (locale === "en" ? english : chinese)[key];
      return message.replace(/{{(\w+)}}/g, (placeholder, name: string) => Object.hasOwn(params, name) ? String(params[name]) : placeholder);
    },
  };
}
