// Small things every speech module shares: injectable timers, the recogniser lookup and the
// on-device pack probe. Globals are read lazily (at call time) so tests can install fakes.

import type { PackState } from '@/contracts';

export interface Timers {
  /** Milliseconds on the performance.now() clock. */
  now: () => number;
  setTimeout: (cb: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
}

export const realTimers: Timers = {
  now: () => performance.now(),
  setTimeout: (cb, ms) => globalThis.setTimeout(cb, ms),
  clearTimeout: (handle) => { globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>); },
};

export const noop = (): void => {};

/** `SpeechRecognition`, or the prefixed constructor older Chrome versions ship. null when neither exists. */
export function getRecognitionCtor(): SpeechRecognitionStatic | null {
  const g = globalThis as { SpeechRecognition?: SpeechRecognitionStatic; webkitSpeechRecognition?: SpeechRecognitionStatic };
  return g.SpeechRecognition ?? g.webkitSpeechRecognition ?? null;
}

const PACK_STATES: readonly string[] = ['available', 'downloadable', 'downloading', 'unavailable'];

export function toPackState(value: unknown): PackState {
  return typeof value === 'string' && PACK_STATES.includes(value) ? (value as PackState) : 'unavailable';
}

/** Rejects with `message` when `promise` has not settled after `ms`. The timer never outlives the race. */
export function withTimeout<T>(promise: Promise<T>, ms: number, timers: Timers, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const handle = timers.setTimeout(() => { reject(new Error(message)); }, ms);
    promise.then(
      (value) => { timers.clearTimeout(handle); resolve(value); },
      (err: unknown) => { timers.clearTimeout(handle); reject(err instanceof Error ? err : new Error(String(err))); },
    );
  });
}

const PROBE_TIMEOUT_MS = 3000;

/**
 * State of the on-device speech pack for `lang`. Anything that is not a clear answer (old Chrome
 * without `available()`, a rejection, no reply) counts as 'unavailable': the caller must never
 * assume audio stays on the device unless Chrome said so.
 */
export async function onDeviceSpeechStatus(
  ctor: SpeechRecognitionStatic | null,
  lang: string,
  timers: Timers,
): Promise<PackState> {
  if (!ctor || typeof ctor.available !== 'function') return 'unavailable';
  try {
    const status = await withTimeout(
      ctor.available({ langs: [lang], processLocally: true }),
      PROBE_TIMEOUT_MS,
      timers,
      'SpeechRecognition.available() did not answer',
    );
    return toPackState(status);
  } catch {
    return 'unavailable';
  }
}

/**
 * Downloads the on-device speech pack for `lang`. True when Chrome says it is installed. The
 * download is started before this function first yields: Chrome only allows it inside a user gesture.
 */
export async function installSpeechPack(ctor: SpeechRecognitionStatic | null, lang: string): Promise<boolean> {
  if (!ctor || typeof ctor.install !== 'function') return false;
  try {
    return (await ctor.install({ langs: [lang], processLocally: true })) === true;
  } catch (err) {
    console.warn(`[speech] installing the ${lang} speech pack failed`, err);
    return false;
  }
}
