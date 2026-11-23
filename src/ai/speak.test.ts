import { beforeEach, describe, expect, it } from 'vitest';
import { AiUnavailableError, DEFAULT_ROUTING } from '@/contracts';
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

beforeEach(() => {
  world = testWorld();
  port = new FakePort();
  timers = new ManualTimers();
  client = createClient(world.deps, port, timers);
});

async function collect(stream: AsyncIterable<SpeechChunk>): Promise<SpeechChunk[]> {
  const out: SpeechChunk[] = [];
  for await (const c of stream) out.push(c);
  return out;
}

describe('speakStream', () => {
  it('yields chunks as they arrive and records time to first audio', async () => {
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
    expect(port.ttsRequests[0]?.text).toContain('Sounds good. Go ahead and code it.');
    expect(world.meter.records).toEqual([{ t: 0, task: 'speak', source: 'cloud', latencyMs: 700, model: DEFAULT_ROUTING.ttsModel, ok: true }]);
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
    expect(world.meter.records).toEqual([expect.objectContaining({ task: 'speak', ok: false })]);
  });

  it('throws AiUnavailableError when the voice model fails, before or between chunks', async () => {
    port.tts = () => { throw new ModelError('http', 'quota', 429); };
    await expect(collect(client.speakStream('Hi.'))).rejects.toBeInstanceOf(AiUnavailableError);
    port.tts = async function* () { yield chunk(1); throw new ModelError('network', 'connection lost'); };
    await expect(collect(client.speakStream('Hi.'))).rejects.toBeInstanceOf(AiUnavailableError);
    expect(world.meter.records.map((r) => r.ok)).toEqual([false, false]);
  });

  it('throws when the model returns no audio at all', async () => {
    port.tts = async function* () { /* nothing */ };
    await expect(collect(client.speakStream('Hi.'))).rejects.toThrow(/no audio/);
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

  it('stops the request when the listener stops early, and records the call as ok', async () => {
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
    expect(world.meter.records).toEqual([expect.objectContaining({ task: 'speak', ok: true })]);
    expect(timers.pending).toBe(0);
  });

  it('a line cancelled after audio started is not recorded as a failed call', async () => {
    port.tts = () => (async function* (): AsyncGenerator<TtsChunk> { yield chunk(1); await NEVER; })();
    const controller = new AbortController();
    const heard: SpeechChunk[] = [];
    const pending = (async () => { for await (const c of client.speakStream('A long line.', { signal: controller.signal })) heard.push(c); })().catch((err: unknown) => err);
    await timers.advance(100);
    controller.abort();
    expect(await pending).toBeInstanceOf(AiUnavailableError);
    expect(heard).toHaveLength(1);
    expect(world.meter.records).toEqual([expect.objectContaining({ task: 'speak', source: 'cloud', ok: true })]);
    expect(timers.pending).toBe(0);
  });

  it('ends with AiUnavailableError when the caller cancels while waiting for audio', async () => {
    port.tts = () => (async function* (): AsyncGenerator<TtsChunk> { await NEVER; })();
    const controller = new AbortController();
    const pending = collect(client.speakStream('Hi.', { signal: controller.signal })).catch((err: unknown) => err);
    await timers.advance(50);
    controller.abort();
    expect(await pending).toBeInstanceOf(AiUnavailableError);
    expect(world.meter.records).toEqual([expect.objectContaining({ task: 'speak', ok: false })]);
    expect(timers.pending).toBe(0);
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

  it('asks for a slower delivery when rate is below 1', async () => {
    port.tts = async function* () { yield chunk(1); };
    await client.run('speak', { text: 'One more time.', rate: 0.8 });
    await client.run('speak', { text: 'One more time.' });
    expect(port.ttsRequests[0]?.text).toMatch(/slowly/i);
    expect(port.ttsRequests[1]?.text).not.toMatch(/slowly/i);
  });

  it('rejects with AiUnavailableError offline', async () => {
    world.state.online = false;
    await expect(client.run('speak', { text: 'Hi.' })).rejects.toBeInstanceOf(AiUnavailableError);
  });
});
