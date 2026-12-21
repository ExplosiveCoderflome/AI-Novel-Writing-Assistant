import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, formatNumber } from "@/i18n";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Value } from "platejs";
import { ParagraphPlugin, Plate, PlateContent, usePlateEditor } from "platejs/react";
import type { ChapterEditorDiffChunk, ChapterEditorOperation } from "@ai-novel/shared/types/novel";
import type { HumanStyleIssueTag } from "@ai-novel/shared/types/styleEngine";
import { applySelectedChapterEditorDiff, groupChapterEditorDiffChanges } from "@ai-novel/shared/types/chapterEditor/document";
import type { ChapterEditorDiffChange } from "@ai-novel/shared/types/chapterEditor/document";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { ChapterEditorLayoutMode, ChapterEditorSelectionRange } from "./chapterEditorTypes";
import { QuickHumanFeedbackBar } from "./assistant/QuickHumanFeedbackBar";
import { buildDomRangeForAbsoluteOffsets } from "./document/selectionHighlight";
import {
  READING_FONT_OPTIONS,
  readingTextStyle,
  useReadingDisplayPreferences,
} from "@/pages/directorNext/workspace/reading";
import {
  CHAPTER_EDITOR_OPERATION_LABELS,
  buildSelectionRangeFromValue,
  computeParagraphSpan,
  extractGhostSuggestion,
  getCursorOffsetFromValue,
  getParagraphIndicesForRange,
  getPointFromAbsoluteOffset,
  isParagraphEndOffset,
  normalizeChapterContent,
  normalizeEditorText,
  normalizeValuePayload,
  toPlainText,
  toPlateValue,
} from "./document";

type ChapterEditorPreview =
  | {
    mode: "loading";
    from: number;
    to: number;
    originalText: string;
  }
  | {
    mode: "inline";
    from: number;
    to: number;
    diffChunks: ChapterEditorDiffChunk[];
    selectedChangeIds: ReadonlySet<string>;
    originalText: string;
    candidateText: string;
  }
  | {
    mode: "block";
    from: number;
    to: number;
    diffChunks: ChapterEditorDiffChunk[];
    selectedChangeIds: ReadonlySet<string>;
    originalText: string;
    candidateText: string;
  };

interface ChapterTextEditorProps {
  value: string;
  readOnly?: boolean;
  onChange: (next: string) => void;
  onSelectionChange: (selection: ChapterEditorSelectionRange | null) => void;
  onCursorChange: (offset: number | null) => void;
  preview?: ChapterEditorPreview | null;
  focusRange?: Pick<ChapterEditorSelectionRange, "from" | "to"> | null;
  focusSource?: "selection" | "diagnostic" | "focused-review";
  focusRequestKey?: number;
  /** Changes only when the underlying document is wholesale replaced (e.g. another chapter). */
  documentKey?: string;
  /** Runs a preset AI operation on the current selection from the floating quick bar. */
  onQuickOperation?: (operation: ChapterEditorOperation) => void;
  onQuickInstruction?: (instruction: string) => void;
  onQuickHumanFeedback?: (input: {
    issueTags: HumanStyleIssueTag[];
    feedbackNote?: string;
    mode: "rewrite" | "record";
  }) => void;
  recordingHumanFeedback?: boolean;
  /** Fetches a continuation candidate for ghost text; resolves null when none. */
  onGhostSuggest?: (content: string, offset: number) => Promise<string | null>;
  /** When true, ghost suggestions are not requested (busy / candidate open). */
  ghostSuspended?: boolean;
  /** Editor layout mode, controlled by the host shell; shown in the settings dialog. */
  layoutMode?: ChapterEditorLayoutMode;
  onLayoutModeChange?: (mode: ChapterEditorLayoutMode) => void;
  /** Host-page actions rendered beside the 正文 title (standard layout only). */
  headerExtra?: React.ReactNode;
  /** Text ranges with open diagnostic cards; their paragraphs get a gutter marker. */
  diagnosticRanges?: Array<{ from: number; to: number }>;
}

const QUICK_OPERATIONS: ChapterEditorOperation[] = ["polish", "expand", "compress", "emotion", "conflict"];
const QUICK_BAR_WIDTH = 520;
const QUICK_BAR_HEIGHT = 44;
const QUICK_BAR_POINTER_DELAY_MS = 80;
const QUICK_BAR_KEYBOARD_DELAY_MS = 180;

const EDITOR_BODY_CLASS_NAME = "prose prose-sm max-w-none min-w-0 overflow-hidden break-words antialiased tracking-[0.01em] text-[length:var(--cte-font-size,16px)] leading-[var(--cte-line-height,1.95)] [font-family:var(--cte-font-family)] dark:prose-invert [&_p]:mb-5 [&_p:last-child]:mb-0 [&_code]:break-all [&_pre]:max-w-full [&_pre]:overflow-x-auto [&_pre]:whitespace-pre-wrap [&_pre]:break-words";
const INLINE_PREVIEW_BODY_CLASS_NAME = `${EDITOR_BODY_CLASS_NAME} whitespace-pre-wrap`;
const READONLY_BODY_CLASS_NAME = "min-w-0 break-words antialiased tracking-[0.01em] text-[length:var(--cte-font-size,16px)] leading-[var(--cte-line-height,1.95)] [font-family:var(--cte-font-family)]";

interface EditorTypography {
  fontSize: number;
  lineHeight: number;
}

const FONT_SIZE_STEPS = [15, 17, 19];
const LINE_HEIGHT_STEPS = [1.9, 2.13, 2.4];
const TYPOGRAPHY_STORAGE_KEY = "ai-novel:chapter-editor:typography:v1";
const GHOST_STORAGE_KEY = "ai-novel:chapter-editor:ghost:v1";
const GHOST_DEBOUNCE_MS = 900;

function loadTypography(): EditorTypography & { focusMode: boolean } {
  const fallback = { fontSize: 15, lineHeight: 2.13, focusMode: false };
  try {
    const raw = globalThis.localStorage?.getItem(TYPOGRAPHY_STORAGE_KEY);
    if (!raw) {
      return fallback;
    }
    const parsed = JSON.parse(raw) as Partial<EditorTypography & { focusMode: boolean }>;
    return {
      fontSize: FONT_SIZE_STEPS.includes(parsed.fontSize ?? 0) ? parsed.fontSize! : fallback.fontSize,
      lineHeight: LINE_HEIGHT_STEPS.includes(parsed.lineHeight ?? 0) ? parsed.lineHeight! : fallback.lineHeight,
      focusMode: parsed.focusMode === true,
    };
  } catch {
    return fallback;
  }
}
const SURFACE_INNER_PADDING_CLASS_NAME = "pl-14";

function splitDisplayParagraphs(text: string): string[] {
  const normalized = normalizeChapterContent(text);
  if (!normalized) {
    return [];
  }
  return normalized.split(/\n{2,}/).map((paragraph) => paragraph.trim()).filter(Boolean);
}

