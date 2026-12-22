export interface MinimalTextChange {
  from: number;
  to: number;
  insert: string;
}

export interface MappedSelection {
  anchor: number;
  head: number;
}

export function computeMinimalTextChange(prev: string, next: string): MinimalTextChange | null {
  if (prev === next) {
    return null;
  }
  const prevLen = prev.length;
  const nextLen = next.length;
  const minLen = Math.min(prevLen, nextLen);
  let prefix = 0;
  while (prefix < minLen && prev.charCodeAt(prefix) === next.charCodeAt(prefix)) {
    prefix += 1;
  }
  const maxSuffix = minLen - prefix;
  let suffix = 0;
  while (
    suffix < maxSuffix
    && prev.charCodeAt(prevLen - 1 - suffix) === next.charCodeAt(nextLen - 1 - suffix)
  ) {
    suffix += 1;
  }
  return {
    from: prefix,
    to: prevLen - suffix,
    insert: next.slice(prefix, nextLen - suffix),
  };
}

export function mapSelectionAcrossChange(
  anchor: number,
  head: number,
  change: MinimalTextChange,
  nextLength: number,
): MappedSelection {
  const clamp = (pos: number) => Math.max(0, Math.min(nextLength, pos));
  const delta = change.insert.length - (change.to - change.from);
  const selFrom = Math.min(anchor, head);
  const selTo = Math.max(anchor, head);

  if (selFrom === selTo) {
    if (selFrom <= change.from) {
      const pos = clamp(selFrom);
      return { anchor: pos, head: pos };
    }
    if (selFrom >= change.to) {
      const pos = clamp(selFrom + delta);
      return { anchor: pos, head: pos };
    }
    const end = clamp(change.from + change.insert.length);
    return { anchor: end, head: end };
  }

  if (selTo <= change.from) {
    return { anchor: clamp(anchor), head: clamp(head) };
  }
  if (selFrom >= change.to) {
    return { anchor: clamp(anchor + delta), head: clamp(head + delta) };
  }
  const end = selTo > change.to
    ? clamp(selTo + delta)
    : clamp(change.from + change.insert.length);
  return { anchor: end, head: end };
}
