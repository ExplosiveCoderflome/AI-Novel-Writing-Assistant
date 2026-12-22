import { history, historyKeymap, standardKeymap } from "@codemirror/commands";
import { Annotation, Compartment, EditorState } from "@codemirror/state";
import { EditorView, highlightActiveLine, keymap } from "@codemirror/view";
import { useImperativeHandle, useLayoutEffect, useRef, type CSSProperties, type Ref } from "react";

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
  onChange: (value: string) => void;
  onSelectionChange?: (from: number, to: number, text: string) => void;
}

const external = Annotation.define<boolean>();
const options = new Compartment();
const proseTheme = EditorView.theme({
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "inherit", lineHeight: "inherit" },
  ".cm-content": { caretColor: "currentColor" },
  ".cm-activeLine": { backgroundColor: "transparent" },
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
    return () => {
      viewRef.current = null;
      view.destroy();
    };
  }, []);

  useLayoutEffect(() => {
    viewRef.current?.dispatch({ effects: options.reconfigure(editorOptions(latest.current)) });
  }, [props.id, props.label, props.readOnly]);

  // Parent echoes are already in the document. Version loads and replacements
  // enter history once, without reporting a second edit to the draft owner.
  useLayoutEffect(() => {
    const view = viewRef.current;
    if (!view || props.value === published.current) return;
    published.current = props.value;
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: props.value },
      annotations: external.of(true),
    });
  }, [props.value]);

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
