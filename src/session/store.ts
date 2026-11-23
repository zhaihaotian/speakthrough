// The SessionView store. Updates are immutable and getState() returns the very same object until
// something really changes, which is what React's useSyncExternalStore needs.

import { EMPTY_METER, toPublic, totalSecFor } from '@/contracts';
import type { SessionDeps, SessionView, TranscriptLine } from '@/contracts';

export interface Store<T extends object> {
  get(): T;
  /** Shallow merge. Keys whose value is unchanged (Object.is) do not count as a change. */
  patch(partial: Partial<T>): void;
  /** Functional update; returning the previous object means "no change". */
  update(fn: (prev: T) => T): void;
  subscribe(cb: () => void): () => void;
}

export function createStore<T extends object>(initial: T): Store<T> {
  let state = initial;
  const listeners = new Set<() => void>();

  function commit(next: T): void {
    if (next === state) return;
    state = next;
    for (const cb of [...listeners]) {
      try {
        cb();
      } catch (err) {
        // A broken subscriber must not break the interview.
        console.error('[session] subscriber threw', err);
      }
    }
  }

  return {
    get: () => state,
    patch(partial) {
      const keys = Object.keys(partial) as (keyof T)[];
      if (keys.every((key) => Object.is(state[key], partial[key]))) return;
      commit({ ...state, ...partial });
    },
    update(fn) {
      commit(fn(state));
    },
    subscribe(cb) {
      listeners.add(cb);
      return () => { listeners.delete(cb); };
    },
  };
}

export function initialView(deps: SessionDeps, id: string): SessionView {
  const debug = deps.debug ?? false;
  return {
    id,
    status: 'idle',
    problem: toPublic(deps.problem),
    style: deps.style,
    elapsedSec: 0,
    totalSec: totalSecFor(deps.style.format),

    mic: 'off',
    liveCaption: '',
    speechLocal: deps.speech.local,
    // The Speaker is shared and has no getter: the app says how it was left.
    voiceMuted: deps.voiceMuted ?? false,

    lines: [],
    tips: [],
    hints: { used: 0, max: deps.routing().interviewer.maxHintLevel, lastText: null },

    code: deps.problem.starterCode,
    version: 0,
    runner: deps.runner.status,
    running: false,
    judging: false,
    runResult: null,
    customInputs: [],

    meter: EMPTY_METER,
    privacyLog: [],
    offline: !deps.online(),
    onDevice: deps.onDevice,
    // Declared by the app (no on-device model and the user agreed on Setup), never guessed here.
    cloudMode: deps.cloudMode ?? false,
    headphones: deps.headphones ?? false,
    wrapUp: false,

    debug: {
      enabled: debug,
      checklist: { hintsUsed: 0, stuckSec: 0 },
      // The hidden notes only ever enter the view while the demo panels are on.
      notes: debug ? deps.problem.hidden : null,
      lastJudge: null,
      lastMove: null,
    },

    report: { state: 'none', payload: null, report: null, error: null, note: null },
  };
}

export function withLine(view: SessionView, line: TranscriptLine): SessionView {
  return { ...view, lines: [...view.lines, line] };
}

export function withLinePatch(view: SessionView, id: string, patch: Partial<TranscriptLine>): SessionView {
  const index = view.lines.findIndex((l) => l.id === id);
  const current = view.lines[index];
  if (!current) return view;
  const keys = Object.keys(patch) as (keyof TranscriptLine)[];
  if (keys.every((key) => Object.is(current[key], patch[key]))) return view;
  const lines = view.lines.slice();
  lines[index] = { ...current, ...patch };
  return { ...view, lines };
}
