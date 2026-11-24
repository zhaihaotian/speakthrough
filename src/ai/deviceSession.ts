// The DIRECT Prompt API sessions of the v0.3 tasks (never through the Firebase SDK: it cannot carry
// audio to the device model and would silently send an audio request to the cloud under
// PREFER_ON_DEVICE, diag-ai (c)). One brain base session (system prompt + notes + practice turns)
// and one hearing base session (audio + English text input) per interview; every call clones its
// base and destroys the clone afterwards, so the static context is processed once. A base that
// errors (or overflows its context) is dropped and created again on the next call.

import { ModelError } from './port';

/** The part of Chrome's LanguageModel API this file uses; tests pass a fake. */
export interface DeviceModel {
  availability(options: LanguageModelCreateCoreOptions): Promise<AvailabilityStatus>;
  create(options: LanguageModelCreateOptions): Promise<LanguageModel>;
}

export const TEXT_EN: LanguageModelExpected[] = [{ type: 'text', languages: ['en'] }];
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
  /** Creates (or replaces) the base sessions for an interview; null skips one. Best effort: never rejects. */
  prepare(brain: LanguageModelMessage[] | null, hearingSystem: string | null): Promise<void>;
  /** One brain turn: clone the base for `initial`, prompt with the JSON schema, destroy the clone. */
  promptBrain(initial: LanguageModelMessage[], user: string, schema: object, signal: AbortSignal): Promise<string>;
  /** One hearing call: clone the base for `system`, prompt with the audio and the instruction (plain text out). */
  promptHearing(system: string, audio: Blob, instruction: string, signal: AbortSignal): Promise<string>;
  /** Can Nano take audio + English text here? */
  audioAvailability(): Promise<AvailabilityStatus | 'unsupported'>;
  /** Can Nano take English text here (the brain's sessions)? */
  textAvailability(): Promise<AvailabilityStatus | 'unsupported'>;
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
  /** The one replacement being created in the background (hearing only), swapped in when ready. */
  next: Base | null;
  /** The key the last call asked for, and how to create it. */
  want: { key: string; options: () => LanguageModelCreateOptions } | null;
}

