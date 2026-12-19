import fs from "node:fs";
import path from "node:path";
import chinese from "./zh-CN";
import english from "./en";
import { isDesktopLocale, resolveDesktopSystemLocale, type DesktopUiLocale } from "./contract";

type MessageKey = keyof typeof chinese;
type NativeMessages = Record<MessageKey, string>;
const nativeMessages: Record<DesktopUiLocale, NativeMessages> = { "zh-CN": chinese, en: english };
export type DesktopUiFontSize = "small" | "standard" | "large" | "extraLarge";

function isFontSize(value: unknown): value is DesktopUiFontSize {
  return value === "small" || value === "standard" || value === "large" || value === "extraLarge";
}
export { DESKTOP_UI_LOCALES, isDesktopLocale, resolveDesktopLocale, resolveDesktopSystemLocale } from "./contract";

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
