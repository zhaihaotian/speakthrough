// Wave 12b: the local speech server (tools/speech-server: Whisper large-v3-turbo on this computer's
// GPU) at LOCAL_SPEECH_SERVER, on the loopback interface. The audio never leaves the computer.
// Only that fixed address, and only where speechServerAllowed(location.hostname): never another URL,
// never Remote Config. Its state is cached so that hearing never waits on a server that is down:
// probed at creation, re-probed after a failure at most once per REPROBE_MS.

import { LOCAL_SPEECH_SERVER, speechServerAllowed } from '@/contracts';
import { ModelError } from './port';
import type { Timers } from './port';

/** Readiness.speechServer(): GET /health must answer within this long. */
export const HEALTH_TIMEOUT_MS = 1_500;
/** A server that failed (or did not answer the probe) is asked again at most this often. */
export const REPROBE_MS = 30_000;

/** The part of fetch() the client uses; tests pass a fake server. */
export type FetchLike = (url: string, init: {
  method: 'GET' | 'POST';
  body?: Blob;
  headers?: Record<string, string>;
  signal?: AbortSignal;
}) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export interface SpeechServerEnv {
  /** null: no fetch here (the server is never asked). */
  fetch: FetchLike | null;
  /** The page's location.hostname: the server is asked only where speechServerAllowed() says so. */
  hostname: string;
}

export interface ServerTranscript {
  text: string;
  /** The language Whisper detected or was told. */
  language: string;
  model: string;
}

export interface SpeechServer {
  /** The server may be asked from this page at all (allowed host, fetch present). */
  readonly allowed: boolean;
  /**
   * Known to be up right now, without waiting. A "down" older than REPROBE_MS starts one
   * background probe; the answer is used from the next call on.
   */
  isUp(): boolean;
  /**
   * GET /health within HEALTH_TIMEOUT_MS: the model name and the device it runs on ('cuda', 'cpu';
   * null when not said), or null. Updates the cached state.
   */
  health(): Promise<ServerHealth | null>;
  /**
   * POST /transcribe. Rejects with ModelError: 'aborted' when `signal` fired (the state is kept),
   * 'timeout' after `timeoutMs`, 'network' / 'http' / 'bad_output' otherwise. A timeout, a network
   * error and a 5xx mark the server down.
   */
  transcribe(audio: Blob, opts: { lang: 'en' | 'zh'; prompt: string; timeoutMs: number; signal: AbortSignal }): Promise<ServerTranscript>;
}

export interface ServerHealth {
  model: string;
  device: string | null;
}

type State = 'unknown' | 'up' | 'down';

/** The browser's fetch and hostname; no server outside a page (Node, workers without location). */
export function browserSpeechServerEnv(): SpeechServerEnv {
  const g = globalThis as { fetch?: typeof fetch; location?: { hostname?: string } };
  const f = typeof g.fetch === 'function' ? g.fetch.bind(globalThis) : null;
  return {
    // DOM boundary: the real fetch takes a wider init than FetchLike's subset.
    fetch: f ? (url, init) => f(url, init as RequestInit) : null,
    hostname: typeof g.location?.hostname === 'string' ? g.location.hostname : '',
  };
}

/** Rejects with ModelError 'timeout' / 'aborted', aborting `inner` either way. */
function guarded<T>(
  run: (signal: AbortSignal) => Promise<T>, timeoutMs: number, timers: Timers, outer: AbortSignal | null,
): Promise<T> {
  if (outer?.aborted) return Promise.reject(new ModelError('aborted', 'cancelled'));
  const inner = new AbortController();
  return new Promise<T>((resolve, reject) => {
    let done = false;
    const finish = (fn: () => void): void => {
      if (done) return;
      done = true;
      cancel();
      outer?.removeEventListener('abort', onAbort);
      fn();
    };
    const onAbort = (): void => finish(() => { inner.abort(); reject(new ModelError('aborted', 'cancelled')); });
    const cancel = timers.setTimer(() => finish(() => {
      inner.abort();
      reject(new ModelError('timeout', `the speech server did not answer within ${Math.round(timeoutMs)} ms`));
    }), Math.max(1, timeoutMs));
    outer?.addEventListener('abort', onAbort, { once: true });
    run(inner.signal).then(
      (value) => finish(() => resolve(value)),
      (err: unknown) => finish(() => reject(err instanceof ModelError ? err : new ModelError('network', `the speech server could not be reached: ${err instanceof Error ? err.message : String(err)}`))),
    );
  });
}

export function createSpeechServer(env: SpeechServerEnv, timers: Timers): SpeechServer {
  const fetchFn = env.fetch;
  const allowed = fetchFn !== null && speechServerAllowed(env.hostname);
  let state: State = 'unknown';
  let checkedAt = Number.NEGATIVE_INFINITY;
  let model = '';
  let probing: Promise<ServerHealth | null> | null = null;

  function mark(next: State): void {
    state = next;
    checkedAt = timers.now();
  }

  function health(): Promise<ServerHealth | null> {
    if (!allowed || !fetchFn) return Promise.resolve(null);
    probing ??= guarded(async (signal) => {
      const res = await fetchFn(`${LOCAL_SPEECH_SERVER}/health`, { method: 'GET', signal });
      const body = res.ok ? await res.json() as { model?: unknown; device?: unknown; ready?: unknown } | null : null;
      if (!body || typeof body.model !== 'string' || body.model.trim() === '' || body.ready === false) return null;
      return { model: body.model.trim(), device: typeof body.device === 'string' ? body.device : null };
    }, HEALTH_TIMEOUT_MS, timers, null)
      .catch(() => null)
      .then((answer) => {
        probing = null;
        mark(answer ? 'up' : 'down');
        if (answer) model = answer.model;
        return answer;
      });
    return probing;
  }

  if (allowed) void health();

  return {
    allowed,
    isUp() {
      if (!allowed) return false;
      if (state === 'down' && probing === null && timers.now() - checkedAt >= REPROBE_MS) void health();
      return state === 'up';
    },
    health,
    async transcribe(audio, opts) {
      if (!allowed || !fetchFn) throw new ModelError('unavailable', 'the local speech server is not used on this page');
      const url = `${LOCAL_SPEECH_SERVER}/transcribe?lang=${opts.lang}&prompt=${encodeURIComponent(opts.prompt)}`;
      try {
        return await guarded(async (signal) => {
          const res = await fetchFn(url, { method: 'POST', body: audio, headers: { 'content-type': 'audio/wav' }, signal });
          const body = await res.json().catch(() => null) as { text?: unknown; language?: unknown; model?: unknown; error?: unknown } | null;
          if (!res.ok) {
            throw new ModelError('http', `the speech server answered ${res.status}${typeof body?.error === 'string' ? `: ${body.error}` : ''}`, res.status);
          }
          if (!body || typeof body.text !== 'string') throw new ModelError('bad_output', 'the speech server sent no text');
          return {
            text: body.text,
            language: typeof body.language === 'string' ? body.language : opts.lang,
            model: typeof body.model === 'string' ? body.model : model,
          };
        }, opts.timeoutMs, timers, opts.signal);
      } catch (err) {
        const error = err instanceof ModelError ? err : new ModelError('unknown', String(err));
        // The caller stopped it (speech resumed): says nothing about the server. A 4xx is about this clip.
        const serverFault = error.kind === 'timeout' || error.kind === 'network' || (error.kind === 'http' && (error.status ?? 500) >= 500);
        if (serverFault) mark('down');
        throw error;
      }
    },
  };
}
