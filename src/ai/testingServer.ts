// Test helper: a fake local speech server behind an injected fetch (no network in unit tests).
// Imported by the *.test.ts files only.

import type { FetchLike } from './speechServer';

export interface ServerCall {
  url: string;
  method: 'GET' | 'POST';
  mode: 'cors';
  targetAddressSpace: 'loopback';
  cache?: 'no-store';
  body?: Blob;
  headers?: Record<string, string>;
  signal?: AbortSignal;
}

/** An answer, an Error (fetch rejects: the network failed), or a promise of either (NEVER = it hangs). */
export type ServerReply = { status?: number; body: unknown } | Error;

export class FakeSpeechServer {
  calls: ServerCall[] = [];
  aborted: ServerCall[] = [];
  health: (call: ServerCall) => ServerReply | Promise<ServerReply> = () => ({ body: { model: 'large-v3-turbo', device: 'cuda', compute: 'float16', ready: true } });
  transcribe: (call: ServerCall) => ServerReply | Promise<ServerReply> = () => new Error('not scripted');

  get transcribeCalls(): ServerCall[] {
    return this.calls.filter((c) => new URL(c.url).pathname === '/transcribe');
  }

  get healthCalls(): ServerCall[] {
    return this.calls.filter((c) => new URL(c.url).pathname === '/health');
  }

  fetch: FetchLike = (url, init) => {
    const call: ServerCall = { url, ...init };
    this.calls.push(call);
    const reply = new URL(url).pathname === '/health' ? this.health(call) : this.transcribe(call);
    return new Promise((resolve, reject) => {
      const onAbort = (): void => {
        this.aborted.push(call);
        reject(new Error('The operation was aborted.'));
      };
      if (init.signal?.aborted) {
        onAbort();
        return;
      }
      init.signal?.addEventListener('abort', onAbort, { once: true });
      void Promise.resolve(reply).then((r) => {
        init.signal?.removeEventListener('abort', onAbort);
        if (r instanceof Error) reject(r);
        else resolve({ ok: (r.status ?? 200) < 300, status: r.status ?? 200, json: async () => r.body });
      });
    });
  };
}

/** The query of a /transcribe call. */
export function queryOf(call: ServerCall | undefined): { lang: string | null; prompt: string | null } {
  const params = new URL(call?.url ?? 'http://x/').searchParams;
  return { lang: params.get('lang'), prompt: params.get('prompt') };
}

export const said = (text: string, language = 'en'): ServerReply => ({ body: { text, language, ms: 300, model: 'large-v3-turbo', audioSec: 4 } });
