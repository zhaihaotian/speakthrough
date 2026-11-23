// @vitest-environment happy-dom
import { python } from '@codemirror/lang-python';
import { indentUnit } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { EditorView, runScopeHandlers } from '@codemirror/view';
import { basicSetup } from '@uiw/react-codemirror';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EDITOR_SETUP, editorExtensions, editorKeyBindings } from './editorConfig';

const DOC = 'def f(s):\n    return 1\n';
const views: EditorView[] = [];

/** The same stack the component builds: the wrapper's basic setup first, then the room's extensions. */
function makeEditor(onAsk: () => void): EditorView {
  const parent = document.createElement('div');
  document.body.append(parent);
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: DOC,
      selection: { anchor: 9 },
      extensions: [basicSetup(EDITOR_SETUP), python(), ...editorExtensions({ onAsk })],
    }),
  });
  views.push(view);
  return view;
}

function key(init: KeyboardEventInit): KeyboardEvent {
  return new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
}

afterEach(() => {
  for (const view of views.splice(0)) view.destroy();
  document.body.innerHTML = '';
});

describe('editor key bindings', () => {
  it('Ctrl+Enter asks instead of inserting a blank line', () => {
    const onAsk = vi.fn();
    const view = makeEditor(onAsk);
    const handled = runScopeHandlers(view, key({ key: 'Enter', code: 'Enter', ctrlKey: true }), 'editor');
    expect(handled).toBe(true);
    expect(onAsk).toHaveBeenCalledTimes(1);
    expect(view.state.doc.toString()).toBe(DOC);
  });

  it('plain Enter still makes a new line', () => {
    const onAsk = vi.fn();
    const view = makeEditor(onAsk);
    runScopeHandlers(view, key({ key: 'Enter', code: 'Enter' }), 'editor');
    expect(onAsk).not.toHaveBeenCalled();
    expect(view.state.doc.lines).toBe(DOC.split('\n').length + 1);
  });

  it('swallows the Chinese-help chord so it never types a space', () => {
    const view = makeEditor(vi.fn());
    const handled = runScopeHandlers(view, key({ key: ' ', code: 'Space', ctrlKey: true, shiftKey: true }), 'editor');
    expect(handled).toBe(true);
    expect(view.state.doc.toString()).toBe(DOC);
  });

  it('declares both bindings', () => {
    const onAsk = vi.fn();
    const bindings = editorKeyBindings({ onAsk });
    expect(bindings.map((b) => b.key)).toEqual(['Mod-Enter', 'Ctrl-Shift-Space']);
    expect(bindings.every((b) => b.preventDefault === true)).toBe(true);
  });
});

describe('editor set-up', () => {
  it('indents with four spaces and Tab width four', () => {
    const view = makeEditor(vi.fn());
    expect(view.state.facet(indentUnit)).toBe('    ');
    expect(view.state.tabSize).toBe(4);
  });

  it('has line numbers and no autocomplete', () => {
    const view = makeEditor(vi.fn());
    expect(view.dom.querySelector('.cm-lineNumbers')).not.toBeNull();
    expect(view.dom.querySelector('.cm-foldGutter')).toBeNull();
    expect(EDITOR_SETUP.autocompletion).toBe(false);
    expect(EDITOR_SETUP.completionKeymap).toBe(false);
    // Ctrl+Space would open completions if the completion keymap were present.
    expect(runScopeHandlers(view, key({ key: ' ', code: 'Space', ctrlKey: true }), 'editor')).toBe(false);
  });

  it('labels the editable area', () => {
    const view = makeEditor(vi.fn());
    expect(view.contentDOM.getAttribute('aria-label')).toBe('Python code editor, solution.py');
  });
});
