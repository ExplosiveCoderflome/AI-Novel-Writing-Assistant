import fs from "node:fs";
import path from "node:path";
import chinese from "./zh-CN";
import english from "./en";

const nativeMessages = { "zh-CN": chinese, en: english } as const;
export type DesktopUiLocale = keyof typeof nativeMessages;
function isDesktopLocale(value: unknown): value is DesktopUiLocale {
  return typeof value === "string" && Object.hasOwn(nativeMessages, value);
}
export type DesktopUiFontSize = "small" | "standard" | "large" | "extraLarge";

function isFontSize(value: unknown): value is DesktopUiFontSize {
  return value === "small" || value === "standard" || value === "large" || value === "extraLarge";
}
type MessageKey = keyof typeof chinese;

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

/** Keep device display preferences separate from writing data and server settings. */
export function createDesktopLocalePreference(directory: string) {
  const file = path.join(directory, "ui-locale.json");
  const temporaryFile = `${file}.tmp`;
  let locale: DesktopUiLocale = "zh-CN";
  let fontSize: DesktopUiFontSize = "standard";
  let hasSavedPreference = false;
  try {
    const preference: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
    if (preference && typeof preference === "object") {
      if ("uiFontSize" in preference && isFontSize(preference.uiFontSize)) fontSize = preference.uiFontSize;
      if ("uiLocale" in preference && isDesktopLocale(preference.uiLocale)) {
        locale = preference.uiLocale;
        hasSavedPreference = true;
      }
    }
  } catch {
    // A missing or unreadable UI preference must never prevent desktop startup.
  }

  function save(): boolean {
    const preference = { uiLocale: hasSavedPreference ? locale : undefined, uiFontSize: fontSize };
    try {
      fs.mkdirSync(directory, { recursive: true });
      fs.writeFileSync(temporaryFile, JSON.stringify(preference) + "\n", { mode: 0o600 });
      fs.renameSync(temporaryFile, file);
      return true;
    } catch {
      try { fs.unlinkSync(temporaryFile); } catch { /* No temporary preference to remove. */ }
      return false;
    }
  }

  return {
    getFontSize: (): DesktopUiFontSize => fontSize,
    setFontSize(value: unknown): boolean {
      if (!isFontSize(value)) return false;
      fontSize = value;
      return save();
    },
    get: (): DesktopUiLocale => locale,
    applySystemLocalesIfUnset(systemLocales?: readonly unknown[] | null): DesktopUiLocale {
      if (!hasSavedPreference && systemLocales && systemLocales.length > 0) {
        locale = resolveDesktopSystemLocale(systemLocales);
      }
      return locale;
    },
    set(value: unknown): boolean {
      if (!isDesktopLocale(value)) return false;
      locale = value;
      hasSavedPreference = true;
      return save();
    },
    text(key: MessageKey, params: Record<string, string | number> = {}): string {
      const message: string = nativeMessages[locale][key];
      return message.replace(/{{(\w+)}}/g, (placeholder, name: string) => Object.hasOwn(params, name) ? String(params[name]) : placeholder);
    },
  };
}
