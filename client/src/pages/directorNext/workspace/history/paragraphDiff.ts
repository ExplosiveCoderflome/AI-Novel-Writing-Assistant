export type ParagraphDiffStatus = "same" | "modified" | "current_only" | "history_only";

export type ParagraphAdoptionMode = "replace" | "insert_after" | "append";

export interface ProseParagraphSegment {
  index: number;
  from: number;
  to: number;
  text: string;
}

export interface ParagraphDiffRow {
  rowIndex: number;
  status: ParagraphDiffStatus;
  current: ProseParagraphSegment | null;
  history: ProseParagraphSegment | null;
  insertAfterCurrentIndex: number | null;
}

export interface ParagraphDiffSummary {
  totalRows: number;
  sameCount: number;
  modifiedCount: number;
  currentOnlyCount: number;
  historyOnlyCount: number;
  hasDifferences: boolean;
}

export interface ParagraphDiffResult {
  rows: ParagraphDiffRow[];
  summary: ParagraphDiffSummary;
}

export interface HistoryAdoptionSession {
  baseText: string;
  currentText: string;
  undoStack: string[];
}

const MAX_LCS_CELLS = 250_000;

export function detectParagraphSeparator(text: string): "\n\n" | "\n" {
  if (!text) return "\n\n";
  if (/\r?\n[ \t]*\r?\n/.test(text)) return "\n\n";
  if (/\r?\n/.test(text)) return "\n";
  return "\n\n";
}

/**
 * Splits prose into paragraphs while preserving exact UTF-16 character offsets against the original string.
 * Uses blank-line separation when present, falling back to single-line paragraphs for dense Chinese manuscripts.
 */
export function splitParagraphSegments(content: string): ProseParagraphSegment[] {
  if (!content) return [];
  const hasBlankLineSeparator = /\r?\n[ \t]*\r?\n/.test(content);
  const separator = hasBlankLineSeparator ? /\r?\n[ \t]*\r?\n/g : /\r?\n/g;
  const segments: ProseParagraphSegment[] = [];
  let cursor = 0;
  let index = 0;
  let match: RegExpExecArray | null;

  while ((match = separator.exec(content)) !== null) {
    const chunk = content.slice(cursor, match.index);
    if (chunk.trim().length > 0) {
      segments.push({
        index: index++,
        from: cursor,
        to: match.index,
        text: chunk,
      });
    }
    cursor = match.index + match[0].length;
  }

  const tail = content.slice(cursor);
  if (tail.trim().length > 0) {
    segments.push({
      index: index++,
      from: cursor,
      to: content.length,
      text: tail,
    });
  }

  return segments;
}

function normalizeParagraphForDiff(text: string): string {
  return text.replace(/\r\n?/g, "\n").trim();
}

function computeExactLcsPairs(
  currentKeys: string[],
  historyKeys: string[],
): Array<[number, number]> {
  const m = currentKeys.length;
  const n = historyKeys.length;
  const width = n + 1;
  const dp = new Uint32Array((m + 1) * width);

  for (let i = m - 1; i >= 0; i -= 1) {
    const rowOffset = i * width;
    const nextRowOffset = (i + 1) * width;
    for (let j = n - 1; j >= 0; j -= 1) {
      if (currentKeys[i] === historyKeys[j]) {
        dp[rowOffset + j] = dp[nextRowOffset + j + 1] + 1;
      } else {
        const down = dp[nextRowOffset + j];
        const right = dp[rowOffset + j + 1];
        dp[rowOffset + j] = down >= right ? down : right;
      }
    }
  }

  const pairs: Array<[number, number]> = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (currentKeys[i] === historyKeys[j]) {
      pairs.push([i, j]);
      i += 1;
      j += 1;
    } else if (dp[(i + 1) * width + j] >= dp[i * width + (j + 1)]) {
      i += 1;
    } else {
      j += 1;
    }
  }
  return pairs;
}

function computeGreedyAnchorPairs(
  currentKeys: string[],
  historyKeys: string[],
): Array<[number, number]> {
  const historyPositions = new Map<string, number[]>();
  for (let j = 0; j < historyKeys.length; j += 1) {
    const key = historyKeys[j];
    const list = historyPositions.get(key);
    if (list) {
      list.push(j);
    } else {
      historyPositions.set(key, [j]);
    }
  }

  const pairs: Array<[number, number]> = [];
  let nextMinHistory = 0;
  for (let i = 0; i < currentKeys.length; i += 1) {
    const candidates = historyPositions.get(currentKeys[i]);
    if (!candidates) continue;
    const matchedHistory = candidates.find((pos) => pos >= nextMinHistory);
    if (matchedHistory !== undefined) {
      pairs.push([i, matchedHistory]);
      nextMinHistory = matchedHistory + 1;
    }
  }
  return pairs;
}

