import type { Descendant, Value } from "platejs";
import type { ChapterEditorCursorOperation, ChapterEditorOperation } from "@ai-novel/shared/types/novel";
import { chapterParagraphs, insertChapterContinuation as insertChapterContinuationAtOffset, normalizeChapterText, replaceChapterSelection } from "@ai-novel/shared/types/chapterEditor/document";
import type {
  ChapterEditorRequestBuilderInput,
  ChapterEditorSelectionRange,
} from "../chapterEditorTypes";

import { i18n } from "../../../../../i18n/index.ts";

export const CHAPTER_EDITOR_OPERATION_LABELS: Record<ChapterEditorOperation, string> = {
  get polish(){return i18n.t("presentation.operations.polish",{ns:"chapterEditor"});},
  get expand(){return i18n.t("presentation.operations.expand",{ns:"chapterEditor"});},
  get compress(){return i18n.t("presentation.operations.compress",{ns:"chapterEditor"});},
  get emotion(){return i18n.t("presentation.operations.emotion",{ns:"chapterEditor"});},
  get conflict(){return i18n.t("presentation.operations.conflict",{ns:"chapterEditor"});},
  get custom(){return i18n.t("presentation.operations.custom",{ns:"chapterEditor"});},
};

export const CHAPTER_EDITOR_CURSOR_OPERATION_LABELS: Record<ChapterEditorCursorOperation, string> = {
  get continue(){return i18n.t("presentation.cursorOperations.continue",{ns:"chapterEditor"});},
  get transition(){return i18n.t("presentation.cursorOperations.transition",{ns:"chapterEditor"});},
  get dialogue(){return i18n.t("presentation.cursorOperations.dialogue",{ns:"chapterEditor"});},
  get description(){return i18n.t("presentation.cursorOperations.description",{ns:"chapterEditor"});},
  get inner_thought(){return i18n.t("presentation.cursorOperations.inner_thought",{ns:"chapterEditor"});},
  get conflict(){return i18n.t("presentation.cursorOperations.conflict",{ns:"chapterEditor"});},
};

export function normalizeEditorText(text: string): string {
  return normalizeChapterText(text);
}

export function countEditorWords(text: string): number {
  return normalizeEditorText(text).replace(/\s+/g, "").length;
}

function splitParagraphs(text: string): string[] {
  return chapterParagraphs(text).map((paragraph) => paragraph.text);
}

export function normalizeChapterContent(text: string): string {
  return normalizeChapterText(text);
}

export function toPlateValue(text: string): Value {
  const paragraphs = splitParagraphs(text).map((line) => ({
    type: "p",
    children: [{ text: line }],
  }));
  return paragraphs.length > 0 ? paragraphs : [{ type: "p", children: [{ text: "" }] }];
}

function nodeToText(node: Descendant): string {
  if ("text" in node && typeof node.text === "string") {
    return node.text;
  }
  if ("children" in node && Array.isArray(node.children)) {
    return node.children.map((child) => nodeToText(child as Descendant)).join("");
  }
  return "";
}

export function toPlainText(value: Value): string {
  const paragraphs = (value as Descendant[])
    .map((node) => nodeToText(node));

  return paragraphs.length > 0 ? paragraphs.join("\n\n") : "";
}

type EditorPointLike = {
  path: number[];
  offset: number;
};

type EditorSelectionLike = {
  anchor: EditorPointLike;
  focus: EditorPointLike;
};

function comparePaths(left: number[], right: number[]): number {
  const length = Math.min(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    if (left[index] !== right[index]) {
      return left[index] - right[index];
    }
  }
  return left.length - right.length;
}

function comparePoints(left: EditorPointLike, right: EditorPointLike): number {
  const pathDiff = comparePaths(left.path, right.path);
  if (pathDiff !== 0) {
    return pathDiff;
  }
  return left.offset - right.offset;
}

function getNodeTextLength(node: Descendant): number {
  return nodeToText(node).length;
}

function getOffsetWithinParagraph(node: Descendant, path: number[], depth: number, leafOffset: number): number | null {
  if ("text" in node && typeof node.text === "string") {
    return depth === path.length ? Math.max(0, Math.min(leafOffset, node.text.length)) : null;
  }

  if (!("children" in node) || !Array.isArray(node.children)) {
    return null;
  }

  const childIndex = path[depth];
  if (typeof childIndex !== "number") {
    return null;
  }

  let total = 0;
  for (let index = 0; index < node.children.length; index += 1) {
    const child = node.children[index] as Descendant;
    if (index < childIndex) {
      total += getNodeTextLength(child);
      continue;
    }
    if (index === childIndex) {
      const nestedOffset = getOffsetWithinParagraph(child, path, depth + 1, leafOffset);
      return nestedOffset === null ? null : total + nestedOffset;
    }
    break;
  }

  return null;
}