function TextBlock(props: { text: string; className?: string }) {
  useUiTranslation("chapterEditor");
  const { text, className } = props;
  const paragraphs = splitDisplayParagraphs(text);
  if (paragraphs.length === 0) {
    return null;
  }

  return (
    <div className={`${READONLY_BODY_CLASS_NAME} ${className ?? ""}`.trim()}>
      {paragraphs.map((paragraph, index) => (
        <p key={`${index}:${paragraph.slice(0, 16)}`} className="mb-6 last:mb-0">
          {paragraph}
        </p>
      ))}
    </div>
  );
}

function getParagraphElements(surface: HTMLDivElement): HTMLElement[] {
  const richTextRoot = surface.querySelector('[contenteditable="true"]') as HTMLDivElement | null;
  const searchRoot = richTextRoot ?? surface;
  const candidates = Array.from(
    searchRoot.querySelectorAll<HTMLElement>('[data-slate-node="element"], p'),
  );

  return candidates.filter((node) => node.textContent?.trim());
}

function renderDiffChunk(chunk: ChapterEditorDiffChunk, change: ChapterEditorDiffChange | undefined, selected: boolean) {
  if (chunk.type === "equal") {
    return <span key={chunk.id}>{chunk.text}</span>;
  }
  if (chunk.type === "insert") {
    return (
      <span key={chunk.id} className={`rounded px-0.5 ${selected ? "bg-emerald-100/90 text-emerald-950" : "bg-muted/40 text-muted-foreground"}`} data-diff-change-id={change?.id}>
        {chunk.text}
      </span>
    );
  }
  return (
    <span key={chunk.id} className={`rounded px-0.5 line-through ${selected ? "bg-rose-100/80 text-rose-900" : "bg-muted/40 text-muted-foreground"}`} data-diff-change-id={change?.id}>
      {chunk.text}
    </span>
  );
}

function renderLoadingPreview(
  preview: Extract<ChapterEditorPreview, { mode: "loading" }>,
  previewContent: { before: string; after: string },
  surfaceRef: React.RefObject<HTMLDivElement | null>,
) {
  const isInsertion = preview.from === preview.to && preview.originalText.length === 0;
  return (
    <div ref={surfaceRef} className={`space-y-4 rounded-2xl bg-muted/10 p-4 ${SURFACE_INNER_PADDING_CLASS_NAME}`}>
      <TextBlock text={previewContent.before} className="text-foreground" />

      <div className="space-y-3">
        <div className="rounded-2xl border border-amber-200/80 bg-amber-50/80 p-4">
          <div className="mb-2 text-xs font-medium text-amber-700">{isInsertion ? uiI18n.t("pendingInsertionPoint", {ns: "chapterEditor"}) : uiI18n.t("originalTextToRevise", {ns: "chapterEditor"})}</div>
          {isInsertion ? <div className="text-sm text-amber-950">{uiI18n.t("theAiCandidateWillBeInsertedAtTheCursor", {ns: "chapterEditor"})}</div> : <TextBlock text={preview.originalText} className="text-amber-950" />}
        </div>
        <div className="rounded-2xl border border-dashed border-border/70 bg-background/80 p-4">
          <div className="mb-2 text-xs font-medium text-muted-foreground">{uiI18n.t("aiIsGeneratingCandidates", {ns: "chapterEditor"})}</div>
          <div className="space-y-2">
            <div className="h-4 w-11/12 rounded-full bg-muted/70" />
            <div className="h-4 w-full rounded-full bg-muted/60" />
            <div className="h-4 w-4/5 rounded-full bg-muted/50" />
          </div>
        </div>
      </div>

      <TextBlock text={previewContent.after} className="text-foreground" />
    </div>
  );
}

function renderBlockPreview(
  preview: Extract<ChapterEditorPreview, { mode: "block" }>,
  previewContent: { before: string; after: string },
  surfaceRef: React.RefObject<HTMLDivElement | null>,
) {
  const isInsertion = preview.from === preview.to && preview.originalText.length === 0;
  let selectedText = preview.candidateText;
  try {
    selectedText = applySelectedChapterEditorDiff(preview.originalText, preview.candidateText, preview.diffChunks, preview.selectedChangeIds);
  } catch {
    // The review panel surfaces the validation error; keep the full candidate visible as context.
  }
  return (
    <div ref={surfaceRef} className={`space-y-4 rounded-2xl bg-muted/10 p-4 ${SURFACE_INNER_PADDING_CLASS_NAME}`}>
      <TextBlock text={previewContent.before} className="text-foreground" />

      <div className="space-y-3">
        <div className="rounded-2xl border border-rose-200/80 bg-rose-50/80 p-4">
          <div className="mb-2 text-xs font-medium text-rose-700">{isInsertion ? uiI18n.t("insertionPoint", {ns: "chapterEditor"}) : uiI18n.t("originalText", {ns: "chapterEditor"})}</div>
          {isInsertion ? <div className="text-sm text-rose-950">{uiI18n.t("noOriginalTextWillBeDeletedHereTheCandidate", {ns: "chapterEditor"})}</div> : <TextBlock text={preview.originalText} className="text-rose-950" />}
        </div>
        <div className="rounded-2xl border border-emerald-200/80 bg-emerald-50/90 p-4">
          <div className="mb-2 text-xs font-medium text-emerald-700">{uiI18n.t("changesToApply", {ns: "chapterEditor"})}</div>
          {selectedText === preview.originalText || !selectedText.trim() ? (
            <div className="text-sm text-emerald-950/70">{uiI18n.t("noChangesAreSelectedForApplication", {ns: "chapterEditor"})}</div>
          ) : (
            <TextBlock text={selectedText} className="text-emerald-950" />
          )}
        </div>
      </div>

      <TextBlock text={previewContent.after} className="text-foreground" />
    </div>
  );
}

