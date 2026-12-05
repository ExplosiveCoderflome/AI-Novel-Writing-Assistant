import { createInstance } from "i18next";
import { initReactI18next } from "react-i18next";
import { DEFAULT_LOCALE, SUPPORTED_LOCALES, readPreferredLocale, persistLocale, resolveLocale, type UiLocale } from "./locale.ts";
import { resources } from "./resources.ts";
import { syncDesktopUiLocale } from "./desktop.ts";

export const i18n = createInstance();

void i18n.use(initReactI18next).init({
  resources,
  lng: readPreferredLocale(),
  supportedLngs: [...SUPPORTED_LOCALES],
  fallbackLng: DEFAULT_LOCALE,
  load: "currentOnly",
  defaultNS: "common",
  initAsync: false,
  returnNull: false,
  interpolation: {escapeValue: false},
  react: {useSuspense: false},
});

export function getLocale(): UiLocale {
  return resolveLocale(i18n.resolvedLanguage ?? i18n.language);
}

function updateDocumentLanguage(): void {
  if (typeof document === "undefined") return;
  document.documentElement.lang = getLocale();
  document.title = i18n.t("documentTitle", {ns: "bootstrap"});
}

i18n.on("languageChanged", updateDocumentLanguage);
i18n.on("languageChanged", () => syncDesktopUiLocale(getLocale()));
updateDocumentLanguage();
syncDesktopUiLocale(getLocale());

export async function setLocale(locale: UiLocale): Promise<void> {
  const resolved = resolveLocale(locale);
  await i18n.changeLanguage(resolved);
  persistLocale(resolved);
}