function getAbsoluteOffsetFromPoint(value: Value, point: EditorPointLike): number | null {
  const nodes = value as Descendant[];
  const paragraphIndex = point.path[0];
  if (typeof paragraphIndex !== "number" || paragraphIndex < 0 || paragraphIndex >= nodes.length) {
    return null;
  }

  let total = 0;
  for (let index = 0; index < paragraphIndex; index += 1) {
    total += nodeToText(nodes[index]).length + 2;
  }

  const paragraph = nodes[paragraphIndex];
  const paragraphOffset = getOffsetWithinParagraph(paragraph, point.path, 1, point.offset);
  if (paragraphOffset === null) {
    return null;
  }

  return total + paragraphOffset;
}

export function getCursorOffsetFromValue(
  value: Value,
  point: EditorPointLike | null | undefined,
): number | null {
  return point ? getAbsoluteOffsetFromPoint(value, point) : null;
}

export function buildSelectionRangeFromValue(
  value: Value,
  selection: EditorSelectionLike | null | undefined,
): ChapterEditorSelectionRange | null {
  if (!selection) {
    return null;
  }

  const start = comparePoints(selection.anchor, selection.focus) <= 0 ? selection.anchor : selection.focus;
  const end = start === selection.anchor ? selection.focus : selection.anchor;

  const from = getAbsoluteOffsetFromPoint(value, start);
  const to = getAbsoluteOffsetFromPoint(value, end);
  const content = toPlainText(value);
  if (from === null || to === null || to <= from || to > content.length) {
    return null;
  }

  const text = content.slice(from, to);
  if (!text.trim()) {
    return null;
  }

  return {
    from,
    to,
    text,
  };
}

function findPointInNode(node: Descendant, path: number[], offset: number): EditorPointLike | null {
  if ("text" in node && typeof node.text === "string") {
    return { path, offset: Math.max(0, Math.min(offset, node.text.length)) };
  }
  if (!("children" in node) || !Array.isArray(node.children)) {
    return null;
  }
  let remaining = offset;
  for (let index = 0; index < node.children.length; index += 1) {
    const child = node.children[index] as Descendant;
    const childLength = getNodeTextLength(child);
    if (remaining <= childLength) {
      return findPointInNode(child, [...path, index], remaining);
    }
    remaining -= childLength;
  }
  const lastIndex = node.children.length - 1;
  if (lastIndex < 0) {
    return { path, offset: 0 };
  }
  const lastChild = node.children[lastIndex] as Descendant;
  return findPointInNode(lastChild, [...path, lastIndex], getNodeTextLength(lastChild));
}

/** Inverse of getCursorOffsetFromValue: map a plain-text offset back to an editor point. */
export function getPointFromAbsoluteOffset(
  value: Value,
  offset: number,
): EditorPointLike | null {
  const nodes = value as Descendant[];
  if (nodes.length === 0) {
    return null;
  }
  let remaining = Math.max(0, offset);
  for (let index = 0; index < nodes.length; index += 1) {
    const textLength = getNodeTextLength(nodes[index]);
    if (remaining <= textLength) {
      return findPointInNode(nodes[index], [index], remaining);
    }
    remaining -= textLength + 2;
  }
  const lastIndex = nodes.length - 1;
  return findPointInNode(nodes[lastIndex], [lastIndex], getNodeTextLength(nodes[lastIndex]));
}

export interface ParagraphSpan {
  /** First paragraph index that differs. */
  start: number;
  /** One past the last differing paragraph in the old text. */
  oldEnd: number;
  /** One past the last differing paragraph in the new text. */
  newEnd: number;
}

/**
 * Smallest paragraph span that turns oldParagraphs into newParagraphs:
 * replace oldParagraphs[start..oldEnd) with newParagraphs[start..newEnd).
 * Lets external content updates patch only the changed paragraphs so the
 * editor keeps its history and selection.
 */
export function computeParagraphSpan(oldParagraphs: string[], newParagraphs: string[]): ParagraphSpan {
  let start = 0;
  const minLength = Math.min(oldParagraphs.length, newParagraphs.length);
  while (start < minLength && oldParagraphs[start] === newParagraphs[start]) {
    start += 1;
  }
  let oldEnd = oldParagraphs.length;
  let newEnd = newParagraphs.length;
  while (oldEnd > start && newEnd > start && oldParagraphs[oldEnd - 1] === newParagraphs[newEnd - 1]) {
    oldEnd -= 1;
    newEnd -= 1;
  }
  return { start, oldEnd, newEnd };
}

export function normalizeValuePayload(payload: unknown): Value {
  if (Array.isArray(payload)) {
    return payload as Value;
  }
  if (payload && typeof payload === "object" && "value" in payload) {
    const value = (payload as { value?: unknown }).value;
    if (Array.isArray(value)) {
      return value as Value;
    }
  }
  return [];
}

type ParagraphWindow = {
  beforeParagraphs: string[];
  afterParagraphs: string[];
};

