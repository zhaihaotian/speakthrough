// The voice's tie to the cloud voice (split out of voice.ts in wave 8): fetching the cloud voice
// for lines that will probably be said soon. (Until wave 11 it also asked whether the browser had a
// voice on this device, for Private mode; that mode is gone.)

import type { SessionCore } from './core';
import { spokenText } from './spokenCode';

export interface VoicePrefetch {
  /** A line handed to the voice: no need to prefetch it. */
  requested(text: string): void;
  prefetch(texts: string[]): void;
}

export function createVoicePrefetch(core: SessionCore): VoicePrefetch {
  const { deps } = core;
  /** Lines already handed to the voice, prefetched or spoken: not worth asking for again. */
  const requested = new Set<string>();

  return {
    requested(text) {
      requested.add(text.trim());
    },
    prefetch(texts) {
      const status = core.store.get().status;
      if (!core.alive() || (status !== 'preparing' && status !== 'live')) return;
      // Muted or offline there is no cloud voice to fetch from.
      if (core.store.get().voiceMuted || !deps.online()) return;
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
