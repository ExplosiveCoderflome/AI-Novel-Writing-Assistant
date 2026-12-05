import { getLocale, i18n } from "./runtime.ts";

type UiPrimitive = string | number | boolean | null | undefined;
type UiInterpolation<T> = T extends string | number ? T : string;

/** Match React text children without silently coercing rich nodes or stored objects. */
export function toUiText<T extends UiPrimitive>(value: T, mode: "jsx" | "template" = "jsx"): UiInterpolation<T> {
  if (typeof value === "string" || typeof value === "number") return value as UiInterpolation<T>;
  if (value == null || typeof value === "boolean") return (mode === "template" ? String(value) : "") as UiInterpolation<T>;
  throw new TypeError("UI interpolation requires a primitive text value; render rich content separately.");
}

export function formatNumber(value: number, options?: Intl.NumberFormatOptions): string {
  return Number.isFinite(value) ? new Intl.NumberFormat(getLocale(), options).format(value) : i18n.t("unavailable");
}

export function formatDateTime(value: string | number | Date, options?: Intl.DateTimeFormatOptions): string {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? i18n.t("unknownTime") : date.toLocaleString(getLocale(), options);
}
