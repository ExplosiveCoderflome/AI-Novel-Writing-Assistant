import { DEFAULT_LOCALE, LOCALE_STORAGE_KEY, LOCALE_CATALOG, SUPPORTED_LOCALES } from "./locale.ts";
import { resources } from "./resources.ts";

/** This small dictionary is inlined by Vite; startup never fetches translations. */
export function createStartupLocaleScript(): string {
  const bundled = JSON.stringify(Object.fromEntries(Object.entries(resources).map(([locale, catalog]) => [locale, catalog.bootstrap]))).replaceAll("<", "\\u003c");
  const supported = JSON.stringify(SUPPORTED_LOCALES);
  const catalog = JSON.stringify(LOCALE_CATALOG.map(({ code, languageTags }) => ({ code, languageTags })));
  return `(() => {
    const resources = ${bundled};
    const supportedLocales = ${supported};
    const localeCatalog = ${catalog};
    const defaultLocale = ${JSON.stringify(DEFAULT_LOCALE)};
    const resolveSystem = (list) => {
      if (!Array.isArray(list) || !list.length) return defaultLocale;
      let sawOther = false;
      for (const raw of list) {
        if (typeof raw !== "string") continue;
        const tag = raw.trim().split(".")[0].split("@")[0].toLowerCase().replaceAll("_", "-");
        if (!tag || tag === "c" || tag === "posix") continue;
        const matched = localeCatalog.find(item => item.languageTags.some(candidate => {
          const normalized = candidate.toLowerCase();
          return tag === normalized || tag.startsWith(normalized + "-");
        }));
        if (matched) return matched.code;
        if (/^[a-z]{2,3}(?:-[a-z0-9]{1,8})*$/.test(tag)) sawOther = true;
      }
      return sawOther ? "en" : defaultLocale;
    };
    let locale = defaultLocale;
    let isDesktop = false;
    try {
      if (typeof window !== "undefined" && window.__AI_NOVEL_RUNTIME__?.mode === "desktop") {
        isDesktop = true;
        const native = window.__AI_NOVEL_RUNTIME__.uiLocale;
        locale = typeof native === "string" && supportedLocales.includes(native) ? native : defaultLocale;
      }
    } catch {}
    if (!isDesktop) {
      try {
        const nav = typeof window !== "undefined" ? window.navigator : (typeof navigator !== "undefined" ? navigator : null);
        if (nav) {
          const langs = [];
          if (Array.isArray(nav.languages)) { for (const item of nav.languages) if (typeof item === "string" && item.trim()) langs.push(item); }
          if (typeof nav.language === "string" && nav.language.trim() && !langs.includes(nav.language)) langs.push(nav.language);
          locale = resolveSystem(langs);
        }
      } catch {}
    }
    try {
      const stored = localStorage.getItem(${JSON.stringify(LOCALE_STORAGE_KEY)});
      if (stored != null) locale = supportedLocales.includes(stored) ? stored : defaultLocale;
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
