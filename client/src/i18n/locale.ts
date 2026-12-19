export const LOCALE_STORAGE_KEY = "ai-novel.ui.locale";
export {
  DEFAULT_LOCALE,
  LOCALE_CATALOG,
  SUPPORTED_LOCALES,
  getLocaleLabel,
  resolveLocale,
  resolveSystemLocale,
  type UiLocale,
} from "./localeCatalog.ts";
import { DEFAULT_LOCALE, resolveLocale, resolveSystemLocale, type UiLocale } from "./localeCatalog.ts";

/**
 * Resolve the initial UI locale from OS/browser preferred language tags on first launch.
 * Matching rules and aliases come from `localeCatalog.ts`. An unregistered but valid
 * language tag falls back to English for compatibility, while missing, empty, or POSIX/C
 * locales safely fall back to `DEFAULT_LOCALE` (`zh-CN`).
 */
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

export function readPreferredLocale(storage?: Pick<Storage, "getItem">): UiLocale {
  let fallback: UiLocale = DEFAULT_LOCALE;
  let isDesktop = false;
  try {
    if (!storage && typeof window !== "undefined" && window.__AI_NOVEL_RUNTIME__?.mode === "desktop") {
      isDesktop = true;
      fallback = resolveLocale(window.__AI_NOVEL_RUNTIME__.uiLocale);
    }
  } catch { /* An unavailable native bridge uses the normal default. */ }
  if (!isDesktop && typeof window !== "undefined") {
    try {
      fallback = resolveSystemLocale(readBrowserLanguages(window.navigator));
    } catch {
      fallback = DEFAULT_LOCALE;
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
