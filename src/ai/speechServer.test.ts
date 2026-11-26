// Wave 12b, H2: the local speech server's cached state, the one fixed address, the hosts it may be
// asked from, and Readiness.speechServer(). A fake server behind an injected fetch.

import { describe, expect, it } from 'vitest';
import { LOCAL_SPEECH_SERVER } from '@/contracts';
import { ModelError } from './port';
import { createReadinessWith } from './readiness';
import { HEALTH_TIMEOUT_MS, REPROBE_MS, createSpeechServer } from './speechServer';
import type { SpeechServer } from './speechServer';
import { FakePort, ManualTimers, NEVER, settle, testWorld } from './testing';
import { FakeLanguageModel, clip } from './testingDevice';
import { FakeSpeechServer, queryOf, said } from './testingServer';

function rig(hostname = '127.0.0.1', prepare?: (fake: FakeSpeechServer) => void) {
  const fake = new FakeSpeechServer();
  prepare?.(fake);
  const timers = new ManualTimers();
  const server = createSpeechServer({ fetch: fake.fetch, hostname }, timers);
  return { fake, timers, server };
}

async function failure(promise: Promise<unknown>): Promise<ModelError> {
  try {
    await promise;
  } catch (err) {
    if (err instanceof ModelError) return err;
    throw err;
  }
  throw new Error('expected a failure');
}

const ask = (server: SpeechServer, signal = new AbortController().signal) =>
  server.transcribe(clip(), { lang: 'en', prompt: 'A Python coding interview.', timeoutMs: 1000, signal });

describe('H2: where the server may be asked, and at which address', () => {
  it.each(['127.0.0.1', 'localhost', '[::1]'])('on %s: one /health probe at creation, at LOCAL_SPEECH_SERVER', async (host) => {
    const { fake, server } = rig(host);
    await settle();
    expect(fake.calls.map((c) => c.url)).toEqual([`${LOCAL_SPEECH_SERVER}/health`]);
    expect(server.allowed).toBe(true);
    expect(server.isUp()).toBe(true);
  });

  it.each(['speakthrough.web.app', 'example.com', '', '192.168.1.5'])('on "%s": never asked, not even /health', async (host) => {
    const { fake, server } = rig(host);
    await settle();
    expect(server.allowed).toBe(false);
    expect(server.isUp()).toBe(false);
    expect(await server.health()).toBeNull();
    expect((await failure(ask(server))).kind).toBe('unavailable');
    expect(fake.calls).toEqual([]);
  });

  it('without fetch: never asked', async () => {
    const timers = new ManualTimers();
    const server = createSpeechServer({ fetch: null, hostname: '127.0.0.1' }, timers);
    expect(server.allowed).toBe(false);
    expect(await server.health()).toBeNull();
  });

  it('transcribe posts the WAV to LOCAL_SPEECH_SERVER/transcribe with lang and prompt', async () => {
    const { fake, server } = rig();
    fake.transcribe = () => said('So dp of i is the fewest coins.');
    await settle();
    const audio = clip();
    const got = await server.transcribe(audio, { lang: 'zh', prompt: 'A Python coding interview. Coin Change.', timeoutMs: 1000, signal: new AbortController().signal });
    expect(got).toEqual({ text: 'So dp of i is the fewest coins.', language: 'en', model: 'large-v3-turbo' });
    const call = fake.transcribeCalls[0];
    expect(call?.url.startsWith(`${LOCAL_SPEECH_SERVER}/transcribe?`)).toBe(true);
    expect(call).toMatchObject({ method: 'POST', body: audio, headers: { 'content-type': 'audio/wav' } });
    expect(queryOf(call)).toEqual({ lang: 'zh', prompt: 'A Python coding interview. Coin Change.' });
  });
});

