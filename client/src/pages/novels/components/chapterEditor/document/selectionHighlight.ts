export function buildDomRangeForAbsoluteOffsets(
  paragraphNodes: HTMLElement[],
  paragraphs: string[],
  from: number,
  to: number,
): Range | null {
  if (paragraphs.length === 0 || paragraphNodes.length === 0) {
    return null;
  }
  const ranges: Array<{ start: number; end: number }> = [];
  let cursor = 0;
  for (const text of paragraphs) {
    ranges.push({ start: cursor, end: cursor + text.length });
    cursor += text.length + 2;
  }

  const totalEnd = ranges[ranges.length - 1]?.end ?? 0;
  const clampedFrom = Math.max(0, Math.min(from, totalEnd));
  const clampedTo = Math.max(0, Math.min(to, totalEnd));
  if (clampedTo <= clampedFrom) {
    return null;
  }

  const resolvePoint = (
    targetOffset: number,
    boundary: "start" | "end",
  ): { node: Text; offset: number } | null => {
    let pIndex = ranges.findIndex((item) => targetOffset >= item.start && targetOffset <= item.end);
    let resolvedOffset = targetOffset;
    if (pIndex < 0) {
      if (boundary === "start") {
        pIndex = ranges.findIndex((item) => item.start > targetOffset);
        if (pIndex < 0) {
          pIndex = ranges.length - 1;
          resolvedOffset = ranges[pIndex].end;
        } else {
          resolvedOffset = ranges[pIndex].start;
        }
      } else {
        for (let i = ranges.length - 1; i >= 0; i -= 1) {
          if (ranges[i].end < targetOffset) {
            pIndex = i;
            resolvedOffset = ranges[i].end;
            break;
          }
        }
        if (pIndex < 0) {
          pIndex = 0;
          resolvedOffset = ranges[0].start;
        }
      }
    }
    if (pIndex < 0 || !paragraphNodes[pIndex]) {
      return null;
    }
    let remaining = Math.max(0, resolvedOffset - ranges[pIndex].start);
    const walker = document.createTreeWalker(paragraphNodes[pIndex], NodeFilter.SHOW_TEXT);
    let current = walker.nextNode() as Text | null;
    let lastText: Text | null = null;
    while (current) {
      lastText = current;
      const len = current.nodeValue?.length ?? 0;
      if (remaining <= len) {
        return { node: current, offset: remaining };
      }
      remaining -= len;
      current = walker.nextNode() as Text | null;
    }
    return lastText ? { node: lastText, offset: lastText.nodeValue?.length ?? 0 } : null;
  };

  const start = resolvePoint(clampedFrom, "start");
  const end = resolvePoint(clampedTo, "end");
  if (!start || !end) {
    return null;
  }
  const range = document.createRange();
  range.setStart(start.node, start.offset);
  range.setEnd(end.node, end.offset);
  return range.collapsed ? null : range;
}
