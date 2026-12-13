import fs from "node:fs";
import path from "node:path";
import chinese from "./zh-CN";
import english from "./en";

export type DesktopUiLocale = "zh-CN" | "en";
type MessageKey = keyof typeof chinese;

export interface DesktopLocalePreferenceOptions {
  systemLocales?: readonly unknown[] | null;
}

/**
 * Resolve the initial desktop UI locale from OS preferred languages on first launch.
 * Any Chinese variant (`zh`, `zh-CN`, `zh-Hans`, `zh-TW`, `zh-HK`, etc.) maps to `zh-CN`.
 * English and other recognized non-Chinese locales map to `en`; missing, empty, or
 * POSIX/C locales safely fall back to `zh-CN`.
 */
export function resolveDesktopSystemLocale(languages?: readonly unknown[] | null): DesktopUiLocale {
  if (!languages || languages.length === 0) return "zh-CN";
  let sawRecognizedOther = false;
  for (const raw of languages) {
    if (typeof raw !== "string") continue;
    const tag = raw.trim().split(".")[0].split("@")[0].toLowerCase().replaceAll("_", "-");
    if (!tag || tag === "c" || tag === "posix") continue;
    if (tag === "zh" || tag.startsWith("zh-")) return "zh-CN";
    if (tag === "en" || tag.startsWith("en-")) return "en";
    if (/^[a-z]{2,3}(?:-[a-z0-9]{1,8})*$/.test(tag)) {
      sawRecognizedOther = true;
    }
  }
  return sawRecognizedOther ? "en" : "zh-CN";
}

/** The native process owns only its UI preference; writing data and server settings are separate. */
export function createDesktopLocalePreference(directory: string, options: DesktopLocalePreferenceOptions = {}) {
  const file = path.join(directory, "ui-locale.json");
  const temporaryFile = `${file}.tmp`;
  let locale: DesktopUiLocale = "zh-CN";
  let hasSavedPreference = false;
  try {
    const preference: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
    if (preference && typeof preference === "object" && "uiLocale" in preference) {
      if (preference.uiLocale === "en" || preference.uiLocale === "zh-CN") {
        locale = preference.uiLocale;
        hasSavedPreference = true;
      }
    }
  } catch {
    // A missing or unreadable UI preference must never prevent desktop startup.
  }
  if (!hasSavedPreference && options.systemLocales) {
    locale = resolveDesktopSystemLocale(options.systemLocales);
  }

  return {
    get: (): DesktopUiLocale => locale,
    hasSavedPreference: (): boolean => hasSavedPreference,
    applySystemLocalesIfUnset(systemLocales?: readonly unknown[] | null): DesktopUiLocale {
      if (!hasSavedPreference && systemLocales && systemLocales.length > 0) {
        locale = resolveDesktopSystemLocale(systemLocales);
      }
      return locale;
    },
    set(value: unknown): boolean {
      if (value !== "en" && value !== "zh-CN") return false;
      locale = value;
      hasSavedPreference = true;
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
