// The Whisper speech engine: the local speech server (tools/speech-server, Whisper large-v3-turbo on
// the user's GPU) at LOCAL_SPEECH_SERVER, asked from any page. Chrome's Local Network Access asks
// the user once per site the first time a page reaches the loopback address (so the first request
// should come from a click), and the server answers CORS for the app's origins. No cached up/down
// state: every call asks the server, and a failed call is the caller's to show.

import { LOCAL_SPEECH_SERVER } from '@/contracts';
import { ModelError } from './port';
import type { Timers } from './port';

/** Readiness.speechServer(): GET /health must answer within this long. */
export const HEALTH_TIMEOUT_MS = 1_500;

/** The fetch options every request to the server carries: a CORS request to a loopback address. */
export const LOOPBACK: { mode: 'cors'; targetAddressSpace: 'loopback' } = { mode: 'cors', targetAddressSpace: 'loopback' };

/** The part of fetch() the client uses; tests pass a fake server. */
export type FetchLike = (url: string, init: {
  method: 'GET' | 'POST';
  mode: 'cors';
  targetAddressSpace: 'loopback';
  cache?: 'no-store';
  body?: Blob;
  headers?: Record<string, string>;
  signal?: AbortSignal;
}) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export interface SpeechServerEnv {
  /** null: no fetch here (the server cannot be asked). */
  fetch: FetchLike | null;
}

export interface ServerTranscript {
  text: string;
  /** The language Whisper detected or was told. */
  language: string;
  model: string;
}

export interface ServerHealth {
  model: string;
  /** 'cuda', 'cpu'; null when not said. */
  device: string | null;
}

export interface SpeechServer {
  /** GET /health within HEALTH_TIMEOUT_MS: the model name and the device it runs on, or null. */
  health(): Promise<ServerHealth | null>;
  /**
   * POST /transcribe. `lang` 'en' for a turn, 'auto' for the Chinese hold. Rejects with ModelError:
   * 'aborted' when `signal` fired, 'timeout' after `timeoutMs`, 'unavailable' without fetch,
   * 'network' (not running, or the site may not reach it) / 'http' / 'bad_output' otherwise.
   */
  transcribe(audio: Blob, opts: { lang: 'en' | 'auto'; prompt: string; timeoutMs: number; signal: AbortSignal }): Promise<ServerTranscript>;
}

/** The browser's fetch; none outside a page. */
export function browserSpeechServerEnv(): SpeechServerEnv {
  const g = globalThis as { fetch?: typeof fetch };
  const f = typeof g.fetch === 'function' ? g.fetch.bind(globalThis) : null;
  // DOM boundary: targetAddressSpace is newer than the RequestInit in TypeScript's DOM library.
  return { fetch: f ? (url, init) => f(url, init as RequestInit) : null };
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

  return {
    health() {
      if (!fetchFn) return Promise.resolve(null);
      return guarded(async (signal) => {
        const res = await fetchFn(`${LOCAL_SPEECH_SERVER}/health`, { method: 'GET', ...LOOPBACK, cache: 'no-store', signal });
        const body = res.ok ? await res.json() as { model?: unknown; device?: unknown; ready?: unknown } | null : null;
        if (!body || typeof body.model !== 'string' || body.model.trim() === '' || body.ready === false) return null;
        return { model: body.model.trim(), device: typeof body.device === 'string' ? body.device : null };
      }, HEALTH_TIMEOUT_MS, timers, null).catch(() => null);
    },

    async transcribe(audio, opts) {
      if (!fetchFn) throw new ModelError('unavailable', 'this page cannot make requests');
      const url = `${LOCAL_SPEECH_SERVER}/transcribe?lang=${opts.lang}&prompt=${encodeURIComponent(opts.prompt)}`;
      return guarded(async (signal) => {
        const res = await fetchFn(url, { method: 'POST', ...LOOPBACK, body: audio, headers: { 'content-type': 'audio/wav' }, signal });
        const body = await res.json().catch(() => null) as { text?: unknown; language?: unknown; model?: unknown; error?: unknown } | null;
        if (!res.ok) {
          throw new ModelError('http', `the speech server answered ${res.status}${typeof body?.error === 'string' ? `: ${body.error}` : ''}`, res.status);
        }
        if (!body || typeof body.text !== 'string') throw new ModelError('bad_output', 'the speech server sent no text');
        return {
          text: body.text,
          language: typeof body.language === 'string' ? body.language : opts.lang,
          model: typeof body.model === 'string' ? body.model : '',
        };
      }, opts.timeoutMs, timers, opts.signal);
    },
  };
}
