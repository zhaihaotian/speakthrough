// A stand-in SessionStore for RoomDemo: it shows a fixture and answers every action with a small,
// visible, local effect, so the room can be clicked through without a session controller, a
// microphone or a model. Nothing here talks to a service.

import type { SessionActions, SessionStore, SessionView, TranscriptLine } from '@/contracts';
import { RUN_EXAMPLES } from './fixtureData';

export interface DemoStore extends SessionStore {
  /** Replaces the whole view (a new fixture). Pending fake work is dropped. */
  load(view: SessionView): void;
  patch(patch: Partial<SessionView>): void;
  /** Hears a readable form of every action call: `replay("line-3", 0.8)`. */
  onAction(cb: (text: string) => void): () => void;
  /** Cancels the fake delays. The store can still be used afterwards. */
  stop(): void;
}

export interface DemoStoreOptions {
  /** How long the fake "preparing" and "running" states last. */
  delayMs?: number;
  setTimeout?: (cb: () => void, ms: number) => unknown;
  clearTimeout?: (handle: unknown) => void;
}

function describe(name: string, args: unknown[]): string {
  return `${name}(${args.map((a) => JSON.stringify(a)).join(', ')})`;
}

export function createDemoStore(initial: SessionView, options: DemoStoreOptions = {}): DemoStore {
  const delayMs = options.delayMs ?? 700;
  const startTimer = options.setTimeout ?? ((cb, ms) => window.setTimeout(cb, ms));
  const stopTimer = options.clearTimeout ?? ((handle) => window.clearTimeout(handle as number));

  let view = initial;
  let counter = 0;
  const listeners = new Set<() => void>();
  const actionListeners = new Set<(text: string) => void>();
  const pending = new Set<{ handle: unknown; settle(): void }>();

  const emit = () => {
    for (const cb of [...listeners]) cb();
  };
  const patch = (next: Partial<SessionView>) => {
    view = { ...view, ...next };
    emit();
  };
  const said = (name: string, ...args: unknown[]) => {
    const text = describe(name, args);
    for (const cb of [...actionListeners]) cb(text);
  };
  /** Resolves after the fake delay, or at once when the store is stopped or reloaded. */
  const later = (work: () => void) =>
    new Promise<void>((resolve) => {
      const job = {
        handle: undefined as unknown,
        settle: () => {
          pending.delete(job);
          resolve();
        },
      };
      job.handle = startTimer(() => {
        work();
        job.settle();
      }, delayMs);
      pending.add(job);
    });
  const stop = () => {
    for (const job of [...pending]) {
      stopTimer(job.handle);
      job.settle();
    }
  };
  const line = (seed: Pick<TranscriptLine, 'who' | 'text'> & Partial<TranscriptLine>): TranscriptLine => {
    counter += 1;
    return {
      id: `demo-${counter}`, t: view.elapsedSec, tag: null, source: null, latencyMs: null, hintLevel: null,
      askChip: false, typed: false, ...seed,
    };
  };

  const actions: SessionActions = {
    start() {
      said('start');
      patch({ status: 'preparing' });
      return later(() => patch({ status: 'live', mic: 'listening', runner: 'ready' }));
    },
    setCode(code) {
      patch({ code });
    },
    run() {
      said('run');
      patch({ running: true });
      return later(() => patch({ running: false, runResult: view.runResult ?? RUN_EXAMPLES }));
    },
    addCustomInput(text) {
      said('addCustomInput', text);
      patch({ customInputs: [...view.customInputs, text] });
    },
    removeCustomInput(index) {
      said('removeCustomInput', index);
      patch({ customInputs: view.customInputs.filter((_, i) => i !== index) });
    },
    done() {
      said('done');
      patch({
        version: view.version + 1,
        lines: [...view.lines, line({ who: 'system', text: "I'm done · hidden tests ran silently in your browser" })],
      });
    },
    ask(lineId) {
      said('ask', ...(lineId === undefined ? [] : [lineId]));
      patch({ lines: view.lines.map((l) => (lineId === undefined || l.id === lineId ? { ...l, askChip: false } : l)) });
    },
    say(text) {
      said('say', text);
      patch({ lines: [...view.lines, line({ who: 'you', text, typed: true })] });
    },
    replay(lineId, rate) {
      said('replay', ...(rate === undefined ? [lineId] : [lineId, rate]));
    },
    zhBegin() {
      said('zhBegin');
      patch({ mic: 'zh', liveCaption: '' });
    },
    zhEnd() {
      said('zhEnd');
      patch({ mic: 'listening', liveCaption: '' });
    },
    zhText(text) {
      said('zhText', text);
      counter += 1;
      // A stand-in card, marked as coming from no model, so the flow can be seen end to end.
      patch({
        tips: [...view.tips, {
          id: `demo-tip-${counter}`, t: view.elapsedSec, kind: 'howto', said: text, zh: null,
          better: 'In the real room, the English way to say it appears here.', alts: [], why: null, source: 'rule',
        }],
      });
    },
    toggleMic() {
      said('toggleMic');
      patch({ mic: view.mic === 'muted' || view.mic === 'off' ? 'listening' : 'muted' });
    },
    setVoiceMuted(muted) {
      said('setVoiceMuted', muted);
      patch({ voiceMuted: muted });
    },
    end() {
      said('end');
      // As in the real session: the first press starts the wrap-up, where the button skips to the report.
      if (!view.wrapUp) patch({ wrapUp: true });
    },
    confirmReport() {
      said('confirmReport');
    },
    declineReport() {
      said('declineReport');
    },
    retryReport() {
      said('retryReport');
    },
    setDebug(enabled) {
      said('setDebug', enabled);
      patch({ debug: { ...view.debug, enabled } });
    },
    dispose() {
      said('dispose');
      stop();
    },
  };

  return {
    getState: () => view,
    subscribe(cb) {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
    actions,
    load(next) {
      stop();
      view = next;
      emit();
    },
    patch,
    onAction(cb) {
      actionListeners.add(cb);
      return () => {
        actionListeners.delete(cb);
      };
    },
    stop,
  };
}
