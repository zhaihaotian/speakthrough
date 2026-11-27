// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDemoStore } from './demoStore';
import { FIXTURES, fixture } from './fixtures';
import { RoomDemo } from './RoomDemo';

vi.mock('@uiw/react-codemirror', async () => (await import('./codeMirrorMock')).codeMirrorMock());

afterEach(() => {
  cleanup();
  document.documentElement.removeAttribute('data-theme');
});

/** Timers the test fires by hand. */
function manualTimers() {
  const jobs = new Map<number, () => void>();
  let next = 1;
  return {
    setTimeout: (cb: () => void) => {
      jobs.set(next, cb);
      next += 1;
      return next - 1;
    },
    clearTimeout: (handle: unknown) => {
      jobs.delete(handle as number);
    },
    pending: () => jobs.size,
    fire: () => {
      for (const [id, cb] of [...jobs]) {
        jobs.delete(id);
        cb();
      }
    },
  };
}

describe('fixtures', () => {
  it('cover the walkthrough scenes the brief names', () => {
    const ids = FIXTURES.map((f) => f.id);
    for (const id of ['thinkingAloud', 'clarifying', 'askChip', 'tip', 'zhHelp', 'runOutput', 'hint', 'abba', 'offline', 'debugOn']) {
      expect(ids, id).toContain(id);
    }
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('keep line and tip ids unique within a scene', () => {
    for (const f of FIXTURES) {
      const lineIds = f.view.lines.map((l) => l.id);
      const tipIds = f.view.tips.map((t) => t.id);
      expect(new Set(lineIds).size, f.id).toBe(lineIds.length);
      expect(new Set(tipIds).size, f.id).toBe(tipIds.length);
    }
  });

  it('throws on an unknown name', () => {
    expect(() => fixture('nope')).toThrow('No room fixture named "nope"');
  });
});

describe('demo store', () => {
  it('returns the same state object until something changes', () => {
    const store = createDemoStore(fixture('thinkingAloud'));
    const before = store.getState();
    expect(store.getState()).toBe(before);
    store.actions.setCode('x = 1');
    expect(store.getState()).not.toBe(before);
    expect(store.getState().code).toBe('x = 1');
  });

  it('walks idle → preparing → live on start', async () => {
    const timers = manualTimers();
    const store = createDemoStore({ ...fixture('thinkingAloud'), status: 'idle' }, timers);
    const seen: string[] = [];
    store.subscribe(() => seen.push(store.getState().status));

    const started = store.actions.start();
    expect(store.getState().status).toBe('preparing');
    timers.fire();
    await started;
    expect(seen).toEqual(['preparing', 'live']);
  });

  it('reports each action in a readable form', () => {
    const store = createDemoStore(fixture('askChip'));
    const calls: string[] = [];
    const off = store.onAction((text) => calls.push(text));
    store.actions.replay('line-3', 0.8);
    store.actions.ask('line-5');
    store.actions.say('hello');
    off();
    store.actions.end();
    expect(calls).toEqual(['replay("line-3", 0.8)', 'ask("line-5")', 'say("hello")']);
    expect(store.getState().lines.find((l) => l.id === 'line-5')?.askChip).toBe(false);
  });

  it('answers typed Chinese with a stand-in card', () => {
    const store = createDemoStore(fixture('thinkingAloud'));
    store.actions.zhText('边界情况');
    expect(store.getState().tips.at(-1)).toMatchObject({ kind: 'howto', said: '边界情况', source: 'cloud' });
  });

  it('drops pending fake work when stopped or reloaded, and still resolves', async () => {
    const timers = manualTimers();
    const store = createDemoStore(fixture('runOutput'), timers);
    const running = store.actions.run();
    expect(store.getState().running).toBe(true);
    store.load(fixture('thinkingAloud'));
    await running;
    expect(timers.pending()).toBe(0);
    expect(store.getState().running).toBe(false);

    const again = store.actions.run();
    store.actions.dispose();
    await again;
    expect(timers.pending()).toBe(0);
  });

  it('stops notifying a listener that unsubscribed', () => {
    const store = createDemoStore(fixture('thinkingAloud'));
    const cb = vi.fn();
    const off = store.subscribe(cb);
    store.patch({ elapsedSec: 41 });
    off();
    store.patch({ elapsedSec: 42 });
    expect(cb).toHaveBeenCalledTimes(1);
  });
});

describe('RoomDemo', () => {
  it('steps through the scenes and shows the fake action that was called', () => {
    const { container } = render(<RoomDemo />);
    expect(screen.getByRole('timer').textContent).toBe('00:40 / 45:00');
    expect(screen.queryByRole('button', { name: 'Start interview' })).toBeNull();

    const next = screen.getByRole('button', { name: 'Next →' });
    fireEvent.click(next);
    fireEvent.click(next);
    expect(screen.getByRole('timer').textContent).toBe('01:40 / 45:00');
    expect(container.querySelector('.roomdemo-bar .note')?.textContent).toBe(FIXTURES[2]?.note);

    fireEvent.click(screen.getByRole('button', { name: /^Ask Ctrl\+Enter$/ }));
    expect(container.querySelector('.roomdemo-bar .last')?.textContent).toBe('→ ask()');

    fireEvent.click(screen.getByRole('button', { name: '← Previous' }));
    expect(screen.getByRole('timer').textContent).toBe('01:05 / 45:00');
  });

  it('jumps to a scene from the list and can turn the demo panels on for it', () => {
    const { container } = render(<RoomDemo />);
    const abba = FIXTURES.findIndex((f) => f.id === 'abba');
    fireEvent.change(screen.getByLabelText('Scene'), { target: { value: String(abba) } });
    expect(container.querySelector('.checkcard')).toBeNull();

    fireEvent.click(screen.getByRole('checkbox', { name: /Demo panels/ }));
    expect(container.querySelector('.checkcard')).not.toBeNull();
    expect(container.querySelector('.notes')).not.toBeNull();
    expect(container.querySelector('.hiddentests')).not.toBeNull();
  });

  it('ticks "Passes hidden tests" in the demo panels only for a version that passed', () => {
    const { container } = render(<RoomDemo />);
    const row = () => container.querySelector('.checks li[data-item="hiddenTests"]');
    fireEvent.click(screen.getByRole('checkbox', { name: /Demo panels/ }));

    // v2: four hidden tests fail.
    fireEvent.change(screen.getByLabelText('Scene'), { target: { value: String(FIXTURES.findIndex((f) => f.id === 'abba')) } });
    expect(container.querySelector('.hiddentests')?.textContent).toContain('9 / 13 ✗');
    expect(row()?.classList.contains('on')).toBe(false);

    // v3: the fix.
    fireEvent.change(screen.getByLabelText('Scene'), { target: { value: String(FIXTURES.findIndex((f) => f.id === 'offline')) } });
    expect(container.querySelector('.hiddentests')?.textContent).toContain('13 / 13 ✓');
    expect(row()?.classList.contains('on')).toBe(true);
    expect(row()?.textContent).toContain('v3: 13 / 13');

    // v1: the brute force is right but too slow; that still counts as passing.
    fireEvent.change(screen.getByLabelText('Scene'), { target: { value: String(FIXTURES.findIndex((f) => f.id === 'hint')) } });
    expect(container.querySelector('.hiddentests')?.textContent).toContain('too slow ⏱ 4.12 s');
    expect(row()?.classList.contains('on')).toBe(true);
  });

  it('shows each scene with its own microphone permission, not the browser\'s', async () => {
    const { container } = render(<RoomDemo />);
    const go = async (id: string) => {
      fireEvent.change(screen.getByLabelText('Scene'), { target: { value: String(FIXTURES.findIndex((f) => f.id === id)) } });
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
    };
    await go('micBlocked');
    expect(container.querySelector('.pill')?.textContent).toBe('Microphone blocked');
    expect(container.querySelector('.michint')?.textContent).toBe('Allow the microphone from the icon at the left of the address bar.');
    await go('clarifying');
    expect(container.querySelector('.pill')?.textContent).toBe('Interviewer speaking');
    expect(container.querySelector('.michint')?.textContent).toBe('');
  });

  it('switches the theme on the document and puts it back on unmount', () => {
    const { unmount } = render(<RoomDemo />);
    fireEvent.change(screen.getByLabelText('Theme'), { target: { value: 'dark' } });
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    fireEvent.change(screen.getByLabelText('Theme'), { target: { value: 'light' } });
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    unmount();
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
  });

  it('runs a fake Run without leaving timers behind', async () => {
    vi.useFakeTimers();
    try {
      const { unmount } = render(<RoomDemo />);
      fireEvent.click(screen.getByRole('button', { name: /Run/ }));
      expect(screen.getByRole('button', { name: /Running/ })).toBeTruthy();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(800);
      });
      expect(screen.getByRole('button', { name: /Run/ }).textContent).toBe('▶ Run');

      fireEvent.click(screen.getByRole('button', { name: /Run/ }));
      unmount();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
