import { describe, expect, it, vi } from 'vitest';
import type { TranscriptLine } from '@/contracts';
import { micView } from './core';
import { createStore, initialView, withLine, withLinePatch } from './store';
import { setup } from './testkit/harness';

describe('store', () => {
  it('returns the same object until something really changes', () => {
    const store = createStore({ a: 1, b: { n: 1 } });
    const first = store.get();
    const seen = vi.fn();
    const off = store.subscribe(seen);

    store.patch({ a: 1 });
    store.update((prev) => prev);
    expect(store.get()).toBe(first);
    expect(seen).not.toHaveBeenCalled();

    store.patch({ a: 2 });
    expect(store.get()).not.toBe(first);
    expect(store.get()).toEqual({ a: 2, b: { n: 1 } });
    expect(store.get().b).toBe(first.b);
    expect(first.a).toBe(1);
    expect(seen).toHaveBeenCalledTimes(1);

    off();
    store.update((prev) => ({ ...prev, a: 3 }));
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it('keeps notifying the other subscribers when one throws', () => {
    const store = createStore({ a: 1 });
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const second = vi.fn();
    store.subscribe(() => { throw new Error('broken view'); });
    store.subscribe(second);
    store.patch({ a: 2 });
    expect(second).toHaveBeenCalledTimes(1);
    expect(errors).toHaveBeenCalledTimes(1);
  });

  it('starts idle, with the public problem only and the hidden notes behind the debug switch', () => {
    const h = setup();
    const view = initialView(h.deps, 's1');
    expect(view).toMatchObject({
      id: 's1', status: 'idle', elapsedSec: 0, totalSec: 45 * 60, mic: 'off', liveCaption: '', lines: [], tips: [],
      hints: { used: 0, max: 5, lastText: null }, code: h.deps.problem.starterCode, version: 0, runner: 'ready',
      offline: false, onDevice: 'available', cloudMode: false, speechLocal: true,
      voiceMuted: false, headphones: false, wrapUp: false,
      report: { state: 'none', payload: null, report: null, error: null, note: null },
    });
    expect('hidden' in view.problem).toBe(false);
    expect(JSON.stringify(view)).not.toContain('referenceSolution');
    expect(view.debug).toMatchObject({ enabled: false, notes: null, lastJudge: null });

    const demo = initialView({
      ...h.deps, debug: true, style: { ...h.deps.style, format: 'practice' }, cloudMode: true, voiceMuted: true, headphones: true,
    }, 's2');
    expect(demo.debug.notes).toBe(h.deps.problem.hidden);
    expect(demo.totalSec).toBeNull();
    // What the app declared, exactly: nothing here is guessed from the model state.
    expect(demo).toMatchObject({ cloudMode: true, voiceMuted: true, headphones: true });
    expect(initialView({ ...h.deps, onDevice: 'unavailable' }, 's3').cloudMode).toBe(false);
  });

  it('adds and patches transcript lines immutably', () => {
    const h = setup();
    const view = initialView(h.deps, 's1');
    const line: TranscriptLine = {
      id: 'l1', t: 3, who: 'you', text: 'hello', tag: null, source: null, latencyMs: null, hintLevel: null, askChip: false, typed: false,
    };
    const one = withLine(view, line);
    expect(view.lines).toEqual([]);
    expect(one.lines).toEqual([line]);

    const tagged = withLinePatch(one, 'l1', { tag: 'question' });
    expect(tagged.lines[0]).toEqual({ ...line, tag: 'question' });
    expect(one.lines[0]?.tag).toBeNull();
    // No such line, or nothing new: the very same view.
    expect(withLinePatch(tagged, 'nope', { tag: 'x' })).toBe(tagged);
    expect(withLinePatch(tagged, 'l1', { tag: 'question', askChip: false })).toBe(tagged);
  });
});

describe('microphone pill', () => {
  const flags = { zh: false, speaking: false, userMuted: false };

  it('shows the most specific state', () => {
    const live = { status: 'live' as const, speech: 'listening' as const, flags, thinking: false };
    expect(micView(live)).toBe('listening');
    expect(micView({ ...live, flags: { ...flags, userMuted: true } })).toBe('muted');
    expect(micView({ ...live, thinking: true })).toBe('thinking');
    expect(micView({ ...live, thinking: true, flags: { ...flags, speaking: true } })).toBe('speaking');
    expect(micView({ ...live, thinking: true, flags: { zh: true, speaking: true, userMuted: true } })).toBe('zh');
    // Paused for playback or Chinese help is still "the microphone is on" once those are over.
    expect(micView({ ...live, speech: 'paused' })).toBe('listening');
  });

  it('says why there is no microphone, but still shows the interviewer speaking', () => {
    const live = { status: 'live' as const, flags, thinking: false };
    expect(micView({ ...live, speech: 'denied' })).toBe('denied');
    expect(micView({ ...live, speech: 'unsupported' })).toBe('unsupported');
    expect(micView({ ...live, speech: 'error' })).toBe('off');
    expect(micView({ ...live, speech: 'starting' })).toBe('off');
    expect(micView({ ...live, speech: 'denied', flags: { ...flags, speaking: true } })).toBe('speaking');
    expect(micView({ ...live, speech: 'denied', flags: { ...flags, userMuted: true } })).toBe('denied');
  });

  it('is off outside the interview', () => {
    for (const status of ['idle', 'finishing', 'ended'] as const) {
      expect(micView({ status, speech: 'listening', flags: { ...flags, speaking: true }, thinking: true })).toBe('off');
    }
    expect(micView({ status: 'preparing', speech: 'denied', flags, thinking: false })).toBe('denied');
  });
});
