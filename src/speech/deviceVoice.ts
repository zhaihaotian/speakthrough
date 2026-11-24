// Does this browser have an English voice that runs on the device? Private mode may only use such
// a voice (Chrome's online voices send the text to a speech service), and Setup and the room tell
// the candidate when there is none. Chrome fills the voice list late, so the answer may have to wait.

import { pickDeviceVoice } from './browserVoice';
import type { SynthLike, VoiceLike } from './browserVoice';
import { noop } from './env';
import type { Timers } from './env';

/** How long an empty voice list is waited for before it counts as "no device voice". */
export const DEVICE_VOICE_WAIT_MS = 2000;
/** The list is also polled: not every browser fires `voiceschanged`. */
const POLL_MS = 250;

export interface DeviceVoiceProbe {
  /** The answer from the voice list as it is now; null while the list is still empty (not loaded). */
  now(): boolean | null;
  /** Waits for the list (at most DEVICE_VOICE_WAIT_MS), then answers. Cached once the list is known. */
  check(): Promise<boolean>;
}

export function createDeviceVoiceProbe(synth: () => SynthLike | null, timers: Timers): DeviceVoiceProbe {
  let cached: Promise<boolean> | null = null;

  function currentSynth(): SynthLike | null {
    try {
      return synth();
    } catch {
      return null;
    }
  }

  function now(): boolean | null {
    const s = currentSynth();
    if (!s) return false;
    let voices: VoiceLike[] = [];
    try {
      voices = s.getVoices();
    } catch {
      return null;
    }
    return voices.length === 0 ? null : pickDeviceVoice(voices) !== null;
  }

  function wait(s: SynthLike | null): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      let done = false;
      let poll: unknown = null;
      let unsubscribe: () => void = noop;
      const settle = (answer: boolean | null): void => {
        if (done) return;
        done = true;
        timers.clearTimeout(deadline);
        if (poll !== null) timers.clearTimeout(poll);
        unsubscribe();
        // A list that never loaded is not a final answer: the next call looks again.
        if (answer === null) cached = null;
        resolve(answer ?? false);
      };
      const look = (): void => {
        const answer = now();
        if (answer !== null) settle(answer);
      };
      const tick = (): void => {
        poll = null;
        look();
        if (!done) poll = timers.setTimeout(tick, POLL_MS);
      };
      const deadline = timers.setTimeout(() => { settle(now()); }, DEVICE_VOICE_WAIT_MS);
      poll = timers.setTimeout(tick, POLL_MS);
      try {
        unsubscribe = s?.onVoicesChanged?.(look) ?? noop;
      } catch {
        // Polling still finds the list.
      }
      if (done) unsubscribe();
    });
  }

  return {
    now,
    check() {
      if (cached) return cached;
      const known = now();
      cached = known === null ? wait(currentSynth()) : Promise.resolve(known);
      return cached;
    },
  };
}