export function alignParagraphDiff(currentText: string, historicalText: string): ParagraphDiffResult {
  const currentSegments = splitParagraphSegments(currentText);
  const historySegments = splitParagraphSegments(historicalText);
  const currentKeys = currentSegments.map((item) => normalizeParagraphForDiff(item.text));
  const historyKeys = historySegments.map((item) => normalizeParagraphForDiff(item.text));

  const anchors = currentKeys.length * historyKeys.length <= MAX_LCS_CELLS
    ? computeExactLcsPairs(currentKeys, historyKeys)
    : computeGreedyAnchorPairs(currentKeys, historyKeys);

  const rows: ParagraphDiffRow[] = [];
  let cCursor = 0;
  let hCursor = 0;
  let lastSeenCurrentIndex: number | null = null;

  const pushGap = (cEnd: number, hEnd: number) => {
    const cLen = cEnd - cCursor;
    const hLen = hEnd - hCursor;
    const paired = Math.min(cLen, hLen);

    for (let k = 0; k < paired; k += 1) {
      const currSeg = currentSegments[cCursor + k];
      const histSeg = historySegments[hCursor + k];
      rows.push({
        rowIndex: rows.length,
        status: "modified",
        current: currSeg,
        history: histSeg,
        insertAfterCurrentIndex: currSeg.index,
      });
      lastSeenCurrentIndex = currSeg.index;
    }

    for (let k = paired; k < cLen; k += 1) {
      const currSeg = currentSegments[cCursor + k];
      rows.push({
        rowIndex: rows.length,
        status: "current_only",
        current: currSeg,
        history: null,
        insertAfterCurrentIndex: currSeg.index,
      });
      lastSeenCurrentIndex = currSeg.index;
    }

    for (let k = paired; k < hLen; k += 1) {
      const histSeg = historySegments[hCursor + k];
      rows.push({
        rowIndex: rows.length,
        status: "history_only",
        current: null,
        history: histSeg,
        insertAfterCurrentIndex: lastSeenCurrentIndex,
      });
    }

    cCursor = cEnd;
    hCursor = hEnd;
  };

  for (const [cIdx, hIdx] of anchors) {
    pushGap(cIdx, hIdx);
    const currSeg = currentSegments[cIdx];
    const histSeg = historySegments[hIdx];
    rows.push({
      rowIndex: rows.length,
      status: "same",
      current: currSeg,
      history: histSeg,
      insertAfterCurrentIndex: currSeg.index,
    });
    lastSeenCurrentIndex = currSeg.index;
    cCursor = cIdx + 1;
    hCursor = hIdx + 1;
  }

  pushGap(currentSegments.length, historySegments.length);

  let sameCount = 0;
  let modifiedCount = 0;
  let currentOnlyCount = 0;
  let historyOnlyCount = 0;
  for (const row of rows) {
    if (row.status === "same") sameCount += 1;
    else if (row.status === "modified") modifiedCount += 1;
    else if (row.status === "current_only") currentOnlyCount += 1;
    else historyOnlyCount += 1;
  }

  return {
    rows,
    summary: {
      totalRows: rows.length,
      sameCount,
      modifiedCount,
      currentOnlyCount,
      historyOnlyCount,
      hasDifferences: modifiedCount > 0 || currentOnlyCount > 0 || historyOnlyCount > 0,
    },
  };
}

/**
 * Applies ONLY a single historical paragraph into currentText without altering any other paragraph.
 */
export function applyParagraphAdoption(
  currentText: string,
  row: ParagraphDiffRow,
  mode: ParagraphAdoptionMode,
): string {
  const historySegment = row.history;
  if (!historySegment) {
    return currentText;
  }

  const separator = detectParagraphSeparator(currentText);

  if (mode === "replace" && row.current) {
    return (
      currentText.slice(0, row.current.from)
      + historySegment.text
      + currentText.slice(row.current.to)
    );
  }

  if (mode === "insert_after") {
    if (!currentText.trim()) {
      return historySegment.text;
    }
    const currentSegments = splitParagraphSegments(currentText);
    const anchor = row.current
      ?? (row.insertAfterCurrentIndex !== null ? currentSegments[row.insertAfterCurrentIndex] ?? null : null);
    if (anchor) {
      return (
        currentText.slice(0, anchor.to)
        + separator
        + historySegment.text
        + currentText.slice(anchor.to)
      );
    }
    return historySegment.text + separator + currentText;
  }

  // mode === "append" (or replace fallback when no matching current paragraph exists)
  if (!currentText.trim()) {
    return historySegment.text;
  }
  const trimmedRight = currentText.replace(/[ \t\r\n]+$/, "");
  return `${trimmedRight}${separator}${historySegment.text}`;
}

/**
 * Inserts historical text strictly at the cursor offset without overwriting or deleting existing prose.
 */