export default function ChapterTextEditor(props: ChapterTextEditorProps) {
  useUiTranslation("chapterEditor");
  const { value, readOnly = false, onChange, onSelectionChange, onCursorChange, preview, focusRange = null, focusSource = "selection", focusRequestKey = 0, documentKey, onQuickOperation, onQuickInstruction, onQuickHumanFeedback, recordingHumanFeedback = false, onGhostSuggest, ghostSuspended = false, layoutMode, onLayoutModeChange, headerExtra, diagnosticRanges } = props;
  const [initialText] = useState(() => normalizeChapterContent(value));
  const [internalText, setInternalText] = useState(initialText);
  const [typography, setTypography] = useState(loadTypography);
  const { preferences: readingDisplay, updatePreferences: setReadingDisplay } = useReadingDisplayPreferences();
  const sharedFontFamily = readingTextStyle(readingDisplay).fontFamily;
  const [activeParagraphIndex, setActiveParagraphIndex] = useState<number | null>(null);
  const keyboardNavRef = useRef(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [replaceValue, setReplaceValue] = useState("");
  const [matchIndex, setMatchIndex] = useState(0);
  const findInputRef = useRef<HTMLInputElement | null>(null);
  const [caretOffset, setCaretOffset] = useState<number | null>(null);
  const [ghostEnabled, setGhostEnabled] = useState(() => {
    try {
      return globalThis.localStorage?.getItem(GHOST_STORAGE_KEY) === "on";
    } catch {
      return false;
    }
  });
  const [ghost, setGhost] = useState<{ offset: number; text: string; top: number; left: number; width: number; indent: number } | null>(null);
  const ghostRequestRef = useRef(false);

  useEffect(() => {
    try {
      globalThis.localStorage?.setItem(GHOST_STORAGE_KEY, ghostEnabled ? "on" : "off");
    } catch {
      // Best-effort persistence.
    }
    if (!ghostEnabled) {
      setGhost(null);
    }
  }, [ghostEnabled]);


  useEffect(() => {
    try {
      globalThis.localStorage?.setItem(TYPOGRAPHY_STORAGE_KEY, JSON.stringify(typography));
    } catch {
      // Persistence is best-effort; the in-memory setting still applies.
    }
  }, [typography]);

  const cycleTypography = useCallback((key: "fontSize" | "lineHeight", direction: 1 | -1) => {
    setTypography((current) => {
      const steps = key === "fontSize" ? FONT_SIZE_STEPS : LINE_HEIGHT_STEPS;
      const index = steps.indexOf(current[key]);
      const nextIndex = Math.min(Math.max(index + direction, 0), steps.length - 1);
      return { ...current, [key]: steps[nextIndex] };
    });
  }, []);
  const [paragraphMarkerOffsets, setParagraphMarkerOffsets] = useState<Array<{ index: number; top: number; lineHeight: number }>>([]);
  const [editorFocused, setEditorFocused] = useState(false);
  const [quickBar, setQuickBar] = useState<{ top: number; left: number; maxWidth: number } | null>(null);
  const [quickPromptOpen, setQuickPromptOpen] = useState(false);

  useEffect(() => {
    if (!quickBar) {
      setQuickPromptOpen(false);
    }
  }, [quickBar]);
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const isUserEditingRef = useRef(false);
  const editorFocusedRef = useRef(false);
  const lastScrolledFocusSignatureRef = useRef<string | null>(null);
  const isPointerSelectingRef = useRef(false);
  const selectionCommitTimerRef = useRef<ReturnType<typeof globalThis.setTimeout> | null>(null);
  const documentKeyRef = useRef(documentKey);
  const internalTextRef = useRef(initialText);
  internalTextRef.current = internalText;

  const editor = usePlateEditor(
    {
      plugins: [ParagraphPlugin],
      value: toPlateValue(initialText),
    },
    [],
  );

  const findMatches = useMemo(() => {
    if (!findOpen || !findQuery) {
      return [] as number[];
    }
    const offsets: number[] = [];
    let cursor = 0;
    for (;;) {
      const found = internalText.indexOf(findQuery, cursor);
      if (found === -1) {
        break;
      }
      offsets.push(found);
      cursor = found + Math.max(findQuery.length, 1);
    }
    return offsets;
  }, [findOpen, findQuery, internalText]);

  useEffect(() => {
    if (findOpen) {
      findInputRef.current?.focus();
      findInputRef.current?.select();
    }
  }, [findOpen]);

  const navigateToMatch = useCallback((index: number) => {
    if (!editor || findMatches.length === 0 || !findQuery) {
      return;
    }
    const clamped = Math.min(Math.max(index, 0), findMatches.length - 1);
    setMatchIndex(clamped);
    const from = findMatches[clamped];
    const to = from + findQuery.length;
    const value = editor.children as Value;
    const anchor = getPointFromAbsoluteOffset(value, from);
    const focus = getPointFromAbsoluteOffset(value, to);
    if (!anchor || !focus) {
      return;
    }
    editor.tf.focus();
    editor.tf.select({ anchor, focus });
    const indices = getParagraphIndicesForRange(internalTextRef.current, { from, to });
    if (indices) {
      setActiveParagraphIndex(indices.startIndex);
    }
  }, [editor, findMatches, findQuery]);

  useEffect(() => {
    if (findOpen && findQuery && findMatches.length > 0) {
      navigateToMatch(0);
    }
    // Only re-anchor when the query itself changes; match list shifts from
    // replacements keep the current index (clamped by navigateToMatch).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [findQuery, findOpen]);

  const replaceCurrentMatch = useCallback(() => {
    if (findMatches.length === 0 || !findQuery) {
      return;
    }
    const from = findMatches[Math.min(matchIndex, findMatches.length - 1)];
    const nextText = internalText.slice(0, from) + replaceValue + internalText.slice(from + findQuery.length);
    onChange(nextText);
  }, [findMatches, findQuery, internalText, matchIndex, onChange, replaceValue]);

  const replaceAllMatches = useCallback(() => {
    if (findMatches.length === 0 || !findQuery) {
      return;
    }
    onChange(internalText.split(findQuery).join(replaceValue));
    setMatchIndex(0);
  }, [findMatches.length, findQuery, internalText, onChange, replaceValue]);

  // External content changes (AI write-back, snapshot load, saved-version
  // refresh) patch only the changed paragraph span inside one history batch,
  // so the editor instance, its undo history and the caret survive. A
  // documentKey change means a wholesale document switch: replace everything
  // and drop history so undo can never restore another chapter's text.
  const applyExternalText = useCallback((nextText: string, wholesale: boolean) => {
    if (!editor) {
      return;
    }
    if (wholesale) {
      editor.tf.setValue(toPlateValue(nextText));
      const history = (editor as unknown as { history?: { undos: unknown[]; redos: unknown[] } }).history;
      if (history) {
        history.undos = [];
        history.redos = [];
      }
      setInternalText(nextText);
      onSelectionChange(null);
      onCursorChange(null);
      setQuickBar(null);
      return;
    }
    const currentValue = editor.children as Value;
    const currentText = toPlainText(currentValue);
    if (currentText === nextText) {
      setInternalText(nextText);
      return;
    }
    const hadFocus = editorFocusedRef.current;
    const anchorOffset = hadFocus ? getCursorOffsetFromValue(currentValue, editor.selection?.anchor) : null;
    const focusOffset = hadFocus ? getCursorOffsetFromValue(currentValue, editor.selection?.focus) : null;
    const oldParagraphs = currentText ? currentText.split("\n\n") : [];
    const newParagraphs = nextText ? nextText.split("\n\n") : [];
    const span = computeParagraphSpan(oldParagraphs, newParagraphs);
    editor.tf.withNewBatch(() => {
      for (let index = span.oldEnd - 1; index >= span.start; index -= 1) {
        editor.tf.removeNodes({ at: [index] });
      }
      if (span.newEnd > span.start) {
        editor.tf.insertNodes(toPlateValue(newParagraphs.slice(span.start, span.newEnd).join("\n\n")), { at: [span.start] });
      }
      if (editor.children.length === 0) {
        editor.tf.insertNodes(toPlateValue(""), { at: [0] });
      }
    });
    if (hadFocus && anchorOffset !== null && focusOffset !== null) {
      const nextValue = editor.children as Value;
      const anchor = getPointFromAbsoluteOffset(nextValue, anchorOffset);
      const focus = getPointFromAbsoluteOffset(nextValue, focusOffset);
      if (anchor && focus) {
        editor.tf.select({ anchor, focus });
      }
    } else {
      onSelectionChange(null);
      onCursorChange(null);
    }
    setInternalText(nextText);
    setQuickBar(null);
  }, [editor, onCursorChange, onSelectionChange]);

  useEffect(() => {
    const nextText = normalizeChapterContent(value);
    const wholesale = documentKey !== undefined && documentKeyRef.current !== documentKey;
    if (wholesale) {
      documentKeyRef.current = documentKey;
    }
    if (!wholesale && nextText === internalTextRef.current) {
      return;
    }
    applyExternalText(nextText, wholesale);
  }, [applyExternalText, documentKey, value]);

  useEffect(() => {
    if (preview || readOnly) {
      onSelectionChange(null);
      onCursorChange(null);
      setQuickBar(null);
    }
  }, [onCursorChange, onSelectionChange, preview, readOnly]);

  // Floating quick bar placement: below the selection when the visible area
  // leaves room, above it otherwise, clamped inside the text column so it
  // never covers the selected lines themselves (the #178 positioning rule).
  const updateQuickBar = useCallback(() => {
    if (!onQuickOperation || preview || readOnly) {
      setQuickBar(null);
      return;
    }
    const wrap = wrapRef.current;
    const container = scrollContainerRef.current;
    const selectionObject = globalThis.window?.getSelection?.();
    if (!wrap || !container || !selectionObject || selectionObject.isCollapsed || selectionObject.rangeCount === 0) {
      setQuickBar(null);
      return;
    }
    const rect = selectionObject.getRangeAt(0).getBoundingClientRect();
    const wrapRect = wrap.getBoundingClientRect();
    const containerRect = container.getBoundingClientRect();
    // Prefer placing above the selection so the floating bar never covers the following paragraph.
    const spaceAbove = rect.top - containerRect.top;
    const top = spaceAbove >= QUICK_BAR_HEIGHT + 16
      ? rect.top - wrapRect.top - QUICK_BAR_HEIGHT - 10
      : rect.bottom - wrapRect.top + 8;
    // The bar sizes to its content and wraps inside the text column; in the
    // three-column layout the column can be narrower than the full button
    // row, so never let the bar stick out of the wrap.
    const barWidth = Math.min(QUICK_BAR_WIDTH, Math.max(wrapRect.width - 16, 120));
    const left = Math.min(
      Math.max(rect.left - wrapRect.left, 8),
      Math.max(wrapRect.width - barWidth - 8, 8),
    );
    setQuickBar({ top: Math.max(top, 8), left, maxWidth: barWidth });
  }, [onQuickOperation, preview, readOnly]);

  const clearPendingSelectionCommit = useCallback(() => {
    if (selectionCommitTimerRef.current !== null) {
      globalThis.clearTimeout(selectionCommitTimerRef.current);
      selectionCommitTimerRef.current = null;
    }
  }, []);

  const updateSelection = useCallback(() => {
    if (!editor || preview || readOnly) {
      onSelectionChange(null);
      onCursorChange(null);
      setQuickBar(null);
      return;
    }

    const surface = surfaceRef.current;
    // Keep the last prose target while the author uses the AI controls.
    if (!surface || !surface.contains(surface.ownerDocument.activeElement)) {
      return;
    }
    const selectionObject = globalThis.window?.getSelection?.();
    if (!selectionObject || selectionObject.rangeCount === 0
      || !surface.contains(selectionObject.anchorNode) || !surface.contains(selectionObject.focusNode)) {
      setQuickBar(null);
      return;
    }
    if (selectionObject.isCollapsed) {
      const point = editor.selection?.anchor as { path: number[]; offset: number } | undefined;
      const offset = getCursorOffsetFromValue(editor.children as Value, point);
      onSelectionChange(null);
      onCursorChange(offset);
      setQuickBar(null);
      setCaretOffset(offset);
      if (offset !== null) {
        const indices = getParagraphIndicesForRange(internalTextRef.current, { from: offset, to: offset });
        setActiveParagraphIndex(indices ? indices.startIndex : null);
      }
      return;
    }

    const selectionRange = buildSelectionRangeFromValue(editor.children as Value, editor.selection as {
      anchor: { path: number[]; offset: number };
      focus: { path: number[]; offset: number };
    } | null);
    if (!selectionRange) {
      onSelectionChange(null);
      onCursorChange(null);
      setQuickBar(null);
      return;
    }

    onSelectionChange(selectionRange);
    onCursorChange(null);
    setCaretOffset(null);
    const rangeIndices = getParagraphIndicesForRange(internalTextRef.current, selectionRange);
    setActiveParagraphIndex(rangeIndices ? rangeIndices.startIndex : null);
    updateQuickBar();
  }, [editor, onCursorChange, onSelectionChange, preview, readOnly, updateQuickBar]);

  const scheduleSelectionCommit = useCallback((delayMs: number) => {
    clearPendingSelectionCommit();
    selectionCommitTimerRef.current = globalThis.setTimeout(() => {
      selectionCommitTimerRef.current = null;
      updateSelection();
    }, delayMs);
  }, [clearPendingSelectionCommit, updateSelection]);

  const handlePlateSelectionChange = useCallback(() => {
    // Wait until pointer release so mouse dragging never triggers mid-drag toolbar flashes or parent re-renders.
    if (isPointerSelectingRef.current) {
      return;
    }
    const selectionObject = globalThis.window?.getSelection?.();
    if (!selectionObject || selectionObject.rangeCount === 0 || selectionObject.isCollapsed) {
      clearPendingSelectionCommit();
      updateSelection();
      return;
    }
    setQuickBar(null);
    scheduleSelectionCommit(QUICK_BAR_KEYBOARD_DELAY_MS);
  }, [clearPendingSelectionCommit, scheduleSelectionCommit, updateSelection]);

  useEffect(() => {
    const handleWindowMouseUp = () => {
      if (!isPointerSelectingRef.current) {
        return;
      }
      isPointerSelectingRef.current = false;
      scheduleSelectionCommit(QUICK_BAR_POINTER_DELAY_MS);
    };
    window.addEventListener("mouseup", handleWindowMouseUp);
    return () => {
      window.removeEventListener("mouseup", handleWindowMouseUp);
      clearPendingSelectionCommit();
    };
  }, [clearPendingSelectionCommit, scheduleSelectionCommit]);

  useEffect(() => {
    if (!quickBar) {
      return;
    }
    const dismissOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setQuickBar(null);
      }
    };
    window.addEventListener("keydown", dismissOnEscape);
    return () => window.removeEventListener("keydown", dismissOnEscape);
  }, [quickBar]);

  // Ghost text: after the author pauses at a paragraph end, fetch one short
  // continuation suggestion and show it in grey at the caret. Any typing,
  // caret move, or suspension discards it; Tab accepts it as a normal edit.
  useEffect(() => {
    if (!ghostEnabled || ghostSuspended || !onGhostSuggest || readOnly || preview) {
      return;
    }
    if (caretOffset === null || !isParagraphEndOffset(internalText, caretOffset)) {
      return;
    }
    const snapshotText = internalText;
    const snapshotOffset = caretOffset;
    const timer = globalThis.setTimeout(() => {
      if (ghostRequestRef.current || !editorFocusedRef.current) {
        return;
      }
      if (internalTextRef.current !== snapshotText) {
        return;
      }
      ghostRequestRef.current = true;
      void onGhostSuggest(snapshotText, snapshotOffset)
        .then((candidate) => {
          ghostRequestRef.current = false;
          if (!candidate || internalTextRef.current !== snapshotText) {
            return;
          }
          const suggestion = extractGhostSuggestion(candidate);
          if (!suggestion) {
            return;
          }
          const wrap = wrapRef.current;
          const selectionObject = globalThis.window?.getSelection?.();
          if (!wrap || !selectionObject || selectionObject.rangeCount === 0 || !selectionObject.isCollapsed) {
            return;
          }
          const rect = selectionObject.getRangeAt(0).getBoundingClientRect();
          const wrapRect = wrap.getBoundingClientRect();
          // Lay the suggestion out as a paragraph-width block whose first
          // line is indented to the caret: a shrink-to-fit span at the
          // caret would collapse to a one-character-wide column whenever
          // the caret sits near the right edge.
          const anchorNode = selectionObject.anchorNode;
          const paragraphElement = anchorNode instanceof Element
            ? anchorNode.closest('[data-slate-node="element"]')
            : anchorNode?.parentElement?.closest('[data-slate-node="element"]');
          const paragraphRect = paragraphElement?.getBoundingClientRect();
          const blockLeft = paragraphRect ? paragraphRect.left - wrapRect.left : rect.left - wrapRect.left;
          const blockWidth = paragraphRect ? paragraphRect.width : 240;
          setGhost({
            offset: snapshotOffset,
            text: suggestion,
            top: rect.top - wrapRect.top,
            left: blockLeft,
            width: blockWidth,
            indent: Math.max(rect.left - (paragraphRect?.left ?? rect.left), 0),
          });
        })
        .catch(() => {
          ghostRequestRef.current = false;
        });
    }, GHOST_DEBOUNCE_MS);
    return () => globalThis.clearTimeout(timer);
  }, [ghostEnabled, ghostSuspended, onGhostSuggest, readOnly, preview, caretOffset, internalText]);

  useEffect(() => {
    if (ghost && caretOffset !== ghost.offset) {
      setGhost(null);
    }
  }, [caretOffset, ghost]);

  const acceptGhost = useCallback(() => {
    if (!ghost) {
      return;
    }
    const text = internalTextRef.current;
    setGhost(null);
    onChange(text.slice(0, ghost.offset) + ghost.text + text.slice(ghost.offset));
  }, [ghost, onChange]);

  const handleValueChange = useCallback((payload: unknown) => {
    const nextText = normalizeEditorText(toPlainText(normalizeValuePayload(payload)));
    if (!isUserEditingRef.current || nextText === internalText) {
      return;
    }
    setGhost(null);
    setInternalText(nextText);
    onChange(nextText);
  }, [internalText, onChange]);

  const normalizedContent = useMemo(() => normalizeChapterContent(value), [value]);

  const previewChangeByChunkId = useMemo(() => {
    if (!preview || preview.mode === "loading") {
      return new Map<string, ChapterEditorDiffChange>();
    }
    return new Map(
      groupChapterEditorDiffChanges(preview.diffChunks)
        .flatMap((change) => change.chunkIds.map((chunkId) => [chunkId, change] as const)),
    );
  }, [preview]);

  const previewContent = useMemo(() => {
    if (!preview) {
      return null;
    }
    return {
      before: normalizedContent.slice(0, preview.from),
      after: normalizedContent.slice(preview.to),
    };
  }, [normalizedContent, preview]);

  const highlightedParagraphRange = useMemo(
    () => (focusRange ? getParagraphIndicesForRange(normalizedContent, focusRange) : null),
    [focusRange, normalizedContent],
  );

  const diagnosticParagraphs = useMemo(() => {
    const indices = new Set<number>();
    for (const range of diagnosticRanges ?? []) {
      const paragraphIndices = getParagraphIndicesForRange(normalizedContent, range);
      if (!paragraphIndices) {
        continue;
      }
      for (let index = paragraphIndices.startIndex; index <= paragraphIndices.endIndex; index += 1) {
        indices.add(index);
      }
    }
    return indices;
  }, [diagnosticRanges, normalizedContent]);

  const helperText = preview?.mode === "inline"
    ? uiI18n.t("presentation.detailedChangeMarksHelpYouReviewSpecificAdditionsAnd", {ns: "chapterEditor"})
    : preview?.mode === "loading"
      ? uiI18n.t("presentation.aiIsGeneratingCandidatesFromYourSelectionTheOriginal", {ns: "chapterEditor"})
      : preview?.mode === "block"
        ? uiI18n.t("presentation.paragraphComparisonShowsTheOriginalAndRevisionTogetherAt", {ns: "chapterEditor"})
        : readOnly
          ? uiI18n.t("presentation.theManuscriptIsLockedWhileACandidateAwaitsReview", {ns: "chapterEditor"})
      : uiI18n.t("presentation.selectTextForQuickRevisionWithTheFloatingToolbar", {ns: "chapterEditor"});

  useLayoutEffect(() => {
    const surface = surfaceRef.current;
    const registry = (globalThis as unknown as { CSS?: { highlights?: { set(name: string, h: unknown): void; delete(name: string): void } } }).CSS?.highlights;
    const HighlightCtor = (globalThis as unknown as { Highlight?: new (...ranges: Range[]) => unknown }).Highlight;
    if (!surface || preview) {
      registry?.delete("chapter-editor-selection");
      lastScrolledFocusSignatureRef.current = null;
      return;
    }
    const paragraphNodes = getParagraphElements(surface);
    paragraphNodes.forEach((node) => {
      node.classList.remove("bg-primary/10", "rounded-md");
    });
    registry?.delete("chapter-editor-selection");
    if (!focusRange || focusRange.to <= focusRange.from) {
      lastScrolledFocusSignatureRef.current = null;
      return;
    }
    const isLiveSelection = focusSource === "selection" && focusRequestKey === 0;
    const domSelection = globalThis.getSelection?.();
    const hasLiveNativeSelection = Boolean(
      isLiveSelection
      && editorFocused
      && domSelection
      && !domSelection.isCollapsed
      && domSelection.anchorNode
      && domSelection.focusNode
      && surface.contains(domSelection.anchorNode)
      && surface.contains(domSelection.focusNode),
    );

    let appliedInlineHighlight = hasLiveNativeSelection;
    if (!hasLiveNativeSelection && registry && HighlightCtor) {
      try {
        const exactRange = buildDomRangeForAbsoluteOffsets(
          paragraphNodes,
          splitDisplayParagraphs(normalizedContent),
          focusRange.from,
          focusRange.to,
        );
        if (exactRange) {
          registry.set("chapter-editor-selection", new HighlightCtor(exactRange));
          appliedInlineHighlight = true;
        }
      } catch {
        // Fallback below when Custom Highlight API cannot resolve the DOM range.
      }
    }

    const paragraphIndices = getParagraphIndicesForRange(normalizedContent, focusRange);
    if (!appliedInlineHighlight && paragraphIndices) {
      for (let index = paragraphIndices.startIndex; index <= paragraphIndices.endIndex; index += 1) {
        paragraphNodes[index]?.classList.add("bg-primary/10", "rounded-md");
      }
    }

    if (isLiveSelection) {
      lastScrolledFocusSignatureRef.current = null;
    } else if (paragraphIndices) {
      const scrollSignature = `${focusSource}:${focusRange.from}:${focusRange.to}:${focusRequestKey}`;
      if (lastScrolledFocusSignatureRef.current !== scrollSignature) {
        lastScrolledFocusSignatureRef.current = scrollSignature;
        paragraphNodes[paragraphIndices.startIndex]?.scrollIntoView({
          block: "center",
          behavior: focusRequestKey ? "instant" : "smooth",
        });
      }
    }

    return () => {
      registry?.delete("chapter-editor-selection");
    };
  }, [editorFocused, focusRange, focusRequestKey, focusSource, normalizedContent, preview]);

  // Focus mode: dim every paragraph except the one holding the caret, and
  // keep the caret paragraph centered while typing (typewriter scrolling).
  useLayoutEffect(() => {
    const surface = surfaceRef.current;
    if (!surface || preview) {
      return;
    }
    const paragraphNodes = getParagraphElements(surface);
    paragraphNodes.forEach((node, index) => {
      const dimmed = typography.focusMode && activeParagraphIndex !== null && index !== activeParagraphIndex;
      node.classList.toggle("opacity-40", dimmed);
      node.classList.toggle("transition-opacity", typography.focusMode);
    });
    if (typography.focusMode && keyboardNavRef.current && activeParagraphIndex !== null) {
      paragraphNodes[activeParagraphIndex]?.scrollIntoView({ block: "center", behavior: "smooth" });
    }
  }, [activeParagraphIndex, internalText, preview, typography.focusMode]);

  const updateParagraphMarkers = useCallback(() => {
    const surface = surfaceRef.current;
    if (!surface) {
      setParagraphMarkerOffsets([]);
      return;
    }

    const containerRect = (wrapRef.current ?? surface).getBoundingClientRect();
    const paragraphNodes = getParagraphElements(surface);
    const fallbackLineHeight = typography.fontSize * typography.lineHeight;
    const firstComputed = paragraphNodes[0] ? globalThis.getComputedStyle?.(paragraphNodes[0]) : null;
    const sharedPaddingTop = firstComputed ? Number.parseFloat(firstComputed.paddingTop) || 0 : 0;
    const parsedLineHeight = firstComputed ? Number.parseFloat(firstComputed.lineHeight) : Number.NaN;
    const parsedFontSize = firstComputed ? Number.parseFloat(firstComputed.fontSize) : Number.NaN;
    const sharedLineHeight = Number.isFinite(parsedLineHeight) && parsedLineHeight > 0
      ? parsedLineHeight
      : Number.isFinite(parsedFontSize) && parsedFontSize > 0
        ? parsedFontSize * typography.lineHeight
        : fallbackLineHeight;
    const nextOffsets = paragraphNodes.map((node, index) => ({
      index,
      top: node.getBoundingClientRect().top - containerRect.top + sharedPaddingTop,
      lineHeight: sharedLineHeight,
    }));

    setParagraphMarkerOffsets((current) => {
      if (
        current.length === nextOffsets.length
        && current.every((item, index) => (
          item.index === nextOffsets[index]?.index
          && Math.abs(item.top - nextOffsets[index]!.top) < 1
          && Math.abs(item.lineHeight - nextOffsets[index]!.lineHeight) < 1
        ))
      ) {
        return current;
      }
      return nextOffsets;
    });
  }, [typography.fontSize, typography.lineHeight]);

  useEffect(() => {
    const surface = surfaceRef.current;
    if (!surface || typeof ResizeObserver === "undefined") {
      return;
    }
    let scheduledId: number | ReturnType<typeof globalThis.setTimeout> | null = null;
    const useRaf = typeof globalThis.requestAnimationFrame === "function";
    const schedule = () => {
      if (scheduledId !== null) return;
      const run = () => {
        scheduledId = null;
        updateParagraphMarkers();
      };
      scheduledId = useRaf ? globalThis.requestAnimationFrame(run) : globalThis.setTimeout(run, 0);
    };
    const resizeObserver = new ResizeObserver(schedule);
    resizeObserver.observe(surface);
    return () => {
      resizeObserver.disconnect();
      if (scheduledId !== null) {
        if (useRaf) globalThis.cancelAnimationFrame(scheduledId as number);
        else globalThis.clearTimeout(scheduledId as ReturnType<typeof globalThis.setTimeout>);
      }
    };
  }, [preview, readOnly, updateParagraphMarkers]);

  useEffect(() => {
    if (internalText.length > 50_000 || typeof globalThis.requestAnimationFrame !== "function") {
      const delay = internalText.length > 50_000 ? 120 : 0;
      const timer = globalThis.setTimeout(updateParagraphMarkers, delay);
      return () => globalThis.clearTimeout(timer);
    }
    const frameId = globalThis.requestAnimationFrame(updateParagraphMarkers);
    return () => globalThis.cancelAnimationFrame(frameId);
  }, [internalText, normalizedContent, preview, readOnly, sharedFontFamily, typography.fontSize, typography.lineHeight, updateParagraphMarkers]);

  const paragraphMarkers = paragraphMarkerOffsets.length > 0 ? (
    <div className="pointer-events-none absolute inset-y-0 left-0 top-0 z-10 w-12">
      {paragraphMarkerOffsets.map((marker) => {
        const isHighlighted = highlightedParagraphRange
          ? marker.index >= highlightedParagraphRange.startIndex && marker.index <= highlightedParagraphRange.endIndex
          : false;
        const hasDiagnostic = diagnosticParagraphs.has(marker.index);
        return (
          <div
            key={`marker:${marker.index}`}
            className={`absolute left-0 flex w-11 items-center justify-end pr-2.5 text-[11px] leading-none tabular-nums transition-colors ${
              isHighlighted
                ? "font-medium text-primary"
                : hasDiagnostic
                  ? "font-medium text-amber-600"
                  : "font-normal text-muted-foreground/40"
            }`}
            style={{ top: `${marker.top}px`, height: `${marker.lineHeight}px` }}
            title={hasDiagnostic ? uiI18n.t("thisPassageHasAnIssueToReviewSeeThe", {ns: "chapterEditor"}) : undefined}
          >
            {hasDiagnostic ? <span className="mr-1 inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" /> : null}
            P{marker.index + 1}
          </div>
        );
      })}
    </div>
  ) : null;

  return (
    <div
      className="relative flex h-full min-h-[540px] flex-col overflow-hidden bg-background xl:min-h-0"
      style={{
        "--cte-font-size": `${typography.fontSize}px`,
        "--cte-line-height": String(typography.lineHeight),
        "--cte-font-family": sharedFontFamily,
      } as React.CSSProperties}
      onKeyDown={(event) => {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f" && !readOnly && !preview) {
          event.preventDefault();
          setFindOpen(true);
        }
      }}
    >
      <div className="flex h-11 shrink-0 items-center justify-between gap-3 border-b border-border/50 px-4">
        <div className="flex min-w-0 items-center gap-2">
          <div className="text-xs font-medium text-muted-foreground">{uiI18n.t("manuscript", {ns: "chapterEditor"})}</div>
          {headerExtra}
        </div>
        <div className="hidden min-w-0 flex-1 truncate text-right text-xs text-muted-foreground/80 min-[1750px]:block">{helperText}</div>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            size="sm"
            variant={findOpen ? "secondary" : "ghost"}
            className="h-7 px-2.5 text-xs"
            title={uiI18n.t("findAndReplaceInThisChapterCtrlF", {ns: "chapterEditor"})}
            disabled={readOnly || Boolean(preview)}
            onClick={() => setFindOpen((current) => !current)}
          >{uiI18n.t("find", {ns: "chapterEditor"})}</Button>
          <Button size="sm" variant="ghost" className="h-7 px-2.5 text-xs" title={uiI18n.t("editorSettings", {ns: "chapterEditor"})} onClick={() => setSettingsOpen(true)}>{uiI18n.t("settings", {ns: "chapterEditor"})}</Button>
        </div>
      </div>

      <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{uiI18n.t("editorSettings", {ns: "chapterEditor"})}</DialogTitle>
          </DialogHeader>
          <div className="space-y-5 py-2">
            {layoutMode && onLayoutModeChange ? (
              <div className="flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="text-sm font-medium">{uiI18n.t("layout", {ns: "chapterEditor"})}</div>
                  <div className="text-xs text-muted-foreground">{uiI18n.t("wideManuscriptHidesTheLeftSidebarImmersiveModeShows", {ns: "chapterEditor"})}</div>
                </div>
                <div className="flex shrink-0 gap-1">
                  {([["standard", uiI18n.t("presentation.standard", {ns: "chapterEditor"})], ["wide", uiI18n.t("presentation.wideManuscript", {ns: "chapterEditor"})], ["immersive", uiI18n.t("presentation.immersive", {ns: "chapterEditor"})]] as const).map(([mode, label]) => (
                    <Button key={mode} size="sm" variant={layoutMode === mode ? "default" : "outline"} onClick={() => onLayoutModeChange(mode)}>
                      {label}
                    </Button>
                  ))}
                </div>
              </div>
            ) : null}
            <div className="space-y-2.5">
              <div className="flex items-baseline justify-between gap-3">
                <div className="text-sm font-medium">{uiI18n.t("fontFamily", { ns: "directorNext" })}</div>
                <div className="text-xs text-muted-foreground">
                  {uiI18n.t(READING_FONT_OPTIONS.find((item) => item.value === readingDisplay.font)?.labelKey ?? "fontOptionDefault", { ns: "directorNext" })}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                {READING_FONT_OPTIONS.map((option) => (
                  <Button
                    key={option.value}
                    size="sm"
                    variant={readingDisplay.font === option.value ? "default" : "outline"}
                    className="w-full justify-center px-2 text-xs"
                    onClick={() => setReadingDisplay({ ...readingDisplay, font: option.value })}
                  >
                    <span className="truncate" style={{ fontFamily: option.family }}>
                      {uiI18n.t(option.labelKey, { ns: "directorNext" })}
                    </span>
                  </Button>
                ))}
              </div>
            </div>
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium">{uiI18n.t("fontSize", {ns: "chapterEditor"})}</div>
                <div className="text-xs text-muted-foreground"><UiText namespace="chapterEditor" messageKey="currentPx" values={{fontSize: (typography.fontSize)}} /></div>
              </div>
              <div className="flex shrink-0 gap-1">
                <Button size="sm" variant="outline" aria-label={uiI18n.t("decreaseFontSize", { ns: "chapterEditor" })} disabled={typography.fontSize <= FONT_SIZE_STEPS[0]} onClick={() => cycleTypography("fontSize", -1)}>A-</Button>
                <Button size="sm" variant="outline" aria-label={uiI18n.t("increaseFontSize", { ns: "chapterEditor" })} disabled={typography.fontSize >= FONT_SIZE_STEPS[FONT_SIZE_STEPS.length - 1]} onClick={() => cycleTypography("fontSize", 1)}>A+</Button>
              </div>
            </div>
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium">{uiI18n.t("lineSpacing", {ns: "chapterEditor"})}</div>
                <div className="text-xs text-muted-foreground">{uiI18n.t("paragraphSpacing", {ns: "chapterEditor"})}</div>
              </div>
              <div className="flex shrink-0 gap-1">
                {([[uiI18n.t("presentation.compact", {ns: "chapterEditor"}), 1.9], [uiI18n.t("presentation.moderate", {ns: "chapterEditor"}), 2.13], [uiI18n.t("presentation.spacious", {ns: "chapterEditor"}), 2.4]] as const).map(([label, value]) => (
                  <Button
                    key={value}
                    size="sm"
                    variant={typography.lineHeight === value ? "default" : "outline"}
                    onClick={() => setTypography((current) => ({ ...current, lineHeight: value }))}
                  >
                    {label}
                  </Button>
                ))}
              </div>
            </div>
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium">{uiI18n.t("focusMode", {ns: "chapterEditor"})}</div>
                <div className="text-xs text-muted-foreground">{uiI18n.t("highlightOnlyTheParagraphYouAreEditing", {ns: "chapterEditor"})}</div>
              </div>
              <Button size="sm" variant={typography.focusMode ? "default" : "outline"} onClick={() => setTypography((current) => ({ ...current, focusMode: !current.focusMode }))}>
                {typography.focusMode ? uiI18n.t("enabled", {ns: "chapterEditor"}) : uiI18n.t("enable", {ns: "chapterEditor"})}
              </Button>
            </div>
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium">{uiI18n.t("continuationSuggestions", {ns: "chapterEditor"})}</div>
                <div className="text-xs text-muted-foreground">{uiI18n.t("pauseAtTheEndOfAParagraphForA", {ns: "chapterEditor"})}</div>
              </div>
              <Button size="sm" variant={ghostEnabled ? "default" : "outline"} disabled={!onGhostSuggest} onClick={() => setGhostEnabled((current) => !current)}>
                {ghostEnabled ? uiI18n.t("enabled", {ns: "chapterEditor"}) : uiI18n.t("enable", {ns: "chapterEditor"})}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {findOpen && !readOnly && !preview ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border/70 px-4 py-2">
          <input
            ref={findInputRef}
            value={findQuery}
            onChange={(event) => setFindQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                navigateToMatch(matchIndex + (event.shiftKey ? -1 : 1));
              }
              if (event.key === "Escape") {
                setFindOpen(false);
              }
            }}
            placeholder={uiI18n.t("findTextInThisChapter", {ns: "chapterEditor"})}
            aria-label={uiI18n.t("findTextInThisChapter", {ns: "chapterEditor"})}
            className="h-8 w-44 rounded-lg border border-input bg-background px-2 text-sm outline-none focus:ring-2 focus:ring-ring/30"
          />
          <input
            value={replaceValue}
            onChange={(event) => setReplaceValue(event.target.value)}
            placeholder={uiI18n.t("replaceWith", {ns: "chapterEditor"})}
            aria-label={uiI18n.t("replaceWith", {ns: "chapterEditor"})}
            className="h-8 w-36 rounded-lg border border-input bg-background px-2 text-sm outline-none focus:ring-2 focus:ring-ring/30"
          />
          <span className="text-xs text-muted-foreground">
            {findQuery ? (findMatches.length === 0 ? uiI18n.t("noResults", {ns: "chapterEditor"}) : `${formatNumber(Math.min(matchIndex + 1, findMatches.length))}/${formatNumber(findMatches.length)}`) : ""}
          </span>
          <Button size="sm" variant="ghost" disabled={findMatches.length === 0} onClick={() => navigateToMatch(matchIndex - 1)}>{uiI18n.t("previous", {ns: "chapterEditor"})}</Button>
          <Button size="sm" variant="ghost" disabled={findMatches.length === 0} onClick={() => navigateToMatch(matchIndex + 1)}>{uiI18n.t("next", {ns: "chapterEditor"})}</Button>
          <Button size="sm" variant="outline" disabled={findMatches.length === 0} onClick={replaceCurrentMatch}>{uiI18n.t("replaceKind", {ns: "chapterEditor"})}</Button>
          <Button size="sm" variant="outline" disabled={findMatches.length === 0} onClick={replaceAllMatches}>{uiI18n.t("replaceAll", {ns: "chapterEditor"})}</Button>
          <Button size="sm" variant="ghost" onClick={() => setFindOpen(false)}>{uiI18n.t("closeDialog", {ns: "chapterEditor"})}</Button>
        </div>
      ) : null}

      <div
        ref={scrollContainerRef}
        className="min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-8"
        onScroll={() => setQuickBar(null)}
      >
        <div ref={wrapRef} className="relative mx-auto min-h-full w-full max-w-[50rem]">
          {preview?.mode === "inline" && previewContent ? (
            <div
              ref={surfaceRef}
              className={`${INLINE_PREVIEW_BODY_CLASS_NAME} ${SURFACE_INNER_PADDING_CLASS_NAME} min-h-full rounded-xl bg-muted/15 px-4 py-3 text-foreground`}
            >
              {previewContent.before}
              {preview.diffChunks.map((chunk) => renderDiffChunk(chunk, previewChangeByChunkId.get(chunk.id), preview.selectedChangeIds.has(previewChangeByChunkId.get(chunk.id)?.id ?? "")))}
              {previewContent.after}
            </div>
          ) : preview?.mode === "loading" && previewContent ? (
            renderLoadingPreview(preview, previewContent, surfaceRef)
          ) : preview?.mode === "block" && previewContent ? (
            renderBlockPreview(preview, previewContent, surfaceRef)
          ) : readOnly ? (
            <div
              ref={surfaceRef}
              className={`min-h-full py-2 pr-4 text-foreground/90 ${SURFACE_INNER_PADDING_CLASS_NAME}`}
            >
              <TextBlock text={normalizedContent} />
            </div>
          ) : editor ? (
            <Plate editor={editor} onSelectionChange={handlePlateSelectionChange} onValueChange={handleValueChange}>
              <div ref={surfaceRef} className="min-h-full">
                <PlateContent
                  aria-label={uiI18n.t("manuscript", { ns: "chapterEditor" })}
                  className={`${EDITOR_BODY_CLASS_NAME} ${SURFACE_INNER_PADDING_CLASS_NAME} min-h-full bg-transparent py-2 pr-4 outline-none [&_p]:text-foreground/90`}
                  onFocus={() => {
                    isUserEditingRef.current = true;
                    editorFocusedRef.current = true;
                    setEditorFocused(true);
                  }}
                  onBlur={() => {
                    isUserEditingRef.current = false;
                    editorFocusedRef.current = false;
                    setEditorFocused(false);
                  }}
                  onMouseDown={() => {
                    isPointerSelectingRef.current = true;
                    keyboardNavRef.current = false;
                    clearPendingSelectionCommit();
                    setQuickBar(null);
                  }}
                  onKeyUp={() => {
                    keyboardNavRef.current = true;
                    handlePlateSelectionChange();
                  }}
                  onKeyDown={(event) => {
                    if (!ghost) {
                      return;
                    }
                    if (event.key === "Tab") {
                      event.preventDefault();
                      acceptGhost();
                      return;
                    }
                    if (event.key !== "Shift" && event.key !== "Control" && event.key !== "Alt" && event.key !== "Meta") {
                      setGhost(null);
                    }
                  }}
                />
              </div>
            </Plate>
          ) : null}

          {paragraphMarkers}

          {ghost && !preview ? (
            <span
              aria-hidden
              className="pointer-events-none absolute z-10 rounded bg-background text-muted-foreground/60 shadow-sm"
              style={{
                top: ghost.top,
                left: ghost.left,
                width: ghost.width,
                textIndent: ghost.indent,
                fontSize: "var(--cte-font-size)",
                lineHeight: "var(--cte-line-height)",
                whiteSpace: "pre-wrap",
              }}
            >
              {ghost.text}
              <span className="ml-2 rounded border border-border/70 px-1 align-middle text-[10px] leading-none text-muted-foreground/80">{uiI18n.t("tabToAccept", {ns: "chapterEditor"})}</span>
            </span>
          ) : null}

          {quickBar && onQuickOperation && !preview && !readOnly ? (
            <div
              role="toolbar"
              aria-label={uiI18n.t("quickAiActionsForSelection", {ns: "chapterEditor"})}
              className="absolute z-20 rounded-xl border border-border/80 bg-background/95 p-1 shadow-lg backdrop-blur-sm"
              style={{ top: quickBar.top, left: quickBar.left, maxWidth: quickBar.maxWidth }}
              onMouseDown={(event) => {
                if ((event.target as HTMLElement).closest("button")) {
                  event.preventDefault();
                }
              }}
            >
              <div className="flex flex-wrap items-center gap-0.5">
                {QUICK_OPERATIONS.map((operation) => (
                  <Button
                    key={operation}
                    size="sm"
                    variant="ghost"
                    className={`h-7 rounded-lg px-2.5 text-xs ${
                      operation === "polish"
                        ? "bg-primary/10 font-medium text-primary hover:bg-primary/15 hover:text-primary"
                        : "text-foreground/85 hover:bg-muted"
                    }`}
                    onClick={() => {
                      setQuickBar(null);
                      setQuickPromptOpen(false);
                      onQuickOperation(operation);
                    }}
                  >
                    {operation === "polish" ? uiI18n.t("improveThisPassageWithAi", {ns: "chapterEditor"}) : CHAPTER_EDITOR_OPERATION_LABELS[operation]}
                  </Button>
                ))}
                {(onQuickInstruction || onQuickHumanFeedback) ? (
                  <Button
                    size="sm"
                    variant={quickPromptOpen ? "secondary" : "ghost"}
                    className="h-7 rounded-lg px-2.5 text-xs text-muted-foreground hover:text-foreground"
                    disabled={recordingHumanFeedback}
                    aria-expanded={quickPromptOpen}
                    onClick={() => setQuickPromptOpen((current) => !current)}
                  >
                    {uiI18n.t("markOrRevise", { ns: "chapterEditor" })}
                  </Button>
                ) : null}
              </div>
              {quickPromptOpen && (onQuickInstruction || onQuickHumanFeedback) ? (
                <QuickHumanFeedbackBar
                  disabled={recordingHumanFeedback}
                  onInstruction={onQuickInstruction ? (instruction) => {
                    setQuickBar(null);
                    setQuickPromptOpen(false);
                    onQuickInstruction(instruction);
                  } : undefined}
                  onFeedback={onQuickHumanFeedback ? (payload) => {
                    setQuickBar(null);
                    setQuickPromptOpen(false);
                    onQuickHumanFeedback(payload);
                  } : undefined}
                />
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