export function createDeviceSessions(model: DeviceModel | null): DeviceSessions {
  const slots: Record<'brain' | 'hearing', Slot> = {
    brain: { current: null, next: null, want: null },
    hearing: { current: null, next: null, want: null },
  };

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
  function drop(kind: 'brain' | 'hearing', base: Base): void {
    const slot = slots[kind];
    if (slot.current === base) slot.current = null;
    if (slot.next === base) slot.next = null;
    retire(base);
  }

  function create(kind: 'brain' | 'hearing', key: string, options: () => LanguageModelCreateOptions): Base {
    if (!model) throw new ModelError('unavailable', 'this browser has no on-device model');
    // No signal: the base outlives the call that happened to create it.
    const base: Base = { key, session: model.create(options()), ready: false, users: 0, retired: false, destroyed: false };
    base.session.then(() => {
      base.ready = true;
      const slot = slots[kind];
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
      reconcile(kind);
    }, () => {
      const slot = slots[kind];
      if (slot.current === base) slot.current = null;
      if (slot.next === base) slot.next = null;
    });
    return base;
  }

  /** Hearing: starts the one background create toward the wanted key, once the current base is ready. */
  function reconcile(kind: 'brain' | 'hearing'): void {
    const slot = slots[kind];
    if (kind !== 'hearing' || !slot.want || slot.next || !slot.current || !slot.current.ready) return;
    if (slot.current.key === slot.want.key) return;
    slot.next = create(kind, slot.want.key, slot.want.options);
  }

  /**
   * The base for a call. The brain's key changes only with a new interview, so a different key
   * replaces the base at once. The hearing key holds the vocabulary, which the session refreshes
   * while the candidate codes: the current base keeps answering (stale-while-revalidate) while
   * at most one replacement is created in the background, so no hearing call pays for a cold
   * create inside its 2.5 s deadline (device-measurements: keep the base made at Start).
   */
  function baseFor(kind: 'brain' | 'hearing', key: string, options: () => LanguageModelCreateOptions): Base {
    if (!model) throw new ModelError('unavailable', 'this browser has no on-device model');
    const slot = slots[kind];
    if (kind === 'brain') {
      if (slot.current && slot.current.key === key) return slot.current;
      if (slot.current) retire(slot.current);
      slot.current = create(kind, key, options);
      return slot.current;
    }
    slot.want = { key, options };
    if (!slot.current && slot.next) {
      slot.current = slot.next;
      slot.next = null;
    }
    if (!slot.current) slot.current = create(kind, key, options);
    reconcile(kind);
    return slot.current;
  }

  /** A fresh base for a new interview: the old ones (another problem) are of no use. */
  function replace(kind: 'brain' | 'hearing', key: string, options: () => LanguageModelCreateOptions): Base {
    const slot = slots[kind];
    if (slot.current && slot.current.key === key) {
      if (slot.next) { retire(slot.next); slot.next = null; }
      slot.want = { key, options };
      return slot.current;
    }
    if (slot.current) retire(slot.current);
    if (slot.next) retire(slot.next);
    slot.next = null;
    slot.want = kind === 'hearing' ? { key, options } : null;
    slot.current = create(kind, key, options);
    return slot.current;
  }

  async function withClone(kind: 'brain' | 'hearing', base: Base, signal: AbortSignal, run: (clone: LanguageModel) => Promise<string>): Promise<string> {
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
      if (error.kind !== 'aborted' && error.kind !== 'timeout') drop(kind, base);
      // A clone that lands after the abort is still a live session: destroy it when it arrives.
      if (!clone && cloning) cloning.then((late) => { late.destroy(); }, () => { /* never made */ });
      throw error;
    } finally {
      clone?.destroy();
      base.users -= 1;
      destroyWhenFree(base);
    }
  }

  const brainKey = (initial: LanguageModelMessage[]): string => JSON.stringify(initial);
  const brainOptions = (initial: LanguageModelMessage[]) => (): LanguageModelCreateOptions => ({ expectedInputs: [...TEXT_EN], expectedOutputs: [...TEXT_EN], initialPrompts: initial });
  // No expectedOutputs language: a Mandarin transcript comes back as Han characters (measured).
  const hearingOptions = (system: string) => (): LanguageModelCreateOptions => ({ expectedInputs: AUDIO_IN.map((e) => ({ ...e })), initialPrompts: [{ role: 'system', content: system }] });

  return {
    async prepare(brain, hearingSystem) {
      if (!model) return;
      const created: Promise<LanguageModel>[] = [];
      if (brain) created.push(replace('brain', brainKey(brain), brainOptions(brain)).session);
      if (hearingSystem !== null) created.push(replace('hearing', hearingSystem, hearingOptions(hearingSystem)).session);
      await Promise.allSettled(created);
    },

    async promptBrain(initial, user, schema, signal) {
      const base = baseFor('brain', brainKey(initial), brainOptions(initial));
      return withClone('brain', base, signal, (clone) => clone.prompt(user, { responseConstraint: schema, omitResponseConstraintInput: true, signal }));
    },

    async promptHearing(system, audio, instruction, signal) {
      const base = baseFor('hearing', system, hearingOptions(system));
      // Plain text out: a responseConstraint with audio made Nano transcribe the schema (measured).
      return withClone('hearing', base, signal, (clone) => clone.prompt([
        { role: 'user', content: [{ type: 'audio', value: audio }, { type: 'text', value: instruction }] },
      ], { signal }));
    },

    async audioAvailability() {
      if (!model) return 'unsupported';
      return model.availability({ expectedInputs: AUDIO_IN.map((e) => ({ ...e })) });
    },

    async textAvailability() {
      if (!model) return 'unsupported';
      return model.availability({ expectedInputs: [...TEXT_EN], expectedOutputs: [...TEXT_EN] });
    },
  };
}
