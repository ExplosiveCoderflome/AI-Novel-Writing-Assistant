export const LOCALE_STORAGE_KEY = "ai-novel.ui.locale";
export const DEFAULT_LOCALE = "zh-CN";
export const SUPPORTED_LOCALES = [DEFAULT_LOCALE, "en"] as const;
export type UiLocale = (typeof SUPPORTED_LOCALES)[number];

export function resolveLocale(value: unknown): UiLocale {
  return value === "en" ? "en" : DEFAULT_LOCALE;
}

export function readPreferredLocale(storage?: Pick<Storage, "getItem">): UiLocale {
  let fallback: UiLocale = DEFAULT_LOCALE;
  try {
    if (!storage && typeof window !== "undefined" && window.__AI_NOVEL_RUNTIME__?.mode === "desktop") {
      fallback = resolveLocale(window.__AI_NOVEL_RUNTIME__.uiLocale);
    }
  } catch { /* An unavailable native bridge uses the normal default. */ }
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
