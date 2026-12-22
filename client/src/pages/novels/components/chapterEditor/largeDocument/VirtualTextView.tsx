import { history, historyKeymap, standardKeymap } from "@codemirror/commands";
import { Annotation, Compartment, EditorState, StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, highlightActiveLine, keymap } from "@codemirror/view";
import { useImperativeHandle, useLayoutEffect, useRef, type CSSProperties, type Ref } from "react";
import { computeMinimalTextChange, mapSelectionAcrossChange } from "./externalSync";

export interface VirtualTextHandle {
  select: (from: number, to: number) => void;
}

interface VirtualTextProps {
  ref?: Ref<VirtualTextHandle>;
  id?: string;
  label: string;
  className: string;
  style?: CSSProperties;
  value: string;
  readOnly?: boolean;
  autoFocus?: boolean;
  focusMode?: boolean;
  target?: { from: number; to: number } | null;
  targetKey?: number;
  highlightRange?: { from: number; to: number } | null;
  onChange: (value: string) => void;
  onSelectionChange?: (from: number, to: number, text: string) => void;
  onExternalSelectionCleared?: () => void;
}

const external = Annotation.define<boolean>();
const options = new Compartment();
const setFocusHighlight = StateEffect.define<{ from: number; to: number } | null>();
const focusHighlightMark = Decoration.mark({
  class: "cm-focus-highlight",
  attributes: { "data-focus-highlight": "true" },
});

function buildFocusHighlight(docLength: number, range: { from: number; to: number } | null | undefined): DecorationSet {
  if (!range || docLength <= 0) {
    return Decoration.none;
  }
  const from = Math.max(0, Math.min(range.from, docLength));
  const to = Math.max(from, Math.min(range.to, docLength));
  if (to <= from) {
    return Decoration.none;
  }
  return Decoration.set([focusHighlightMark.range(from, to)]);
}

const focusHighlightField = StateField.define<DecorationSet>({
  create() {
    return Decoration.none;
  },
  update(decorations, tr) {
    let next = tr.docChanged ? decorations.map(tr.changes) : decorations;
    for (const effect of tr.effects) {
      if (effect.is(setFocusHighlight)) {
        next = buildFocusHighlight(tr.state.doc.length, effect.value);
      }
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});

const proseTheme = EditorView.theme({
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "inherit", lineHeight: "inherit" },
  ".cm-content": { caretColor: "currentColor" },
  ".cm-activeLine": { backgroundColor: "transparent" },
  ".cm-focus-highlight": {
    backgroundColor: "hsl(var(--primary) / 0.16)",
    borderRadius: "0.25rem",
  },
});

function editorOptions({ id, label, readOnly }: VirtualTextProps) {
  return [
    EditorState.readOnly.of(Boolean(readOnly)),
    EditorView.editable.of(!readOnly),
    EditorView.contentAttributes.of({ ...(id ? { id } : {}), "aria-label": label }),
  ];
}

export default function VirtualTextView(props: VirtualTextProps) {
  const host = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const latest = useRef(props);
  const published = useRef(props.value);
  useLayoutEffect(() => { latest.current = props; });

  useLayoutEffect(() => {
    const view = new EditorView({
      parent: host.current!,
      doc: latest.current.value,
      extensions: [
        // Preserve the host's exact offsets, including blank lines and literal CRs.
        EditorState.lineSeparator.of("\n"),
        EditorView.lineWrapping,
        proseTheme,
        history(),
        keymap.of([...historyKeymap, ...standardKeymap]),
        highlightActiveLine(),
        focusHighlightField,
        options.of(editorOptions(latest.current)),
        EditorView.updateListener.of(update => {
          if (update.transactions.some(tr => tr.annotation(external))) return;
          if (update.docChanged) {
            published.current = update.state.sliceDoc();
            latest.current.onChange(published.current);
          }
          if (update.docChanged || update.selectionSet || (update.focusChanged && update.view.hasFocus)) {
            const { from, to } = update.state.selection.main;
            latest.current.onSelectionChange?.(from, to, update.state.sliceDoc(from, to));
          }
        }),
      ],
    });
    viewRef.current = view;
    if (latest.current.highlightRange) {
      view.dispatch({
        effects: setFocusHighlight.of(latest.current.highlightRange),
        annotations: external.of(true),
      });
    }
    return () => {
      viewRef.current = null;
      view.destroy();
    };
  }, []);

  useLayoutEffect(() => {
    viewRef.current?.dispatch({ effects: options.reconfigure(editorOptions(latest.current)) });
  }, [props.id, props.label, props.readOnly]);

  // Parent echoes are already in the document. Version loads and replacements
  // patch only the minimal diff inside one undo entry, remap/restore selection
  // without leaving stale offsets in the parent, and avoid echoing back onChange.
  useLayoutEffect(() => {
    const view = viewRef.current;
    if (!view || props.value === published.current) return;
    const prevDoc = view.state.sliceDoc();
    published.current = props.value;
    const change = computeMinimalTextChange(prevDoc, props.value);
    if (!change) return;
    const { anchor, head } = view.state.selection.main;
    const mapped = mapSelectionAcrossChange(anchor, head, change, props.value.length);
    view.dispatch({
      changes: change,
      selection: mapped,
      annotations: external.of(true),
    });
    if (view.hasFocus) {
      const nextSel = view.state.selection.main;
      latest.current.onSelectionChange?.(
        nextSel.from,
        nextSel.to,
        nextSel.from === nextSel.to ? "" : view.state.sliceDoc(nextSel.from, nextSel.to),
      );
    } else {
      latest.current.onExternalSelectionCleared?.();
    }
  }, [props.value]);

  useLayoutEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: setFocusHighlight.of(props.highlightRange ?? null),
      annotations: external.of(true),
    });
  }, [props.highlightRange?.from, props.highlightRange?.to, props.value]);

  useLayoutEffect(() => {
    const view = viewRef.current;
    if (!view || !props.target) return;
    const anchor = Math.max(0, Math.min(props.target.from, view.state.doc.length));
    const head = Math.max(anchor, Math.min(props.target.to, view.state.doc.length));
    view.dispatch({
      selection: { anchor, head },
      effects: EditorView.scrollIntoView(anchor, { y: "center" }),
      annotations: props.autoFocus ? undefined : external.of(true),
    });
  }, [props.target?.from, props.target?.to, props.targetKey]);

  useLayoutEffect(() => {
    if (props.autoFocus) viewRef.current?.focus();
  }, [props.autoFocus]);

  useImperativeHandle(props.ref, () => ({
    select(from, to) {
      const view = viewRef.current;
      if (!view) return;
      view.focus();
      view.dispatch({ selection: { anchor: from, head: to }, scrollIntoView: true });
    },
  }), []);

  return (
    <div
      ref={host}
      style={props.style}
      className={props.className + (props.focusMode ? " [&_.cm-line:not(.cm-activeLine)]:opacity-40" : "")}
    />
  );
}
