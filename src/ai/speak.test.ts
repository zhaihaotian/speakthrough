import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AiAbortedError, AiUnavailableError, DEFAULT_ROUTING } from '@/contracts';
import type { AiClient, SpeechChunk } from '@/contracts';
import { createClient } from './client';
import { ModelError } from './port';
import type { TtsChunk, TtsRequest } from './port';
import { FakePort, ManualTimers, NEVER, testWorld } from './testing';
import type { TestWorld } from './testing';

const PCM = 'audio/L16;codec=pcm;rate=24000';
const bytes = (...values: number[]): ArrayBuffer => new Uint8Array(values).buffer;
const chunk = (...values: number[]): TtsChunk => ({ data: bytes(...values), mimeType: PCM, source: 'cloud' });

let world: TestWorld;
let port: FakePort;
let timers: ManualTimers;
let client: AiClient;

let warnings: string[];

beforeEach(() => {
  world = testWorld();
  port = new FakePort();
  timers = new ManualTimers();
  client = createClient(world.deps, port, timers);
  warnings = [];
  vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => { warnings.push(args.map(String).join(' ')); });
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function collect(stream: AsyncIterable<SpeechChunk>): Promise<SpeechChunk[]> {
  const out: SpeechChunk[] = [];
  for await (const c of stream) out.push(c);
  return out;
}

describe('speakStream', () => {
  it('yields chunks as they arrive, and records nothing (the Speaker records what it plays)', async () => {
    port.tts = async function* () {
      await new Promise<void>((resolve) => { timers.setTimer(resolve, 700); });
      yield chunk(1, 2);
      await new Promise<void>((resolve) => { timers.setTimer(resolve, 300); });
      yield chunk(3, 4);
    };
    const pending = collect(client.speakStream('Sounds good. Go ahead and code it.'));
    await timers.advance(1000);
    const chunks = await pending;
    expect(chunks).toEqual([{ data: bytes(1, 2), mimeType: PCM }, { data: bytes(3, 4), mimeType: PCM }]);
    expect(port.ttsRequests[0]).toMatchObject({ model: DEFAULT_ROUTING.ttsModel, voice: DEFAULT_ROUTING.ttsVoice, timeoutMs: DEFAULT_ROUTING.cloudTimeoutMs });
    // Exactly the line: the voice model reads every word it is sent, a direction included.
    expect(port.ttsRequests[0]?.text).toBe('Sounds good. Go ahead and code it.');
    expect(world.meter.records).toEqual([]);
    expect(timers.pending).toBe(0);
  });

  it('passes a single chunk through when the model does not stream', async () => {
    port.tts = async function* () { yield { data: bytes(9, 9, 9), mimeType: 'audio/wav', source: 'cloud' as const }; };
    expect(await collect(client.speakStream('Hi.'))).toEqual([{ data: bytes(9, 9, 9), mimeType: 'audio/wav' }]);
  });

  it('throws AiUnavailableError when offline, without calling the voice model', async () => {
    world.state.online = false;
    await expect(collect(client.speakStream('Hi.'))).rejects.toBeInstanceOf(AiUnavailableError);
    expect(port.ttsRequests).toHaveLength(0);
    expect(world.meter.records).toEqual([]);
  });

  it('throws AiUnavailableError when the voice model fails, before or between chunks', async () => {
    port.tts = () => { throw new ModelError('http', 'quota', 429); };
    await expect(collect(client.speakStream('Hi.'))).rejects.toBeInstanceOf(AiUnavailableError);
    port.tts = async function* () { yield chunk(1); throw new ModelError('network', 'connection lost'); };
    await expect(collect(client.speakStream('Hi.'))).rejects.toBeInstanceOf(AiUnavailableError);
    expect(world.meter.records).toEqual([]);
    // One line per failure, with the model and a short reason; never the line itself.
    expect(warnings).toEqual([`[ai] speak ${DEFAULT_ROUTING.ttsModel} 429 rate limited`, `[ai] speak ${DEFAULT_ROUTING.ttsModel} network could not be reached`]);
  });

  it('skips a voice model that ran out of daily quota, for the rest of the page session', async () => {
    port.tts = () => { throw new ModelError('http', 'Generate content requests per day limit exceeded on Free Tier, limit: 20', 429); };
    await expect(collect(client.speakStream('Hi.'))).rejects.toBeInstanceOf(AiUnavailableError);
    const error: unknown = await collect(client.speakStream('Hello again.')).catch((err: unknown) => err);
    expect(error).toBeInstanceOf(AiUnavailableError);
    expect((error as Error).message).toMatch(/daily limit/);
    expect(port.ttsRequests).toHaveLength(1);
  });

  it('throws when the model returns no audio at all', async () => {
    port.tts = async function* () { /* nothing */ };
    await expect(collect(client.speakStream('Hi.'))).rejects.toThrow(/empty or blocked/);
  });

  it('throws for empty text and for a device-only call', async () => {
    await expect(collect(client.speakStream('   '))).rejects.toBeInstanceOf(AiUnavailableError);
    await expect(collect(client.speakStream('Hi.', { deviceOnly: true }))).rejects.toBeInstanceOf(AiUnavailableError);
    expect(port.ttsRequests).toHaveLength(0);
  });

  it('gives up when the stream stalls, and aborts the request', async () => {
    let request: TtsRequest | undefined;
    port.tts = (req) => {
      request = req;
      return (async function* () { yield chunk(1); await NEVER; })();
    };
    const pending = collect(client.speakStream('Hi.')).catch((err: unknown) => err);
    await timers.advance(DEFAULT_ROUTING.cloudTimeoutMs);
    expect(await pending).toBeInstanceOf(AiUnavailableError);
    expect(request?.signal.aborted).toBe(true);
    expect(timers.pending).toBe(0);
  });

  it('stops the request when the listener stops early', async () => {
    let request: TtsRequest | undefined;
    let closed = false;
    port.tts = (req) => {
      request = req;
      return (async function* () {
        try { yield chunk(1); yield chunk(2); yield chunk(3); } finally { closed = true; }
      })();
    };
    for await (const c of client.speakStream('A long line.')) {
      expect(c.data.byteLength).toBe(1);
      break;
    }
    await timers.advance(0);
    expect(request?.signal.aborted).toBe(true);
    expect(closed).toBe(true);
    expect(world.meter.records).toEqual([]);
    expect(timers.pending).toBe(0);
  });

  it('a line cancelled after audio started ends with AiAbortedError, not a failure', async () => {
    port.tts = () => (async function* (): AsyncGenerator<TtsChunk> { yield chunk(1); await NEVER; })();
    const controller = new AbortController();
    const heard: SpeechChunk[] = [];
    const pending = (async () => { for await (const c of client.speakStream('A long line.', { signal: controller.signal })) heard.push(c); })().catch((err: unknown) => err);
    await timers.advance(100);
    controller.abort();
    expect(await pending).toBeInstanceOf(AiAbortedError);
    expect(heard).toHaveLength(1);
    expect(world.meter.records).toEqual([]);
    expect(warnings).toEqual([]);
    expect(timers.pending).toBe(0);
  });

  it('ends with AiAbortedError when the caller cancels while waiting for audio, and stops the request', async () => {
    let request: TtsRequest | undefined;
    port.tts = (req) => { request = req; return (async function* (): AsyncGenerator<TtsChunk> { await NEVER; })(); };
    const controller = new AbortController();
    const pending = collect(client.speakStream('Hi.', { signal: controller.signal })).catch((err: unknown) => err);
    await timers.advance(50);
    controller.abort();
    expect(await pending).toBeInstanceOf(AiAbortedError);
    expect(request?.signal.aborted).toBe(true);
    expect(world.meter.records).toEqual([]);
    expect(warnings).toEqual([]);
    expect(timers.pending).toBe(0);
  });

  it('ends with AiAbortedError, without a request, when the signal is already aborted', async () => {
    port.tts = async function* () { yield chunk(1); };
    const controller = new AbortController();
    controller.abort();
    await expect(collect(client.speakStream('Hi.', { signal: controller.signal }))).rejects.toBeInstanceOf(AiAbortedError);
    expect(port.ttsRequests).toHaveLength(0);
  });
});

describe("run('speak')", () => {
  it('joins the chunks into one buffer and records the total time', async () => {
    port.tts = async function* () {
      yield chunk(1, 2);
      await new Promise<void>((resolve) => { timers.setTimer(resolve, 400); });
      yield chunk(3);
    };
    const pending = client.run('speak', { text: 'Thanks. Your report is ready.' });
    await timers.advance(400);
    const result = await pending;
    expect([...new Uint8Array(result.value.audio)]).toEqual([1, 2, 3]);
    expect(result).toMatchObject({ source: 'cloud', task: 'speak', model: DEFAULT_ROUTING.ttsModel, latencyMs: 400, value: { mimeType: PCM } });
    expect(world.meter.records).toHaveLength(1);
  });

  it('sends only the words to speak, at any rate: a direction such as "Say calmly:" would be read aloud', async () => {
    port.tts = async function* () { yield chunk(1); };
    await client.run('speak', { text: '  One more time.  ', rate: 0.8 });
    await client.run('speak', { text: 'One more time.' });
    expect(port.ttsRequests[0]?.text).toBe('One more time.');
    expect(port.ttsRequests[1]?.text).toBe('One more time.');
  });

  it('rejects with AiUnavailableError offline, and records the failed call', async () => {
    world.state.online = false;
    await expect(client.run('speak', { text: 'Hi.' })).rejects.toBeInstanceOf(AiUnavailableError);
    expect(world.meter.records).toEqual([expect.objectContaining({ task: 'speak', ok: false })]);
  });
});
