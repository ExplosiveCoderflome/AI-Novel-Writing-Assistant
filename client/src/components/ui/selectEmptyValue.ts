export const EMPTY_SELECT_SENTINEL = "__ui_select_empty__";

/**
 * Radix Select forbids empty-string item values. Only map `""` to a sentinel when an empty
 * option actually exists; otherwise leave `""` as `undefined` so SelectValue can show its placeholder.
 */
export function encodeSelectValue(
  value: string | undefined,
  hasEmptyOption: boolean,
): string | undefined {
  if (value === undefined) return undefined;
  if (value !== "") return value;
  return hasEmptyOption ? EMPTY_SELECT_SENTINEL : undefined;
}

export function decodeSelectValue(value: string): string {
  return value === EMPTY_SELECT_SENTINEL ? "" : value;
}

/** Resolves controlled/default Select root values for placeholder-safe empty handling. */
export function resolveSelectRootValue(
  value: string | undefined,
  hasEmptyOption: boolean,
): string | undefined {
  return encodeSelectValue(value, hasEmptyOption);
}
