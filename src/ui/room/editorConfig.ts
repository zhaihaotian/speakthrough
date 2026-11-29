// CodeMirror set-up for the interview pad: 4-space Python, line numbers, no autocomplete, and
// colours taken from the theme tokens so light and dark follow the page without a second theme.

import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { EditorState, Prec } from '@codemirror/state';
import type { Extension } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import type { KeyBinding } from '@codemirror/view';
import { tags } from '@lezer/highlight';
import type { BasicSetupOptions } from '@uiw/react-codemirror';

/**
 * A constant on purpose: the editor reconfigures itself whenever this object's identity changes.
 * An interview pad gives no completions, no folding and no search panel; `tabSize` here is what
 * sets the indent unit (4 spaces), and Tab indents through the component's own `indentWithTab`.
 */
export const EDITOR_SETUP: BasicSetupOptions = {
  lineNumbers: true,
  highlightActiveLineGutter: true,
  highlightActiveLine: true,
  foldGutter: false,
  autocompletion: false,
  completionKeymap: false,
  closeBrackets: true,
  bracketMatching: true,
  indentOnInput: true,
  searchKeymap: false,
  lintKeymap: false,
  foldKeymap: false,
  highlightSelectionMatches: false,
  // The default highlight style is replaced by the token-based one below.
  syntaxHighlighting: false,
  tabSize: 4,
};

// The theme's mono stack (JetBrains Mono first), so the pad matches the rest of the chrome.
const MONO = 'var(--font-mono)';

const roomTheme = EditorView.theme({
  '&': { color: 'var(--text)', backgroundColor: 'var(--code-bg)', fontSize: '13px' },
  // No outline here: the gutter (sticky, above the content) would paint over its left edge.
  // room.css draws the focus ring over the whole pane instead (.codewrap:focus-within::after).
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: MONO, lineHeight: '1.65' },
  '.cm-content': { caretColor: 'var(--accent)', padding: '10px 0' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--accent)' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
    backgroundColor: 'color-mix(in srgb, var(--accent) 24%, transparent)',
  },
  '.cm-gutters': { backgroundColor: 'var(--code-bg)', color: 'var(--c)', border: 'none' },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 12px 0 10px', minWidth: '38px' },
  '.cm-activeLine': { backgroundColor: 'color-mix(in srgb, var(--accent) 7%, transparent)' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--text)' },
  '&.cm-focused .cm-matchingBracket': {
    backgroundColor: 'color-mix(in srgb, var(--local) 24%, transparent)',
    outline: 'none',
  },
  '&.cm-focused .cm-nonmatchingBracket': { backgroundColor: 'color-mix(in srgb, var(--bad) 24%, transparent)' },
});

// The same five colour roles as the walkthrough's .k / .s / .c / .n / .b classes.
const roomHighlight = HighlightStyle.define([
  { tag: [tags.keyword, tags.operatorKeyword, tags.bool, tags.null, tags.self], color: 'var(--k)' },
  { tag: [tags.string, tags.special(tags.string)], color: 'var(--s)' },
  { tag: tags.comment, color: 'var(--c)', fontStyle: 'italic' },
  { tag: tags.number, color: 'var(--n)' },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName), tags.className, tags.typeName], color: 'var(--b)' },
]);

export interface EditorKeys {
  /** Ctrl+Enter / Cmd+Enter inside the editor. */
  onAsk(): void;
}

/**
 * Bindings that must beat CodeMirror's defaults: Mod-Enter is "insert blank line" there, and the
 * Chinese-help chord must never type a space. The window-level shortcut normally handles both
 * before the editor sees them; these keep the editor correct on its own.
 */
export function editorKeyBindings(keys: EditorKeys): KeyBinding[] {
  return [
    {
      key: 'Mod-Enter',
      preventDefault: true,
      run: () => {
        keys.onAsk();
        return true;
      },
    },
    { key: 'Ctrl-Shift-Space', preventDefault: true, run: () => true },
  ];
}

export function editorExtensions(keys: EditorKeys): Extension[] {
  return [
    Prec.highest(keymap.of(editorKeyBindings(keys))),
    EditorState.tabSize.of(4),
    roomTheme,
    syntaxHighlighting(roomHighlight),
    EditorView.contentAttributes.of({
      'aria-label': 'Python code editor, solution.py',
      // Tab indents here, so keyboard users need the way out spelled out.
      'aria-description': 'Tab indents. Press Escape, then Tab, to leave the editor.',
      spellcheck: 'false',
    }),
  ];
}
