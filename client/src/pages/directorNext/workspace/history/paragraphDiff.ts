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

export interface EditorCursorRange {
  start: number;
  end: number;
}

export interface HistoryAdoptionSnapshot {
  text: string;
  cursor: EditorCursorRange | null;
}

export interface HistoryAdoptionSession {
  baseText: string;
  baseCursor: EditorCursorRange | null;
  currentText: string;
  cursor: EditorCursorRange | null;
  undoStack: HistoryAdoptionSnapshot[];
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

export function remapCursorAfterTextEdit(
  cursor: EditorCursorRange | null,
  editStart: number,
  editEnd: number,
  replacementLength: number,
): EditorCursorRange | null {
  if (!cursor) {
    return null;
  }
  const delta = replacementLength - (editEnd - editStart);
  const remapOffset = (offset: number): number => {
    if (offset <= editStart) return offset;
    if (offset >= editEnd) return Math.max(0, offset + delta);
    return editStart + replacementLength;
  };
  const nextStart = remapOffset(cursor.start);
  const nextEnd = Math.max(nextStart, remapOffset(cursor.end));
  return { start: nextStart, end: nextEnd };
}

/**
 * Applies ONLY a single historical paragraph into currentText and remaps the editor cursor
 * deterministically across the spliced range without altering any other paragraph.
 */
export function applyParagraphAdoptionWithCursor(
  currentText: string,
  row: ParagraphDiffRow,
  mode: ParagraphAdoptionMode,
  cursor: EditorCursorRange | null,
): { nextText: string; nextCursor: EditorCursorRange | null } {
  const historySegment = row.history;
  if (!historySegment) {
    return { nextText: currentText, nextCursor: cursor };
  }

  const separator = detectParagraphSeparator(currentText);

  if (mode === "replace" && row.current) {
    const replacement = historySegment.text;
    const nextText =
      currentText.slice(0, row.current.from)
      + replacement
      + currentText.slice(row.current.to);
    return {
      nextText,
      nextCursor: remapCursorAfterTextEdit(cursor, row.current.from, row.current.to, replacement.length),
    };
  }

  if (mode === "insert_after") {
    if (!currentText.trim()) {
      return {
        nextText: historySegment.text,
        nextCursor: remapCursorAfterTextEdit(cursor, 0, currentText.length, historySegment.text.length),
      };
    }
    const currentSegments = splitParagraphSegments(currentText);
    const anchor = row.current
      ?? (row.insertAfterCurrentIndex !== null ? currentSegments[row.insertAfterCurrentIndex] ?? null : null);
    if (anchor) {
      const insertion = separator + historySegment.text;
      const nextText =
        currentText.slice(0, anchor.to)
        + insertion
        + currentText.slice(anchor.to);
      return {
        nextText,
        nextCursor: remapCursorAfterTextEdit(cursor, anchor.to, anchor.to, insertion.length),
      };
    }
    const prefix = historySegment.text + separator;
    return {
      nextText: prefix + currentText,
      nextCursor: remapCursorAfterTextEdit(cursor, 0, 0, prefix.length),
    };
  }

  // mode === "append" (or replace fallback when no matching current paragraph exists)
  if (!currentText.trim()) {
    return {
      nextText: historySegment.text,
      nextCursor: remapCursorAfterTextEdit(cursor, 0, currentText.length, historySegment.text.length),
    };
  }
  const trimmedRight = currentText.replace(/[ \t\r\n]+$/, "");
  const suffix = `${separator}${historySegment.text}`;
  const nextText = `${trimmedRight}${suffix}`;
  return {
    nextText,
    nextCursor: remapCursorAfterTextEdit(cursor, trimmedRight.length, currentText.length, suffix.length),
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
  return applyParagraphAdoptionWithCursor(currentText, row, mode, null).nextText;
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

export function createHistoryAdoptionSession(
  initialText: string,
  initialCursor: EditorCursorRange | null = null,
): HistoryAdoptionSession {
  const clonedCursor = initialCursor ? { start: initialCursor.start, end: initialCursor.end } : null;
  return {
    baseText: initialText,
    baseCursor: clonedCursor,
    currentText: initialText,
    cursor: clonedCursor,
    undoStack: [],
  };
}

export function pushHistoryAdoption(
  session: HistoryAdoptionSession,
  nextText: string,
  nextCursor: EditorCursorRange | null = session.cursor,
): HistoryAdoptionSession {
  if (nextText === session.currentText) {
    return session;
  }
  return {
    baseText: session.baseText,
    baseCursor: session.baseCursor,
    currentText: nextText,
    cursor: nextCursor ? { start: nextCursor.start, end: nextCursor.end } : null,
    undoStack: [...session.undoStack, { text: session.currentText, cursor: session.cursor }],
  };
}

export function undoHistoryAdoption(session: HistoryAdoptionSession): HistoryAdoptionSession {
  if (session.undoStack.length === 0) {
    return session;
  }
  const previous = session.undoStack[session.undoStack.length - 1];
  return {
    baseText: session.baseText,
    baseCursor: session.baseCursor,
    currentText: previous.text,
    cursor: previous.cursor ? { start: previous.cursor.start, end: previous.cursor.end } : null,
    undoStack: session.undoStack.slice(0, -1),
  };
}

export function resetHistoryAdoption(session: HistoryAdoptionSession): HistoryAdoptionSession {
  if (session.undoStack.length === 0 && session.currentText === session.baseText) {
    return session;
  }
  return {
    baseText: session.baseText,
    baseCursor: session.baseCursor,
    currentText: session.baseText,
    cursor: session.baseCursor ? { start: session.baseCursor.start, end: session.baseCursor.end } : null,
    undoStack: [],
  };
}

export interface HistoryComparisonExportLabels {
  untitledChapter: string;
  fieldSeparator?: string;
  formatChapterHeading: (order: number, title: string) => string;
  snapshotLabelField: string;
  snapshotTimeField: string;
  exportModeField: string;
  deletedExtractMode: string;
  paragraphCompareMode: string;
  deletedChapterNotice: string;
  historicalProseHeading: string;
  emptyProsePlaceholder: string;
  formatSummaryLine: (summary: ParagraphDiffSummary) => string;
  formatParagraphHeading: (seq: number, status: ParagraphDiffStatus) => string;
  currentProseSubheading: string;
  historyProseSubheading: string;
}

const DEFAULT_ZH_EXPORT_LABELS: HistoryComparisonExportLabels = {
  untitledChapter: "未命名章节",
  formatChapterHeading: (order, title) => `第 ${order} 章 · ${title}`,
  snapshotLabelField: "历史快照",
  snapshotTimeField: "快照时间",
  exportModeField: "导出模式",
  deletedExtractMode: "已删章节只读提取",
  paragraphCompareMode: "逐段对比导出（只读）",
  deletedChapterNotice: "该章节已在当前书稿中删除；以下内容为历史快照只读提取，未对正式书稿执行任何恢复或写入。",
  historicalProseHeading: "历史快照正文",
  emptyProsePlaceholder: "（空）",
  formatSummaryLine: (summary) =>
    `段落对比汇总：共 ${summary.totalRows} 段（一致 ${summary.sameCount} · 改写 ${summary.modifiedCount} · 仅当前有 ${summary.currentOnlyCount} · 仅历史有 ${summary.historyOnlyCount}）`,
  formatParagraphHeading: (seq, status) => {
    const label = status === "same"
      ? "一致"
      : status === "modified"
        ? "改写"
        : status === "current_only"
          ? "仅当前草稿有"
          : "仅历史版本有";
    return `第 ${seq} 段（${label}）`;
  },
  currentProseSubheading: "当前正文",
  historyProseSubheading: "历史版本",
};

export interface HistoryComparisonExportInput {
  chapterOrder: number;
  chapterTitle: string;
  snapshotLabel: string;
  snapshotCreatedAt: string;
  isDeletedChapter?: boolean;
  currentText: string;
  historicalText: string;
  labels?: Partial<HistoryComparisonExportLabels>;
}

export function buildHistoryComparisonMarkdown(input: HistoryComparisonExportInput): string {
  const labels: HistoryComparisonExportLabels = {
    ...DEFAULT_ZH_EXPORT_LABELS,
    ...input.labels,
  };
  const sep = labels.fieldSeparator ?? "：";
  const resolvedTitle = input.chapterTitle?.trim() || labels.untitledChapter;
  const headerLines = [
    `# ${labels.formatChapterHeading(input.chapterOrder, resolvedTitle)}`,
    "",
    `- ${labels.snapshotLabelField}${sep}${input.snapshotLabel}`,
    `- ${labels.snapshotTimeField}${sep}${input.snapshotCreatedAt}`,
    `- ${labels.exportModeField}${sep}${input.isDeletedChapter ? labels.deletedExtractMode : labels.paragraphCompareMode}`,
    "",
  ];

  if (input.isDeletedChapter) {
    return [
      ...headerLines,
      `> ${labels.deletedChapterNotice}`,
      "",
      `## ${labels.historicalProseHeading}`,
      "",
      input.historicalText || labels.emptyProsePlaceholder,
      "",
    ].join("\n");
  }

  const diff = alignParagraphDiff(input.currentText, input.historicalText);
  const lines = [
    ...headerLines,
    `- ${labels.formatSummaryLine(diff.summary)}`,
    "",
  ];

  for (const row of diff.rows) {
    const seq = row.rowIndex + 1;
    const heading = `## ${labels.formatParagraphHeading(seq, row.status)}`;
    if (row.status === "same") {
      lines.push(heading, "", row.current?.text ?? "", "");
    } else if (row.status === "modified") {
      lines.push(
        heading,
        "",
        `### ${labels.currentProseSubheading}`,
        "",
        row.current?.text ?? "",
        "",
        `### ${labels.historyProseSubheading}`,
        "",
        row.history?.text ?? "",
        "",
      );
    } else if (row.status === "current_only") {
      lines.push(heading, "", row.current?.text ?? "", "");
    } else {
      lines.push(heading, "", row.history?.text ?? "", "");
    }
  }

  return lines.join("\n");
}

export interface ResolvedCurrentCompareProse {
  text: string;
  ready: boolean;
  loading: boolean;
  failed: boolean;
}

/**
 * Resolves live chapter prose for historical comparison without ever leaking stale React Query
 * cache when a chapter has been cleared or is actively refreshing from the server.
 */
export function resolveCurrentCompareChapterProse(input: {
  isDeletedChapter: boolean;
  currentChapterNeedsLoad: boolean;
  currentChapterContent: string | null | undefined;
  fetchedProseRecordExists: boolean;
  fetchedProseContent: string | null | undefined;
  isLoading: boolean;
  isFetching: boolean;
  isError: boolean;
  isFetched: boolean;
}): ResolvedCurrentCompareProse {
  if (input.isDeletedChapter) {
    return { text: "", ready: true, loading: false, failed: false };
  }
  if (!input.currentChapterNeedsLoad) {
    return {
      text: input.currentChapterContent ?? "",
      ready: true,
      loading: false,
      failed: false,
    };
  }
  if (input.isLoading || input.isFetching) {
    return { text: "", ready: false, loading: true, failed: false };
  }
  if (input.isError || (input.isFetched && !input.fetchedProseRecordExists)) {
    return { text: "", ready: false, loading: false, failed: true };
  }
  if (input.fetchedProseRecordExists) {
    return {
      text: input.fetchedProseContent ?? "",
      ready: true,
      loading: false,
      failed: false,
    };
  }
  return { text: "", ready: false, loading: true, failed: false };
}

export interface HistoryComparisonExportReadiness {
  canExportMarkdown: boolean;
  blockedReason: "missing_snapshot" | "current_loading" | "current_error" | null;
}

export function resolveHistoryComparisonExportState(input: {
  hasSnapshotDetail: boolean;
  isDeletedChapter: boolean;
  currentChapterNeedsLoad: boolean;
  currentProseLoading: boolean;
  currentProseError: boolean;
  currentProseLoaded: boolean;
}): HistoryComparisonExportReadiness {
  if (!input.hasSnapshotDetail) {
    return { canExportMarkdown: false, blockedReason: "missing_snapshot" };
  }
  if (input.isDeletedChapter) {
    return { canExportMarkdown: true, blockedReason: null };
  }
  if (input.currentChapterNeedsLoad) {
    if (input.currentProseError) {
      return { canExportMarkdown: false, blockedReason: "current_error" };
    }
    if (input.currentProseLoading || !input.currentProseLoaded) {
      return { canExportMarkdown: false, blockedReason: "current_loading" };
    }
  }
  return { canExportMarkdown: true, blockedReason: null };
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
