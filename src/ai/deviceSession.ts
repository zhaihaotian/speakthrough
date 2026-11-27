// The direct Prompt API session of the Nano speech engine (never through the Firebase SDK: it
// cannot carry audio to the device model). One hearing base session (audio + English text input) per
// interview; every call clones it and destroys the clone afterwards, so the system prompt is
// processed once. A base that errors (or overflows its context) is dropped and created again on the
// next call: the same engine, never another one.

import { ModelError } from './port';

/** The part of Chrome's LanguageModel API this file uses; tests pass a fake. */
export interface DeviceModel {
  availability(options: LanguageModelCreateCoreOptions): Promise<AvailabilityStatus>;
  create(options: LanguageModelCreateOptions): Promise<LanguageModel>;
}

export const AUDIO_IN: LanguageModelExpected[] = [{ type: 'audio' }, { type: 'text', languages: ['en'] }];

/** Chrome's LanguageModel global, looked up at call time; null when this browser has none. */
export function browserDeviceModel(): DeviceModel | null {
  if (!('LanguageModel' in globalThis)) return null;
  return {
    availability: (options) => LanguageModel.availability(options),
    create: (options) => LanguageModel.create(options),
  };
}

export interface DeviceSessions {
  /** Creates (or replaces) the hearing base session for an interview. Best effort: never rejects. */
  prepare(hearingSystem: string): Promise<void>;
  /** One hearing call: clone the base for `system`, prompt with the audio and the instruction (plain text out). */
  promptHearing(system: string, audio: Blob, instruction: string, signal: AbortSignal): Promise<string>;
  /** Can Nano take audio + English text here? */
  audioAvailability(): Promise<AvailabilityStatus | 'unsupported'>;
}

/** Chrome's DOMExceptions → ModelError kinds the client understands. */
export function deviceError(err: unknown): ModelError {
  if (err instanceof ModelError) return err;
  const name = typeof err === 'object' && err !== null && 'name' in err ? String((err as { name: unknown }).name) : '';
  const message = err instanceof Error ? err.message : String(err);
  if (name === 'AbortError') return new ModelError('aborted', message);
  if (name === 'TimeoutError') return new ModelError('timeout', message);
  if (name === 'NotSupportedError' || name === 'NotAllowedError' || name === 'InvalidStateError') return new ModelError('unavailable', message);
  return new ModelError('device', message);
}

/** Settles with the promise, or rejects 'aborted' as soon as the signal fires. */
function untilAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new ModelError('aborted', 'cancelled'));
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => reject(new ModelError('aborted', 'cancelled'));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => { signal.removeEventListener('abort', onAbort); resolve(value); },
      (err: unknown) => { signal.removeEventListener('abort', onAbort); reject(deviceError(err)); },
    );
  });
}

interface Base {
  key: string;
  session: Promise<LanguageModel>;
  /** The create resolved: the base can take calls without waiting. */
  ready: boolean;
  /** Calls that are using it (waiting for it, cloning it): it is destroyed only when this is 0. */
  users: number;
  retired: boolean;
  destroyed: boolean;
}

interface Slot {
  /** The base calls use now. */
  current: Base | null;
  /** The one replacement being created in the background, swapped in when ready. */
  next: Base | null;
  /** The key the last call asked for, and how to create it. */
  want: { key: string; options: () => LanguageModelCreateOptions } | null;
}

