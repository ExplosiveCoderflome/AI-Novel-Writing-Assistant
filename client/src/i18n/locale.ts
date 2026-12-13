export const LOCALE_STORAGE_KEY = "ai-novel.ui.locale";
export const DEFAULT_LOCALE = "zh-CN";
export const SUPPORTED_LOCALES = [DEFAULT_LOCALE, "en"] as const;
export type UiLocale = (typeof SUPPORTED_LOCALES)[number];

export function resolveLocale(value: unknown): UiLocale {
  return value === "en" ? "en" : DEFAULT_LOCALE;
}

/**
 * Resolve the initial UI locale from OS/browser preferred language tags on first launch.
 * Any Chinese variant (`zh`, `zh-CN`, `zh-Hans`, `zh-TW`, `zh-HK`, etc.) maps to `zh-CN`.
 * English and other recognized non-Chinese locales map to `en`, while missing, empty, or
 * POSIX/C locales safely fall back to `DEFAULT_LOCALE` (`zh-CN`).
 */
export function resolveSystemLocale(languages?: readonly unknown[] | null): UiLocale {
  if (!languages || languages.length === 0) return DEFAULT_LOCALE;
  let sawRecognizedOther = false;
  for (const raw of languages) {
    if (typeof raw !== "string") continue;
    const tag = raw.trim().split(".")[0].split("@")[0].toLowerCase().replaceAll("_", "-");
    if (!tag || tag === "c" || tag === "posix") continue;
    if (tag === "zh" || tag.startsWith("zh-")) return DEFAULT_LOCALE;
    if (tag === "en" || tag.startsWith("en-")) return "en";
    if (/^[a-z]{2,3}(?:-[a-z0-9]{1,8})*$/.test(tag)) {
      sawRecognizedOther = true;
    }
  }
  return sawRecognizedOther ? "en" : DEFAULT_LOCALE;
}

export function readBrowserLanguages(nav?: { languages?: readonly string[]; language?: string } | null): string[] {
  if (!nav) return [];
  const result: string[] = [];
  try {
    if (Array.isArray(nav.languages)) {
      for (const item of nav.languages) {
        if (typeof item === "string" && item.trim()) result.push(item);
      }
    }
  } catch { /* Ignore restricted navigator.languages getters. */ }
  try {
    if (typeof nav.language === "string" && nav.language.trim() && !result.includes(nav.language)) {
      result.push(nav.language);
    }
  } catch { /* Ignore restricted navigator.language getters. */ }
  return result;
}

export function readPreferredLocale(
  storage?: Pick<Storage, "getItem">,
  systemLanguages?: readonly string[] | null,
): UiLocale {
  let fallback: UiLocale = DEFAULT_LOCALE;
  let isDesktop = false;
  try {
    if (!storage && typeof window !== "undefined" && window.__AI_NOVEL_RUNTIME__?.mode === "desktop") {
      isDesktop = true;
      fallback = resolveLocale(window.__AI_NOVEL_RUNTIME__.uiLocale);
    }
  } catch { /* An unavailable native bridge uses the normal default. */ }
  if (!isDesktop) {
    if (systemLanguages !== undefined) {
      fallback = resolveSystemLocale(systemLanguages);
    } else if (!storage && typeof window !== "undefined") {
      try {
        fallback = resolveSystemLocale(readBrowserLanguages(window.navigator));
      } catch {
        fallback = DEFAULT_LOCALE;
      }
    }
  }
  try {
    const source = storage ?? (typeof window !== "undefined" ? window.localStorage : undefined);
    const preference = source?.getItem(LOCALE_STORAGE_KEY);
    return preference == null ? fallback : resolveLocale(preference);
  } catch {
    return fallback;
  }
}

export function persistLocale(locale: UiLocale, storage?: Pick<Storage, "setItem">): void {
  try {
    const target = storage ?? (typeof window !== "undefined" ? window.localStorage : undefined);
    target?.setItem(LOCALE_STORAGE_KEY, resolveLocale(locale));
  } catch {
    // Browser privacy settings and exhausted storage must not block the current UI.
  }
}
