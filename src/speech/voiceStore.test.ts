import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AiAbortedError } from '@/contracts';
import type { PcmAudio } from './pcm';
import { pcmChunk } from './testing/audioFixtures';
import { FakeClock, flushMicrotasks } from './testing/fakeClock';
import { createFakeVoiceAi, voiceDown } from './testing/fakeVoiceAi';
import type { FakeVoiceAi } from './testing/fakeVoiceAi';
import { createVoiceStore, RETRY_AFTER_MS } from './voiceStore';
import type { VoiceStore } from './voiceStore';

let clock: FakeClock;
let voice: FakeVoiceAi;
let store: VoiceStore;
let decodeEncoded: ReturnType<typeof vi.fn<(data: ArrayBuffer) => Promise<PcmAudio | null>>>;

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  clock = new FakeClock();
  voice = createFakeVoiceAi(clock, [{ afterMs: 100, chunk: pcmChunk(50) }, { afterMs: 100, chunk: pcmChunk(50) }]);
  decodeEncoded = vi.fn<(data: ArrayBuffer) => Promise<PcmAudio | null>>(() => Promise.resolve(null));
  store = createVoiceStore({ ai: voice.ai, timers: clock, decodeEncoded, maxLines: 3 });
});

describe('voice store', () => {
  it('streams the parts to listeners and ends with no error', async () => {
    const job = store.get('hello');
    const parts: number[] = [];
    const ends: unknown[] = [];
    job.subscribe({ part: (a) => { parts.push(a.channels[0]?.length ?? 0); }, end: (e) => { ends.push(e); } });
    expect(job.status).toBe('loading');

    await clock.advanceAsync(100);
    expect(parts).toEqual([1200]);
    await clock.advanceAsync(100);
    expect(parts).toEqual([1200, 1200]);
    expect(ends).toEqual([null]);
    expect(job.status).toBe('done');
    expect(job.parts).toHaveLength(2);
    expect(store.has('hello')).toBe(true);
  });

  it('returns the running fetch for the same text, not a second one', async () => {
    const a = store.get('hello');
    await clock.advanceAsync(100);
    const b = store.get('hello');
    expect(b).toBe(a);
    expect(b.parts).toHaveLength(1);
    expect(voice.calls).toEqual(['hello']);
  });

  it('serves a finished line from the cache', async () => {
    store.get('hello');
    await clock.advanceAsync(200);
    const cached = store.get('hello');
    expect(cached.status).toBe('done');
    expect(cached.parts).toHaveLength(2);
    expect(voice.calls).toHaveLength(1);
    // Nothing more will come: subscribing is a no-op.
    cached.subscribe({ part: () => { throw new Error('unexpected'); }, end: () => { throw new Error('unexpected'); } })();
  });

  it('peek says where a line is without fetching it or counting as a use', async () => {
    expect(store.peek('hello')).toBeNull();
    expect(voice.calls).toEqual([]);
    store.get('hello');
    expect(store.peek('hello')).toBe('loading');
    await clock.advanceAsync(200);
    expect(store.peek('hello')).toBe('cached');

    // 'hello' stays the least recently used although it was peeked at.
    for (const text of ['b', 'c']) store.get(text);
    await clock.advanceAsync(200);
    store.peek('hello');
    store.get('d');
    await clock.advanceAsync(200);
    expect(store.peek('hello')).toBeNull();

    voice.scripts.set('broken', [{ afterMs: 50, error: voiceDown() }]);
    store.get('broken');
    await clock.advanceAsync(50);
    // Waiting for its one retry.
    expect(store.peek('broken')).toBe('loading');
    await clock.advanceAsync(RETRY_AFTER_MS + 50);
    expect(store.peek('broken')).toBeNull();
  });

  it('keeps the error of a cancelled request, so the caller can tell a stop from a failure; no retry', async () => {
    const cancelled = new AiAbortedError('speak');
    voice.scripts.set('cancelled', [{ afterMs: 50, chunk: pcmChunk(50) }, { afterMs: 50, error: cancelled }]);
    const job = store.get('cancelled');
    const ends: unknown[] = [];
    job.subscribe({ part: () => {}, end: (e) => { ends.push(e); } });
    await clock.advanceAsync(100);
    expect(ends).toEqual([cancelled]);
    expect(job.status).toBe('failed');
    expect(store.has('cancelled')).toBe(false);
    expect(voice.calls).toEqual(['cancelled']);
  });

  it('makes a request that failed before any audio once more, and plays that one', async () => {
    voice.scripts.set('busy', [{ afterMs: 50, error: voiceDown() }]);
    const job = store.get('busy');
    const parts: unknown[] = [];
    const ends: unknown[] = [];
    job.subscribe({ part: (a) => { parts.push(a); }, end: (e) => { ends.push(e); } });
    await clock.advanceAsync(50);
    expect(job.status).toBe('loading');
    expect(ends).toEqual([]);

    voice.scripts.delete('busy');
    await clock.advanceAsync(RETRY_AFTER_MS);
    expect(voice.calls).toEqual(['busy', 'busy']);
    await clock.advanceAsync(200);
    expect(parts).toHaveLength(2);
    expect(ends).toEqual([null]);
    expect(store.has('busy')).toBe(true);
  });

  it('fails the line when the retry fails too, with the second error', async () => {
    const first = voiceDown();
    voice.scripts.set('down', [{ afterMs: 50, error: first }]);
    const job = store.get('down');
    const ends: unknown[] = [];
    job.subscribe({ part: () => {}, end: (e) => { ends.push(e); } });
    await clock.advanceAsync(50);
    const second = voiceDown();
    voice.scripts.set('down', [{ afterMs: 50, error: second }]);
    await clock.advanceAsync(RETRY_AFTER_MS + 50);
    expect(voice.calls).toEqual(['down', 'down']);
    expect(ends).toEqual([second]);
    expect(job.status).toBe('failed');
    expect(clock.timerCount).toBe(0);
  });

  it('an unsubscribed listener hears nothing more, and the fetch still completes', async () => {
    const job = store.get('hello');
    const parts: unknown[] = [];
    const off = job.subscribe({ part: (a) => { parts.push(a); }, end: () => { parts.push('end'); } });
    await clock.advanceAsync(100);
    off();
    await clock.advanceAsync(100);
    expect(parts).toHaveLength(1);
    expect(store.has('hello')).toBe(true);
  });

  it('does not cache a line whose stream failed after its first audio, and reports the error without a retry', async () => {
    const down = voiceDown();
    voice.scripts.set('broken', [{ afterMs: 50, chunk: pcmChunk(50) }, { afterMs: 50, error: down }]);
    const job = store.get('broken');
    const ends: unknown[] = [];
    job.subscribe({ part: () => {}, end: (e) => { ends.push(e); } });
    await clock.advanceAsync(100);
    expect(ends).toEqual([down]);
    expect(job.status).toBe('failed');
    expect(store.has('broken')).toBe(false);

    store.get('broken');
    expect(voice.calls).toEqual(['broken', 'broken']);
  });

  it('fails a stream that had no audio, and one that throws when opened, each after its one retry', async () => {
    voice.scripts.set('empty', []);
    const empty = store.get('empty');
    await flushMicrotasks();
    expect(empty.status).toBe('loading');
    await clock.advanceAsync(RETRY_AFTER_MS);
    expect(empty.status).toBe('failed');

    voice.throwOnCall = voiceDown();
    const thrown = store.get('throws');
    await clock.advanceAsync(RETRY_AFTER_MS);
    expect(thrown.status).toBe('failed');
    expect(voice.calls).toEqual(['empty', 'empty', 'throws', 'throws']);
    expect(store.size).toBe(0);
  });

  it('gives up on a stream that stops sending, and aborts it', async () => {
    voice.scripts.set('stuck', [{ afterMs: 50, chunk: pcmChunk(50) }, { hang: true }]);
    const job = store.get('stuck');
    const ends: unknown[] = [];
    job.subscribe({ part: () => {}, end: (e) => { ends.push(e); } });
    await clock.advanceAsync(10_000);
    expect(ends).toHaveLength(0);
    expect(voice.signals[0]?.aborted).toBe(false);

    await clock.advanceAsync(50);
    expect(ends).toHaveLength(1);
    expect(ends[0]).toBeInstanceOf(Error);
    expect(job.status).toBe('failed');
    expect(voice.signals[0]?.aborted).toBe(true);
    expect(clock.timerCount).toBe(0);
  });

  it('drops the least recently used line beyond the line limit', async () => {
    for (const text of ['a', 'b', 'c']) store.get(text);
    await clock.advanceAsync(200);
    store.get('a'); // touch
    store.get('d');
    await clock.advanceAsync(200);
    expect(store.size).toBe(3);
    expect(store.has('a')).toBe(true);
    expect(store.has('b')).toBe(false);
    expect(store.has('c')).toBe(true);
    expect(store.has('d')).toBe(true);
  });

  it('stays under the byte limit and never caches a line that is larger than it', async () => {
    // One 50 ms chunk at 24 kHz is 1200 samples = 4800 bytes as Float32; a line has two.
    const small = createVoiceStore({ ai: voice.ai, timers: clock, decodeEncoded, maxBytes: 20_000 });
    for (const text of ['a', 'b', 'c']) small.get(text);
    await clock.advanceAsync(200);
    expect(small.size).toBe(2);
    expect(small.has('a')).toBe(false);

    const tiny = createVoiceStore({ ai: voice.ai, timers: clock, decodeEncoded, maxBytes: 5000 });
    tiny.get('too big');
    await clock.advanceAsync(200);
    expect(tiny.size).toBe(0);
  });

  it('asks the browser to decode compressed chunks and skips the ones it cannot decode', async () => {
    const mp3 = { data: new Uint8Array([0xff, 0xfb, 0x90, 0x00]).buffer, mimeType: 'audio/mpeg' };
    voice.scripts.set('mp3', [{ afterMs: 10, chunk: mp3 }, { afterMs: 10, chunk: mp3 }]);
    decodeEncoded
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ sampleRate: 48_000, channels: [new Float32Array(480)] });
    const job = store.get('mp3');
    await clock.advanceAsync(20);
    expect(decodeEncoded).toHaveBeenCalledTimes(2);
    expect(job.status).toBe('done');
    expect(job.parts).toHaveLength(1);
  });

  it('a listener that throws does not break the fetch for the others', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const job = store.get('hello');
    const heard: string[] = [];
    job.subscribe({ part: () => { throw new Error('bad listener'); }, end: () => { throw new Error('bad listener'); } });
    job.subscribe({ part: () => { heard.push('part'); }, end: () => { heard.push('end'); } });
    await clock.advanceAsync(200);
    expect(heard).toEqual(['part', 'part', 'end']);
    expect(job.status).toBe('done');
  });
});
