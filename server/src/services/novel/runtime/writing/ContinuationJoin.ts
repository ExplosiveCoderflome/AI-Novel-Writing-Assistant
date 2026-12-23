/** Keep the last paragraphs intact where possible, even when the chapter is very long. */
export function draftTail(content: string): string {
  const text = content.trimEnd();
  if (text.length <= 3200) return text;
  const tail = text.slice(-3200);
  const boundary = tail.indexOf("\n");
  if (boundary >= 0 && boundary < 1600) return tail.slice(boundary + 1);
  return tail.replace(/^[\uDC00-\uDFFF]/, "");
}

/** Longest literal suffix/prefix overlap, ignoring layout only. Never edit the draft. */
export function continuationAfterOverlap(draft: string, output: string): string {
  const addition = output.trim();
  const prefix = addition.replace(/\s+/gu, "");
  if (!prefix) return "";
  const tail = draft.replace(/\s+/gu, "").slice(-prefix.length);
  if (tail === prefix) return "";

  // Prefix table avoids repeated rescans for long, repetitive generations.
  const borders = new Uint32Array(prefix.length);
  function advance(matched: number, char: string): number {
    while (matched && prefix[matched] !== char) matched = borders[matched - 1];
    return matched + Number(prefix[matched] === char);
  }
  for (let i = 1; i < prefix.length; i++) borders[i] = advance(borders[i - 1], prefix[i]);
  let overlap = 0;
  for (let i = 0; i < tail.length; i++) overlap = advance(overlap, tail[i]);
  // Short fragments may be intentional echoes. Require a sentence or paragraph boundary.
  if (overlap < 12) {
    const lastParagraph = draft.trimEnd().split(/\r?\n/).at(-1)?.trim() ?? "";
    const firstParagraph = addition.split(/\r?\n/, 1)[0].trim();
    if (overlap < 6) return addition;
    if (firstParagraph !== lastParagraph) {
      const preceding = lastParagraph.slice(0, -firstParagraph.length).trimEnd();
      if (!lastParagraph.endsWith(firstParagraph) || !/[。！？.!?…」』”’"']$/u.test(preceding)
        || !/[。！？.!?…」』”’"']$/u.test(firstParagraph)) return addition;
    }
  }
  let offset = 0;
  for (let seen = 0; seen < overlap; offset++) {
    if (!/\s/u.test(addition[offset])) seen++;
  }
  if (!/[。！？.!?…」』”’"']$/u.test(addition.slice(0, offset)) && !/^\s*\n/u.test(addition.slice(offset))) {
    return addition;
  }
  return addition.slice(offset).trimStart();
}
