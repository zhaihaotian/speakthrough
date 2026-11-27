// Voice audio by line of text: fetches a line once, shares the fetch between everything that
// wants to play it, and keeps the decoded audio of recent lines so replays and repeated fixed
// lines start at once. A request that fails before any audio arrived is made once more (the same
// request); a second failure, or a stream that breaks off after its first audio, fails the line.
//
// A fetch keeps running after its listener has gone (the line was stopped): the request is
// already paid for, and its audio makes the replay instant. Only complete lines are cached.

import { AiAbortedError } from '@/contracts';
import type { AiClient, SpeechChunk } from '@/contracts';
import { noop } from './env';
import type { Timers } from './env';
import { createChunkDecoder, pcmFrames } from './pcm';
import type { PcmAudio } from './pcm';

export interface VoiceListener {
  part(audio: PcmAudio): void;
  /** The stream is over. `error` is null when the whole line arrived. */
  end(error: unknown): void;
}

export interface VoiceJob {
  readonly text: string;
  /** The audio received so far, in order. */
  readonly parts: readonly PcmAudio[];
  readonly status: 'loading' | 'done' | 'failed';
  /** Future parts and the end only: the caller reads `parts` and `status` for what already happened. */
  subscribe(listener: VoiceListener): () => void;
}

export interface VoiceStoreDeps {
  ai: Pick<AiClient, 'speakStream'>;
  timers: Timers;
  /** Decodes a compressed chunk with the browser. null when it cannot. */
  decodeEncoded: (data: ArrayBuffer) => Promise<PcmAudio | null>;
  maxLines?: number;
  maxBytes?: number;
  /** Longest silence between chunks before the stream is given up. */
  idleMs?: number;
}

export interface VoiceStore {
  /** The cached line, the fetch already running for it, or a new fetch. */
  get(text: string): VoiceJob;
  /** True when the whole line is already decoded. */
  has(text: string): boolean;
  /** Where the line is, without fetching it or counting as a use: decoded, on its way, or neither. */
  peek(text: string): 'cached' | 'loading' | null;
  readonly size: number;
}

const DEFAULT_MAX_LINES = 50;
/** About 6 minutes of 24 kHz mono audio as Float32. */
const DEFAULT_MAX_BYTES = 32 * 1024 * 1024;
const DEFAULT_IDLE_MS = 10_000;
/** Pause before the one retry of a request that failed before any audio (a busy model may recover). */
export const RETRY_AFTER_MS = 500;

interface Cached {
  parts: PcmAudio[];
  bytes: number;
}

interface LiveJob extends VoiceJob {
  parts: PcmAudio[];
  status: 'loading' | 'done' | 'failed';
  listeners: Set<VoiceListener>;
}

/** A listener that throws must not break the fetch for the others. */
function notify(call: () => void): void {
  try {
    call();
  } catch (err) {
    console.error('[speech] a voice listener threw', err);
  }
}

const audioBytes = (parts: readonly PcmAudio[]): number =>
  parts.reduce((sum, p) => sum + p.channels.reduce((n, ch) => n + ch.byteLength, 0), 0);

