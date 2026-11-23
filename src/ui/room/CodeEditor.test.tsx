// @vitest-environment happy-dom
// The real editor, not the stand-in: it must mount with the room's extensions and keep working
// when the parent re-renders with new callbacks.
import { EditorView, runScopeHandlers } from '@codemirror/view';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CodeEditor } from './CodeEditor';

afterEach(cleanup);

function editorIn(container: HTMLElement): EditorView {
  const dom = container.querySelector<HTMLElement>('.cm-editor');
  const view = dom ? EditorView.findFromDOM(dom) : null;
  if (!view) throw new Error('the editor did not mount');
  return view;
}

function type(view: EditorView, text: string) {
  act(() => {
    view.dispatch({ changes: { from: view.state.doc.length, insert: text } });
  });
}

describe('CodeEditor', () => {
  it('mounts with the given code', () => {
    const { container } = render(<CodeEditor value={'def f():\n    pass\n'} onChange={vi.fn()} onAsk={vi.fn()} />);
    const view = editorIn(container);
    expect(view.state.doc.toString()).toBe('def f():\n    pass\n');
    expect(container.querySelector('.codewrap')).not.toBeNull();
  });

  it('reports edits', () => {
    const onChange = vi.fn();
    const { container } = render(<CodeEditor value="x = 1" onChange={onChange} onAsk={vi.fn()} />);
    type(editorIn(container), '\ny = 2');
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0]?.[0]).toBe('x = 1\ny = 2');
  });

  it('calls the latest callbacks after a re-render, without rebuilding the editor', () => {
    const first = { onChange: vi.fn(), onAsk: vi.fn() };
    const second = { onChange: vi.fn(), onAsk: vi.fn() };
    const { container, rerender } = render(<CodeEditor value="x = 1" {...first} />);
    const view = editorIn(container);
    rerender(<CodeEditor value="x = 1" {...second} />);
    expect(editorIn(container)).toBe(view);

    type(view, '0');
    expect(first.onChange).not.toHaveBeenCalled();
    expect(second.onChange).toHaveBeenCalledTimes(1);

    const event = new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', ctrlKey: true, bubbles: true, cancelable: true });
    act(() => {
      runScopeHandlers(view, event, 'editor');
    });
    expect(first.onAsk).not.toHaveBeenCalled();
    expect(second.onAsk).toHaveBeenCalledTimes(1);
  });

  it('takes a new value from outside without echoing it back as an edit', () => {
    const onChange = vi.fn();
    const { container, rerender } = render(<CodeEditor value="x = 1" onChange={onChange} onAsk={vi.fn()} />);
    rerender(<CodeEditor value="x = 2" onChange={onChange} onAsk={vi.fn()} />);
    expect(editorIn(container).state.doc.toString()).toBe('x = 2');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('can be made read-only', () => {
    const { container, rerender } = render(<CodeEditor value="x = 1" onChange={vi.fn()} onAsk={vi.fn()} />);
    expect(editorIn(container).state.readOnly).toBe(false);
    rerender(<CodeEditor value="x = 1" onChange={vi.fn()} onAsk={vi.fn()} readOnly />);
    expect(editorIn(container).state.readOnly).toBe(true);
  });
});
