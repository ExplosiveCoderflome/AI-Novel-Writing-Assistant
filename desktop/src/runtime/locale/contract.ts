import { DESKTOP_LANGUAGE_TAGS, DESKTOP_NATIVE_MESSAGES, DESKTOP_UI_LOCALES, type DesktopUiLocale } from "./generated";

export { DESKTOP_NATIVE_MESSAGES, DESKTOP_UI_LOCALES, type DesktopUiLocale } from "./generated";

function normalizeLocaleTag(value: unknown): string {
  return typeof value === "string"
    ? value.trim().split(".")[0].split("@")[0].toLowerCase().replaceAll("_", "-")
    : "";
}

export function isDesktopLocale(value: unknown): value is DesktopUiLocale {
  return typeof value === "string" && DESKTOP_UI_LOCALES.includes(value as DesktopUiLocale);
}

export function resolveDesktopLocale(value: unknown): DesktopUiLocale | null {
  const tag = normalizeLocaleTag(value);
  if (!tag || tag === "c" || tag === "posix") return null;
  for (const locale of DESKTOP_UI_LOCALES) {
    if (DESKTOP_LANGUAGE_TAGS[locale].some(candidate => {
      const normalized = candidate.toLowerCase();
      return tag === normalized || tag.startsWith(`${normalized}-`);
    })) return locale;
  }
  return null;
}

export function resolveDesktopSystemLocale(languages?: readonly unknown[] | null): DesktopUiLocale {
  if (!languages || languages.length === 0) return "zh-CN";
  let recognizedOther = false;
  for (const raw of languages) {
    const tag = normalizeLocaleTag(raw);
    if (!tag || tag === "c" || tag === "posix") continue;
    const resolved = resolveDesktopLocale(tag);
    if (resolved) return resolved;
    if (/^[a-z]{2,3}(?:-[a-z0-9]{1,8})*$/.test(tag)) recognizedOther = true;
  }
  return recognizedOther ? "en" : "zh-CN";
}
