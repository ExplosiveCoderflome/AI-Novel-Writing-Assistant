export interface MarkdownHeadingItem {
  text: string;
  id: string;
}

export function buildMarkdownHeadingId(prefix: string, headingText: string, occurrence = 1): string {
  const base = `${prefix}-${encodeURIComponent(headingText.trim())}`;
  return occurrence > 1 ? `${base}-${occurrence}` : base;
}

export function normalizeMarkdownInlineText(raw: string): string {
  return raw
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/~~([^~]+)~~/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/_([^_]+)_/g, "$1")
    .replace(/\\([\\`*_{}[\]()#+\-.!])/g, "$1")
    .trim();
}

export function extractMarkdownH2Headings(content: string, prefix = "md"): MarkdownHeadingItem[] {
  const headings: MarkdownHeadingItem[] = [];
  const counts = new Map<string, number>();
  for (const line of content.split(/\r?\n/)) {
    const match = line.match(/^##\s+(.+?)\s*#*\s*$/);
    if (!match) {
      continue;
    }
    const text = normalizeMarkdownInlineText(match[1]);
    if (!text) {
      continue;
    }
    const nextCount = (counts.get(text) ?? 0) + 1;
    counts.set(text, nextCount);
    headings.push({
      text,
      id: buildMarkdownHeadingId(prefix, text, nextCount),
    });
  }
  return headings;
}
