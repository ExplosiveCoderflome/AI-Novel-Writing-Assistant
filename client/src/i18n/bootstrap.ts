import { DEFAULT_LOCALE, LOCALE_STORAGE_KEY } from "./locale.ts";
import chinese from "./locales/zh-CN/bootstrap.ts";
import english from "./locales/en/bootstrap.ts";

/** This small dictionary is inlined by Vite; startup never fetches translations. */
export function createStartupLocaleScript(): string {
  const bundled = JSON.stringify({"zh-CN": chinese, en: english}).replaceAll("<", "\\u003c");
  return `(() => {
    const resources = ${bundled};
    let locale = ${JSON.stringify(DEFAULT_LOCALE)};
    try { if (typeof window !== "undefined" && window.__AI_NOVEL_RUNTIME__?.mode === "desktop" && window.__AI_NOVEL_RUNTIME__.uiLocale === "en") locale = "en"; } catch {}
    try {
      const stored = localStorage.getItem(${JSON.stringify(LOCALE_STORAGE_KEY)});
      if (stored != null) locale = stored === "en" ? "en" : ${JSON.stringify(DEFAULT_LOCALE)};
    } catch {}
    const texts = resources[locale];
    document.documentElement.lang = locale;
    document.title = texts.documentTitle;
    document.querySelectorAll("[data-i18n-bootstrap]").forEach(node => {
      const text = texts[node.getAttribute("data-i18n-bootstrap")];
      if (typeof text === "string") node.textContent = text;
    });
  })();`;
}
