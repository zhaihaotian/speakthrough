// The voice's ties to the device and the cloud voice (split out of voice.ts in wave 8): in private
// mode, whether the browser has a voice that runs on the device; elsewhere, fetching the cloud voice
// for lines that will probably be said soon.

import type { SessionCore } from './core';
import { spokenText } from './spokenCode';

/** Longest wait for the speaker's "is there a voice on this device?" (its own probe stops at 2 s). */
const DEVICE_VOICE_WAIT_MS = 3000;

/** Private mode on a browser whose only voices send the text to a speech service (wave 4, decision 2). */
export const TEXT_ONLY_NOTE = "This browser has no voice that runs on this device. In private mode, the interviewer's lines are shown as text only.";

export interface DeviceVoice {
  /** Has the browser a voice on this device? Asked once per interview. */
  ask(): Promise<boolean>;
  /** The answer once known: true when the lines are text only; null before it came. */
  textOnly(): boolean | null;
  /** Private mode with no device voice: one system line says so. */
  note(): void;
  /** A line handed to the voice: no need to prefetch it. */
  requested(text: string): void;
  prefetch(texts: string[]): void;
}

export function createDeviceVoice(core: SessionCore, deviceOnly: boolean): DeviceVoice {
  const { deps, timers } = core;
  /**
   * Private mode: the speaker's answer to "is there a voice on this device?", asked once per
   * interview (the speaker can wait up to 2 s for the voice list on every line: speech-review m1).
   */
  let check: Promise<boolean> | null = null;
  let textOnly: boolean | null = null;
  /** Lines already handed to the voice, prefetched or spoken: not worth asking for again. */
  const requested = new Set<string>();

  function ask(): Promise<boolean> {
    if (check) return check;
    let asked: Promise<boolean>;
    try {
      asked = Promise.resolve(deps.speaker.deviceVoice());
    } catch (err) {
      asked = Promise.reject(err);
    }
    // An answer that never comes is no voice: the lines are shown, and the interview goes on.
    check = timers.withTimeout(asked, DEVICE_VOICE_WAIT_MS).then((r) => {
      if (!r.ok && r.reason === 'error') console.warn('[session] could not list the voices', r.error);
      textOnly = !(r.ok && r.value === true);
      return !textOnly;
    });
    return check;
  }

  return {
    ask,
    textOnly: () => textOnly,
    note() {
      if (!deviceOnly) return;
      void ask().then((has) => {
        if (!has && core.alive()) core.addLine({ who: 'system', text: TEXT_ONLY_NOTE });
      });
    },
    requested(text) {
      requested.add(text.trim());
    },
    prefetch(texts) {
      const status = core.store.get().status;
      if (!core.alive() || (status !== 'preparing' && status !== 'live')) return;
      // Muted or offline there is no cloud voice to fetch from; in private mode there is none at all.
      if (deviceOnly || core.store.get().voiceMuted || !deps.online()) return;
      const fresh: string[] = [];
      for (const raw of texts) {
        const text = spokenText(raw).trim();
        if (text === '' || requested.has(text)) continue;
        requested.add(text);
        fresh.push(text);
      }
      if (fresh.length === 0) return;
      try {
        deps.speaker.prefetch(fresh);
      } catch (err) {
        console.warn('[session] could not prefetch the voice', err);
      }
    },
  };
}
