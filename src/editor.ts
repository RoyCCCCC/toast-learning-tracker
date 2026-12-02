import { defaultKeymap, history, historyKeymap, indentMore, indentLess, redo } from '@codemirror/commands';
import { defaultHighlightStyle, indentOnInput, syntaxHighlighting } from '@codemirror/language';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { Compartment, EditorSelection, EditorState, Prec } from '@codemirror/state';
import { EditorView, keymap, placeholder } from '@codemirror/view';

export interface ReflectionValue {
  body: string;
  anchor: number;
  head: number;
}

export function surround(before: string, after: string, placeholderText = '') {
  return (view: EditorView): boolean => {
    if (view.composing || view.state.readOnly) return false;
    const update = view.state.changeByRange(range => {
      const text = view.state.sliceDoc(range.from, range.to);
      const start = range.from + before.length;
      const end = start + (range.empty ? placeholderText.length : text.length);
      return {
        changes: { from: range.from, to: range.to, insert: before + (text || placeholderText) + after },
        range: range.anchor > range.head ? EditorSelection.range(end, start) : EditorSelection.range(start, end),
      };
    });
    view.dispatch(update, { userEvent: 'input.format', scrollIntoView: true });
    return true;
  };
}

const formatLink = (view: EditorView): boolean => {
  if (view.composing || view.state.readOnly) return false;
  const update = view.state.changeByRange(range => {
    const text = view.state.sliceDoc(range.from, range.to);
    const urlStart = range.from + text.length + 3;
    return {
      changes: { from: range.from, to: range.to, insert: `[${text}]()` },
      range: EditorSelection.cursor(text ? urlStart : range.from + 1),
    };
  });
  view.dispatch(update, { userEvent: 'input.format', scrollIntoView: true });
  return true;
};

export const formatKeymap = [
  { key: 'Mod-b', run: surround('**', '**'), stopPropagation: true },
  { key: 'Mod-i', run: surround('*', '*'), stopPropagation: true },
  { key: 'Mod-k', run: formatLink, stopPropagation: true },
  { key: 'Mod-Shift-z', run: redo, stopPropagation: true },
];

export function createReflectionEditor(
  parent: HTMLElement, initial: ReflectionValue, onChange: (value: ReflectionValue) => void,
) {
  const locked = EditorState.readOnly.of(true);
  const editable = EditorView.editable.of(false);
  const lock = new Compartment();
  const read = (state: EditorState): ReflectionValue => ({
    body: state.doc.toString(), anchor: state.selection.main.anchor, head: state.selection.main.head,
  });
  const view = new EditorView({
    parent,
    root: parent.ownerDocument,
    state: EditorState.create({
      doc: initial.body,
      selection: EditorSelection.single(initial.anchor, initial.head),
      extensions: [
        lock.of([]),
        EditorState.allowMultipleSelections.of(true),
        EditorView.contentAttributes.of({ 'aria-label': '学习感悟', 'aria-multiline': 'true' }),
        EditorView.lineWrapping,
        placeholder('写下这次学习的新理解…（支持 Markdown）'),
        history(),
        markdown({ base: markdownLanguage }),
        syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
        indentOnInput(),
        Prec.high(keymap.of(formatKeymap)),
        keymap.of([
          ...historyKeymap, ...defaultKeymap,
          { key: 'Tab', run: indentMore, shift: indentLess },
        ]),
        EditorView.updateListener.of(update => {
          if (update.docChanged || update.selectionSet) onChange(read(update.state));
        }),
      ],
    }),
  });
  return {
    focus: () => view.focus(),
    destroy: () => view.destroy(),
    value: () => read(view.state),
    composing: () => view.composing,
    format(before: string, after: string, fallback: string) {
      if (surround(before, after, fallback)(view)) view.focus();
    },
    reset(value: ReflectionValue) {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: value.body },
        selection: EditorSelection.single(value.anchor, value.head),
      });
    },
    setLocked(value: boolean) {
      view.dispatch({ effects: lock.reconfigure(value ? [locked, editable] : []) });
    },
  };
}