export function createVoiceStore(deps: VoiceStoreDeps): VoiceStore {
  const maxLines = deps.maxLines ?? DEFAULT_MAX_LINES;
  const maxBytes = deps.maxBytes ?? DEFAULT_MAX_BYTES;
  const idleMs = deps.idleMs ?? DEFAULT_IDLE_MS;
  /** Insertion order is recency: the first key is the least recently used. */
  const cache = new Map<string, Cached>();
  const inflight = new Map<string, LiveJob>();
  let cachedBytes = 0;

  function remember(text: string, parts: PcmAudio[]): void {
    const bytes = audioBytes(parts);
    if (bytes > maxBytes) return;
    const old = cache.get(text);
    if (old) {
      cachedBytes -= old.bytes;
      cache.delete(text);
    }
    cache.set(text, { parts, bytes });
    cachedBytes += bytes;
    while (cache.size > maxLines || cachedBytes > maxBytes) {
      const oldest = cache.keys().next();
      if (oldest.done) break;
      cachedBytes -= cache.get(oldest.value)?.bytes ?? 0;
      cache.delete(oldest.value);
    }
  }

  async function run(job: LiveJob): Promise<void> {
    let error = await attempt(job);
    if (error !== null && job.parts.length === 0 && !(error instanceof AiAbortedError)) {
      console.warn('[speech] the voice request failed; asking once more', error);
      await new Promise<void>((resolve) => { deps.timers.setTimeout(resolve, RETRY_AFTER_MS); });
      error = await attempt(job);
    }
    job.status = error === null ? 'done' : 'failed';
    inflight.delete(job.text);
    if (error === null) remember(job.text, job.parts);
    const listeners = [...job.listeners];
    job.listeners.clear();
    for (const listener of listeners) notify(() => { listener.end(error); });
  }

  /** One request for the line; the parts go to `job` as they arrive. Resolves with its error, or null. */
  async function attempt(job: LiveJob): Promise<unknown> {
    const abort = new AbortController();
    const decoder = createChunkDecoder();
    let idleTimer: unknown = null;
    let giveUp: (reason: 'stalled') => void = noop;
    const stalled = new Promise<'stalled'>((resolve) => { giveUp = resolve; });
    const clearIdle = (): void => {
      if (idleTimer === null) return;
      deps.timers.clearTimeout(idleTimer);
      idleTimer = null;
    };
    const armIdle = (): void => {
      clearIdle();
      idleTimer = deps.timers.setTimeout(() => { idleTimer = null; giveUp('stalled'); }, idleMs);
    };

    let error: unknown = null;
    try {
      const iterator = deps.ai.speakStream(job.text, { signal: abort.signal })[Symbol.asyncIterator]();
      for (;;) {
        armIdle();
        // Raced by hand: a stream that ignores the abort signal must not hang this loop forever.
        const next: IteratorResult<SpeechChunk> | 'stalled' = await Promise.race([iterator.next(), stalled]);
        if (next === 'stalled') {
          abort.abort();
          // Not awaited: a generator stuck in a pending await only finishes return() when that settles.
          void Promise.resolve(iterator.return?.()).catch(noop);
          throw new Error('The cloud voice stopped sending audio.');
        }
        // Only the wait for the network is timed, not the decoding.
        clearIdle();
        if (next.done) break;
        const decoded = decoder.decode(next.value);
        const audio = decoded === 'encoded' ? await deps.decodeEncoded(next.value.data) : decoded;
        if (!audio || pcmFrames(audio) === 0) continue;
        job.parts.push(audio);
        for (const listener of [...job.listeners]) notify(() => { listener.part(audio); });
      }
      if (job.parts.length === 0) throw new Error('The cloud voice returned no audio.');
    } catch (err) {
      error = err ?? new Error('The cloud voice failed.');
    } finally {
      clearIdle();
    }
    return error;
  }

  return {
    get size() { return cache.size; },

    has: (text) => cache.has(text),

    peek: (text) => (cache.has(text) ? 'cached' : inflight.has(text) ? 'loading' : null),

    get(text) {
      const cached = cache.get(text);
      if (cached) {
        // Touch: move to the most recently used end.
        cache.delete(text);
        cache.set(text, cached);
        return { text, parts: cached.parts, status: 'done', subscribe: () => noop };
      }
      const running = inflight.get(text);
      if (running) return running;

      const listeners = new Set<VoiceListener>();
      const job: LiveJob = {
        text,
        parts: [],
        status: 'loading',
        listeners,
        subscribe(listener) {
          if (job.status !== 'loading') return noop;
          listeners.add(listener);
          return () => { listeners.delete(listener); };
        },
      };
      inflight.set(text, job);
      // run() never rejects: every failure ends up in the job's status.
      void run(job);
      return job;
    },
  };
}