export function createDeviceSessions(model: DeviceModel | null): DeviceSessions {
  const slot: Slot = { current: null, next: null, want: null };

  function destroyWhenFree(base: Base): void {
    if (!base.retired || base.users > 0 || base.destroyed) return;
    base.destroyed = true;
    base.session.then((s) => { s.destroy(); }, () => { /* never created */ });
  }

  function retire(base: Base): void {
    base.retired = true;
    destroyWhenFree(base);
  }

  /** A base that errored (or overflowed): no call gets it again. */
  function drop(base: Base): void {
    if (slot.current === base) slot.current = null;
    if (slot.next === base) slot.next = null;
    retire(base);
  }

  function create(key: string, options: () => LanguageModelCreateOptions): Base {
    if (!model) throw new ModelError('unavailable', 'this browser has no on-device model');
    // No signal: the base outlives the call that happened to create it.
    const base: Base = { key, session: model.create(options()), ready: false, users: 0, retired: false, destroyed: false };
    base.session.then(() => {
      base.ready = true;
      if (slot.next === base) {
        slot.next = null;
        // Swap only toward what calls want now; an old current is destroyed once its calls are done.
        if (slot.current && slot.current.ready && slot.want && slot.current.key === slot.want.key) retire(base);
        else {
          if (slot.current) retire(slot.current);
          slot.current = base;
        }
      }
      if (base.retired) destroyWhenFree(base);
      reconcile();
    }, () => {
      if (slot.current === base) slot.current = null;
      if (slot.next === base) slot.next = null;
    });
    return base;
  }

  /** Starts the one background create toward the wanted key, once the current base is ready. */
  function reconcile(): void {
    if (!slot.want || slot.next || !slot.current || !slot.current.ready) return;
    if (slot.current.key === slot.want.key) return;
    slot.next = create(slot.want.key, slot.want.options);
  }

  /**
   * The base for a call. The key holds the vocabulary, which the session refreshes while the
   * candidate codes: the current base keeps answering (stale-while-revalidate) while at most one
   * replacement is created in the background, so no hearing call pays for a cold create inside its
   * deadline (device-measurements: keep the base made at Start).
   */
  function baseFor(key: string, options: () => LanguageModelCreateOptions): Base {
    if (!model) throw new ModelError('unavailable', 'this browser has no on-device model');
    slot.want = { key, options };
    if (!slot.current && slot.next) {
      slot.current = slot.next;
      slot.next = null;
    }
    if (!slot.current) slot.current = create(key, options);
    reconcile();
    return slot.current;
  }

  /** A fresh base for a new interview: the old one (another problem) is of no use. */
  function replace(key: string, options: () => LanguageModelCreateOptions): Base {
    if (slot.current && slot.current.key === key) {
      if (slot.next) { retire(slot.next); slot.next = null; }
      slot.want = { key, options };
      return slot.current;
    }
    if (slot.current) retire(slot.current);
    if (slot.next) retire(slot.next);
    slot.next = null;
    slot.want = { key, options };
    slot.current = create(key, options);
    return slot.current;
  }

  async function withClone(base: Base, signal: AbortSignal, run: (clone: LanguageModel) => Promise<string>): Promise<string> {
    let clone: LanguageModel | null = null;
    let cloning: Promise<LanguageModel> | null = null;
    base.users += 1;
    try {
      const session = await untilAborted(base.session, signal);
      cloning = session.clone({ signal });
      clone = await untilAborted(cloning, signal);
      return await untilAborted(run(clone), signal);
    } catch (err) {
      const error = deviceError(err);
      // A broken or overflowing base is built again next time; a cancelled call says nothing about it.
      if (error.kind !== 'aborted' && error.kind !== 'timeout') drop(base);
      // A clone that lands after the abort is still a live session: destroy it when it arrives.
      if (!clone && cloning) cloning.then((late) => { late.destroy(); }, () => { /* never made */ });
      throw error;
    } finally {
      clone?.destroy();
      base.users -= 1;
      destroyWhenFree(base);
    }
  }

  // No expectedOutputs language: a Mandarin transcript comes back as Han characters (measured).
  const hearingOptions = (system: string) => (): LanguageModelCreateOptions => ({ expectedInputs: AUDIO_IN.map((e) => ({ ...e })), initialPrompts: [{ role: 'system', content: system }] });

  return {
    async prepare(hearingSystem) {
      if (!model) return;
      await Promise.allSettled([replace(hearingSystem, hearingOptions(hearingSystem)).session]);
    },

    async promptHearing(system, audio, instruction, signal) {
      const base = baseFor(system, hearingOptions(system));
      // Plain text out: a responseConstraint with audio made Nano transcribe the schema (measured).
      return withClone(base, signal, (clone) => clone.prompt([
        { role: 'user', content: [{ type: 'audio', value: audio }, { type: 'text', value: instruction }] },
      ], { signal }));
    },

    async audioAvailability() {
      if (!model) return 'unsupported';
      return model.availability({ expectedInputs: AUDIO_IN.map((e) => ({ ...e })) });
    },
  };
}