export function insertTextAtCursor(
  currentText: string,
  insertedText: string,
  cursor: { start: number; end: number } | null,
): { nextText: string; nextCursor: number } {
  if (!insertedText) {
    return {
      nextText: currentText,
      nextCursor: cursor ? Math.max(0, Math.min(currentText.length, cursor.start)) : currentText.length,
    };
  }
  if (!cursor) {
    if (!currentText.trim()) {
      return { nextText: insertedText, nextCursor: insertedText.length };
    }
    const separator = detectParagraphSeparator(currentText);
    const trimmedRight = currentText.replace(/[ \t\r\n]+$/, "");
    const nextText = `${trimmedRight}${separator}${insertedText}`;
    return { nextText, nextCursor: nextText.length };
  }

  const insertOffset = Math.max(0, Math.min(currentText.length, cursor.start));
  const nextText = currentText.slice(0, insertOffset) + insertedText + currentText.slice(insertOffset);
  return {
    nextText,
    nextCursor: insertOffset + insertedText.length,
  };
}

export function createHistoryAdoptionSession(initialText: string): HistoryAdoptionSession {
  return {
    baseText: initialText,
    currentText: initialText,
    undoStack: [],
  };
}

export function pushHistoryAdoption(
  session: HistoryAdoptionSession,
  nextText: string,
): HistoryAdoptionSession {
  if (nextText === session.currentText) {
    return session;
  }
  return {
    baseText: session.baseText,
    currentText: nextText,
    undoStack: [...session.undoStack, session.currentText],
  };
}

export function undoHistoryAdoption(session: HistoryAdoptionSession): HistoryAdoptionSession {
  if (session.undoStack.length === 0) {
    return session;
  }
  const previousText = session.undoStack[session.undoStack.length - 1];
  return {
    baseText: session.baseText,
    currentText: previousText,
    undoStack: session.undoStack.slice(0, -1),
  };
}

export function resetHistoryAdoption(session: HistoryAdoptionSession): HistoryAdoptionSession {
  if (session.undoStack.length === 0 && session.currentText === session.baseText) {
    return session;
  }
  return {
    baseText: session.baseText,
    currentText: session.baseText,
    undoStack: [],
  };
}

export interface HistoryComparisonExportInput {
  chapterOrder: number;
  chapterTitle: string;
  snapshotLabel: string;
  snapshotCreatedAt: string;
  isDeletedChapter?: boolean;
  currentText: string;
  historicalText: string;
}

export function buildHistoryComparisonMarkdown(input: HistoryComparisonExportInput): string {
  const headerLines = [
    `# 第 ${input.chapterOrder} 章 · ${input.chapterTitle || "未命名章节"}`,
    "",
    `- 历史快照：${input.snapshotLabel}`,
    `- 快照时间：${input.snapshotCreatedAt}`,
    `- 导出模式：${input.isDeletedChapter ? "已删章节只读提取" : "逐段对比导出（只读）"}`,
    "",
  ];

  if (input.isDeletedChapter) {
    return [
      ...headerLines,
      "> 该章节已在当前书稿中删除；以下内容为历史快照只读提取，未对正式书稿执行任何恢复或写入。",
      "",
      "## 历史快照正文",
      "",
      input.historicalText || "（空）",
      "",
    ].join("\n");
  }

  const diff = alignParagraphDiff(input.currentText, input.historicalText);
  const lines = [
    ...headerLines,
    `- 段落对比汇总：共 ${diff.summary.totalRows} 段（一致 ${diff.summary.sameCount} · 改写 ${diff.summary.modifiedCount} · 仅当前有 ${diff.summary.currentOnlyCount} · 仅历史有 ${diff.summary.historyOnlyCount}）`,
    "",
  ];

  for (const row of diff.rows) {
    const seq = row.rowIndex + 1;
    if (row.status === "same") {
      lines.push(`## 第 ${seq} 段（一致）`, "", row.current?.text ?? "", "");
    } else if (row.status === "modified") {
      lines.push(
        `## 第 ${seq} 段（改写）`,
        "",
        "### 当前正文",
        "",
        row.current?.text ?? "",
        "",
        "### 历史版本",
        "",
        row.history?.text ?? "",
        "",
      );
    } else if (row.status === "current_only") {
      lines.push(`## 第 ${seq} 段（仅当前草稿有）`, "", row.current?.text ?? "", "");
    } else {
      lines.push(`## 第 ${seq} 段（仅历史版本有）`, "", row.history?.text ?? "", "");
    }
  }

  return lines.join("\n");
}

export function buildHistoryExtractFilename(input: {
  chapterOrder: number;
  chapterTitle: string;
  kind: "compare" | "extract";
  ext: "md" | "txt";
}): string {
  const safeTitle = (input.chapterTitle || "chapter")
    .trim()
    .replace(/[\\/:*?"<>|\r\n]+/g, "_")
    .slice(0, 32);
  const suffix = input.kind === "compare" ? "compare" : "snapshot";
  return `ch${input.chapterOrder}_${safeTitle || "chapter"}_${suffix}.${input.ext}`;
}

export function triggerBrowserTextDownload(
  filename: string,
  content: string,
  mimeType = "text/plain;charset=utf-8",
): boolean {
  if (typeof document === "undefined" || typeof URL === "undefined" || typeof Blob === "undefined") {
    return false;
  }
  const blob = new Blob([content], { type: mimeType });
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = filename;
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(objectUrl);
  return true;
}
