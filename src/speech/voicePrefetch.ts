// Fetches the voice for lines that will probably be spoken soon, so that their first play starts
// at once. Strictly best effort: a line the candidate is waiting for always goes first, and a
// voice model that is failing is left alone.

import { AiAbortedError } from '@/contracts';
import { noop } from './env';
import type { VoiceStore } from './voiceStore';

export interface PrefetchDeps {
  store: Pick<VoiceStore, 'get' | 'peek'>;
  /** True while a line that is being spoken now still waits for its audio. */
  busy: () => boolean;
  /** Fetches started here that may run at the same time. */
  maxActive?: number;
  /** Lines that may wait for a free slot; the rest of a longer list is dropped. */
  maxQueued?: number;
}

export interface Prefetcher {
  /** Queues the lines, most likely first. Lines already cached, being fetched or queued are skipped. */
  add(texts: readonly string[]): void;
  /** Starts what can start now. Call when `busy` may have changed. */
  pump(): void;
  /** Lines waiting for a free slot. */
  readonly queued: number;
  /** Fetches started here that are still running. */
  readonly active: number;
}

const DEFAULT_MAX_ACTIVE = 2;
// Every line is one request against the voice model's quota (per minute and per day), which the
// lines that really are spoken need too. A caller that hands over its whole phrase book gets the
// first few, which it listed as the most likely.
const DEFAULT_MAX_QUEUED = 8;

export function createPrefetcher(deps: PrefetchDeps): Prefetcher {
  const maxActive = deps.maxActive ?? DEFAULT_MAX_ACTIVE;
  const maxQueued = deps.maxQueued ?? DEFAULT_MAX_QUEUED;
  let queue: string[] = [];
  let active = 0;

  function pump(): void {
    while (active < maxActive && queue.length > 0 && !deps.busy()) {
      const text = queue.shift();
      // Spoken (and so fetched) in the meantime.
      if (text === undefined || deps.store.peek(text) !== null) continue;
      const job = deps.store.get(text);
      if (job.status === 'failed') {
        // The voice cannot even be asked: the rest would fail the same way.
        queue = [];
        return;
      }
      if (job.status !== 'loading') continue;
      active += 1;
      job.subscribe({
        part: noop,
        end: (error) => {
          active -= 1;
          // A voice model that is failing (busy, out of quota) is not asked for lines that may
          // never be spoken: the next line that really is spoken needs whatever is left. A
          // request that was cancelled says nothing about the model.
          if (error !== null && !(error instanceof AiAbortedError)) queue = [];
          pump();
        },
      });
    }
  }

  return {
    get queued() { return queue.length; },
    get active() { return active; },

    add(texts) {
      for (const text of texts) {
        if (queue.length >= maxQueued) break;
        if (!text || queue.includes(text) || deps.store.peek(text) !== null) continue;
        queue.push(text);
      }
      pump();
    },

    pump,
  };
}
