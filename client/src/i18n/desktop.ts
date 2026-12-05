import type { UiLocale } from "./locale.ts";

/** Older preloads and read-only native preferences must not block a renderer language change. */
export function syncDesktopUiLocale(locale: UiLocale): void {
  try {
    if (typeof window === "undefined" || window.__AI_NOVEL_RUNTIME__?.mode !== "desktop") return;
    const result = window.__AI_NOVEL_DESKTOP__?.setUiLocale?.(locale);
    void Promise.resolve(result).catch(() => {});
  } catch {
    // The renderer keeps its in-memory preference if native synchronization is unavailable.
  }
}
