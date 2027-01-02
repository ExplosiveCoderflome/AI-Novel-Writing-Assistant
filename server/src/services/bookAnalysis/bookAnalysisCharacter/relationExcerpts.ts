// Select verbatim windows within the chosen source range. Only the model judges relationships.
export function selectRelationExcerpts(content: string, name: string): string[] {
  const anchor = name.trim();
  if (!anchor || !content) return [];
  const radius = 160;
  const limit = 8;
  const offsets: number[] = [];
  let offset = content.indexOf(anchor);
  while (offset !== -1) {
    offsets.push(offset);
    offset = content.indexOf(anchor, offset + anchor.length + radius);
  }
  // Sample across the whole range, including the first and last windows.
  const count = Math.min(limit, offsets.length);
  return Array.from({ length: count }, (_, i) => {
    const position = offsets[Math.round(i * (offsets.length - 1) / Math.max(1, count - 1))];
    return content.slice(Math.max(0, position - radius), position + anchor.length + radius);
  });
}