describe('H2: the cached state', () => {
  it('a /health that does not answer in 1.5 s is "down"; no call waits on it', async () => {
    const { server, timers } = rig('127.0.0.1', (fake) => { fake.health = () => NEVER; });
    // The creation probe is still out: a second caller shares it.
    const probe = server.health();
    expect(server.isUp()).toBe(false);
    await timers.advance(HEALTH_TIMEOUT_MS);
    expect(await probe).toBeNull();
    expect(server.isUp()).toBe(false);
    expect(timers.pending).toBe(0);
  });

  it('a failure marks it down; it is probed again at most once per 30 s, then used again', async () => {
    const { fake, server, timers } = rig();
    await settle();
    fake.transcribe = () => new TypeError('Failed to fetch');
    expect((await failure(ask(server))).kind).toBe('network');
    expect(server.isUp()).toBe(false);
    await timers.advance(REPROBE_MS - 1);
    for (let i = 0; i < 5; i += 1) expect(server.isUp()).toBe(false);
    expect(fake.healthCalls).toHaveLength(1);
    await timers.advance(1);
    // Many calls after the 30 s: one probe.
    expect(server.isUp()).toBe(false);
    expect(server.isUp()).toBe(false);
    await settle();
    expect(fake.healthCalls).toHaveLength(2);
    expect(server.isUp()).toBe(true);
  });

  it('a server still down at the re-probe waits another 30 s', async () => {
    const { fake, server, timers } = rig('127.0.0.1', (f) => { f.health = () => new TypeError('Failed to fetch'); });
    await settle();
    expect(server.isUp()).toBe(false);
    await timers.advance(REPROBE_MS);
    server.isUp();
    await settle();
    expect(fake.healthCalls).toHaveLength(2);
    await timers.advance(REPROBE_MS - 1);
    server.isUp();
    await settle();
    expect(fake.healthCalls).toHaveLength(2);
  });

  it('a timeout and a 5xx mark it down; a 4xx (this clip) and the caller\'s abort do not', async () => {
    const { fake, server, timers } = rig();
    await settle();
    fake.transcribe = () => ({ status: 400, body: { error: 'bad audio size 40' } });
    const bad = await failure(ask(server));
    expect(bad).toMatchObject({ kind: 'http', status: 400 });
    expect(server.isUp()).toBe(true);

    fake.transcribe = () => NEVER;
    const controller = new AbortController();
    const stopped = failure(ask(server, controller.signal));
    controller.abort();
    expect((await stopped).kind).toBe('aborted');
    expect(fake.aborted).toHaveLength(1);
    expect(server.isUp()).toBe(true);

    const slow = failure(ask(server));
    await timers.advance(1000);
    expect((await slow).kind).toBe('timeout');
    expect(fake.aborted).toHaveLength(2);
    expect(server.isUp()).toBe(false);

    const again = rig();
    await settle();
    again.fake.transcribe = () => ({ status: 500, body: { error: 'CUDA out of memory' } });
    expect((await failure(ask(again.server))).kind).toBe('http');
    expect(again.server.isUp()).toBe(false);
    expect(timers.pending).toBe(0);
  });
});

describe('H2: Readiness.speechServer()', () => {
  it('answers the model (and the device) when /health does; null without a server or on another host', async () => {
    const world = testWorld();
    const port = new FakePort();
    const { server, timers, fake } = rig();
    const readiness = createReadinessWith(world.deps, port, timers, new FakeLanguageModel(), server);
    expect(await readiness.speechServer?.()).toEqual({ model: 'large-v3-turbo', device: 'cuda' });
    fake.health = () => ({ status: 503, body: {} });
    expect(await readiness.speechServer?.()).toBeNull();

    expect(await createReadinessWith(world.deps, port, timers, new FakeLanguageModel()).speechServer?.()).toBeNull();
    const elsewhere = rig('speakthrough.web.app');
    expect(await createReadinessWith(world.deps, port, timers, new FakeLanguageModel(), elsewhere.server).speechServer?.()).toBeNull();
    expect(elsewhere.fake.calls).toEqual([]);
  });
});
