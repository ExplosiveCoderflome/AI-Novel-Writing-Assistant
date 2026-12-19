/**
 * The UI locale contract is deliberately separate from the writing-language
 * contract. Adding a locale here makes the supported list, language selector
 * and system-language matching use the same metadata.
 */
export const LOCALE_CATALOG = [
  { code: "zh-CN", label: "简体中文", languageTags: ["zh", "zh-CN", "zh-Hans", "zh-TW", "zh-HK", "zh-SG"] },
  { code: "en", label: "English", languageTags: ["en", "en-US", "en-GB"] },
] as const;

export const DEFAULT_LOCALE = "zh-CN" as const;
export type UiLocale = (typeof LOCALE_CATALOG)[number]["code"];
export const SUPPORTED_LOCALES: readonly UiLocale[] = LOCALE_CATALOG.map(item => item.code);

const localeByCode = new Map(LOCALE_CATALOG.map(item => [item.code, item]));

function normalizeLocaleTag(value: unknown): string {
  return typeof value === "string"
    ? value.trim().split(".")[0].split("@")[0].toLowerCase().replaceAll("_", "-")
    : "";
}

export function resolveLocale(value: unknown): UiLocale {
  const rawTag = typeof value === "string" ? value.trim().split(".")[0].split("@")[0] : "";
  const tag = normalizeLocaleTag(value);
  if (!tag || tag === "c" || tag === "posix") return DEFAULT_LOCALE;
  const exact = LOCALE_CATALOG.find(item => item.code === rawTag);
  if (exact) return exact.code;
  if (!rawTag.includes("-") && !rawTag.includes("_") && rawTag !== rawTag.toLowerCase()) return DEFAULT_LOCALE;
  const matched = LOCALE_CATALOG.find(item => item.languageTags.some(candidate => {
    const normalized = candidate.toLowerCase();
    return tag === normalized || tag.startsWith(`${normalized}-`);
  }));
  if (matched) return matched.code;
  return DEFAULT_LOCALE;
}

export function resolveSystemLocale(languages?: readonly unknown[] | null): UiLocale {
  if (!languages || languages.length === 0) return DEFAULT_LOCALE;
  for (const raw of languages) {
    const tag = normalizeLocaleTag(raw);
    if (!tag || tag === "c" || tag === "posix") continue;
    const exact = LOCALE_CATALOG.find(item => item.languageTags.some(candidate => {
      const normalized = candidate.toLowerCase();
      return tag === normalized || tag.startsWith(`${normalized}-`);
    }));
    if (exact) return exact.code;
  }
  const hasRecognizedLanguage = languages.some(raw => /^[a-z]{2,3}(?:-[a-z0-9]{1,8})*$/.test(normalizeLocaleTag(raw)));
  return hasRecognizedLanguage ? "en" : DEFAULT_LOCALE;
}

export function getLocaleLabel(locale: UiLocale): string {
  return localeByCode.get(locale)?.label ?? locale;
}