export function getParagraphWindow(content: string, selection: ChapterEditorSelectionRange): ParagraphWindow {
  const paragraphs = splitParagraphs(content);
  const paragraphRanges: Array<{ text: string; start: number; end: number }> = [];
  let cursor = 0;

  for (const text of paragraphs) {
    const start = cursor;
    const end = start + text.length;
    paragraphRanges.push({
      text,
      start,
      end,
    });
    cursor = end + 2;
  }

  if (paragraphRanges.length === 0) {
    return { beforeParagraphs: [], afterParagraphs: [] };
  }

  const startIndex = paragraphRanges.findIndex((paragraph) => selection.from >= paragraph.start && selection.from <= paragraph.end);
  const endIndex = paragraphRanges.findIndex((paragraph) => selection.to >= paragraph.start && selection.to <= paragraph.end);
  const fallbackStartIndex = paragraphRanges.findIndex((paragraph) => paragraph.end >= selection.from);
  const resolvedStart = startIndex >= 0 ? startIndex : fallbackStartIndex >= 0 ? fallbackStartIndex : 0;
  const resolvedEnd = endIndex >= 0 ? endIndex : resolvedStart;

  return {
    beforeParagraphs: paragraphRanges.slice(Math.max(0, resolvedStart - 3), resolvedStart).map((paragraph) => paragraph.text),
    afterParagraphs: paragraphRanges.slice(resolvedEnd + 1, resolvedEnd + 3).map((paragraph) => paragraph.text),
  };
}

export function applyCandidateToContent(content: string, selection: ChapterEditorSelectionRange, replacement: string): string {
  return replaceChapterSelection(content, selection, replacement);
}

export function insertChapterContinuation(content: string, offset: number, insertion: string): string {
  return insertChapterContinuationAtOffset(content, offset, insertion);
}

export function getParagraphIndicesForRange(content: string, selection: Pick<ChapterEditorSelectionRange, "from" | "to">) {
  const paragraphs = splitParagraphs(content);
  const paragraphRanges: Array<{ start: number; end: number }> = [];
  let cursor = 0;

  for (const text of paragraphs) {
    const start = cursor;
    const end = start + text.length;
    paragraphRanges.push({ start, end });
    cursor = end + 2;
  }

  if (paragraphRanges.length === 0) {
    return null;
  }

  const startIndex = paragraphRanges.findIndex((paragraph) => selection.from >= paragraph.start && selection.from <= paragraph.end);
  const endIndex = paragraphRanges.findIndex((paragraph) => selection.to >= paragraph.start && selection.to <= paragraph.end);
  const resolvedStart = startIndex >= 0 ? startIndex : paragraphRanges.findIndex((paragraph) => paragraph.end >= selection.from);
  const resolvedEnd = endIndex >= 0 ? endIndex : resolvedStart;
  if (resolvedStart < 0 || resolvedEnd < 0) {
    return null;
  }

  return {
    startIndex: resolvedStart,
    endIndex: resolvedEnd,
  };
}

export function getParagraphSelection(content: string, paragraphIndex: number): ChapterEditorSelectionRange | null {
  const paragraph = chapterParagraphs(content).find((item) => item.index === paragraphIndex);
  if (!paragraph || !paragraph.text.trim()) {
    return null;
  }
  return {
    from: paragraph.from,
    to: paragraph.to,
    text: paragraph.text,
  };
}

export function buildAiRevisionRequest(input: ChapterEditorRequestBuilderInput) {
  const contentSnapshot = normalizeChapterContent(input.content);
  const selection = input.scope === "selection" ? input.selection ?? null : null;
  return {
    source: input.source,
    scope: input.scope,
    presetOperation: input.presetOperation,
    instruction: input.instruction?.trim() || undefined,
    repairBrief: input.repairBrief,
    contentSnapshot,
    selection: selection
      ? {
        from: selection.from,
        to: selection.to,
        text: selection.text,
      }
      : undefined,
    context: selection ? getParagraphWindow(contentSnapshot, selection) : undefined,
    constraints: {
      keepFacts: true,
      keepPov: true,
      noUnauthorizedSetting: true,
      preserveCoreInfo: true,
    },
    provider: input.provider,
    model: input.model,
    temperature: input.temperature,
  };
}

export function getSaveStatusLabel(status: "idle" | "saving" | "saved" | "error", isDirty: boolean): string {
  if (status === "saving") {
    return i18n.t("presentation.saveStates.saving",{ns:"chapterEditor"});
  }
  if (status === "saved" && !isDirty) {
    return i18n.t("presentation.saveStates.saved",{ns:"chapterEditor"});
  }
  if (status === "error") {
    return i18n.t("presentation.saveStates.error",{ns:"chapterEditor"});
  }
  return isDirty ? i18n.t("presentation.saveStates.dirty",{ns:"chapterEditor"}) : i18n.t("presentation.saveStates.synced",{ns:"chapterEditor"});
}
