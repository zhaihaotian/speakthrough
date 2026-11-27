// The Whisper engine's client: the one fixed address, asked from any page as a CORS request to a
// loopback address, no cached state, and Readiness.speechServer(). A fake server behind an injected fetch.

import { describe, expect, it } from 'vitest';
import { LOCAL_SPEECH_SERVER } from '@/contracts';
import { ModelError } from './port';
import { createReadinessWith } from './readiness';
import { HEALTH_TIMEOUT_MS, createSpeechServer } from './speechServer';
import type { SpeechServer } from './speechServer';
import { FakePort, ManualTimers, NEVER, settle, testWorld } from './testing';
import { FakeLanguageModel, clip } from './testingDevice';
import { FakeSpeechServer, queryOf, said } from './testingServer';

function rig(prepare?: (fake: FakeSpeechServer) => void) {
  const fake = new FakeSpeechServer();
  prepare?.(fake);
  const timers = new ManualTimers();
  const server = createSpeechServer({ fetch: fake.fetch }, timers);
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

describe('the Whisper server, from any page', () => {
  it('asks nothing until a caller does: no probe at creation', async () => {
    const { fake } = rig();
    await settle();
    expect(fake.calls).toEqual([]);
  });

  it('/health is a CORS request to the loopback address space, never cached', async () => {
    const { fake, server } = rig();
    expect(await server.health()).toEqual({ model: 'large-v3-turbo', device: 'cuda' });
    expect(await server.health()).toEqual({ model: 'large-v3-turbo', device: 'cuda' });
    expect(fake.healthCalls).toHaveLength(2);
    expect(fake.healthCalls[0]).toMatchObject({
      url: `${LOCAL_SPEECH_SERVER}/health`, method: 'GET', mode: 'cors', targetAddressSpace: 'loopback', cache: 'no-store',
    });
  });

  it('/health that fails, says not ready, or does not answer in 1.5 s is null', async () => {
    const down = rig((f) => { f.health = () => new TypeError('Failed to fetch'); });
    expect(await down.server.health()).toBeNull();
    const busy = rig((f) => { f.health = () => ({ body: { model: 'large-v3-turbo', ready: false } }); });
    expect(await busy.server.health()).toBeNull();
    const slow = rig((f) => { f.health = () => NEVER; });
    const probe = slow.server.health();
    await slow.timers.advance(HEALTH_TIMEOUT_MS);
    expect(await probe).toBeNull();
    expect(slow.timers.pending).toBe(0);
  });

  it('transcribe posts the WAV to LOCAL_SPEECH_SERVER/transcribe with lang and prompt', async () => {
    const { fake, server } = rig();
    fake.transcribe = () => said('So dp of i is the fewest coins.');
    const audio = clip();
    const got = await server.transcribe(audio, { lang: 'auto', prompt: 'A Python coding interview. Coin Change.', timeoutMs: 1000, signal: new AbortController().signal });
    expect(got).toEqual({ text: 'So dp of i is the fewest coins.', language: 'en', model: 'large-v3-turbo' });
    const call = fake.transcribeCalls[0];
    expect(call).toMatchObject({ method: 'POST', mode: 'cors', targetAddressSpace: 'loopback', body: audio, headers: { 'content-type': 'audio/wav' } });
    expect(queryOf(call)).toEqual({ lang: 'auto', prompt: 'A Python coding interview. Coin Change.' });
  });

  it('every failure is the caller\'s: network, http, bad output, timeout, abort; the next call asks again', async () => {
    const { fake, server, timers } = rig();
    fake.transcribe = () => new TypeError('Failed to fetch');
    expect((await failure(ask(server))).kind).toBe('network');
    fake.transcribe = () => ({ status: 500, body: { error: 'CUDA out of memory' } });
    expect(await failure(ask(server))).toMatchObject({ kind: 'http', status: 500 });
    fake.transcribe = () => ({ body: { language: 'en' } });
    expect((await failure(ask(server))).kind).toBe('bad_output');

    fake.transcribe = () => NEVER;
    const controller = new AbortController();
    const stopped = failure(ask(server, controller.signal));
    controller.abort();
    expect((await stopped).kind).toBe('aborted');
    const slow = failure(ask(server));
    await timers.advance(1000);
    expect((await slow).kind).toBe('timeout');
    expect(fake.aborted).toHaveLength(2);

    fake.transcribe = () => said('Okay.');
    expect((await ask(server)).text).toBe('Okay.');
    expect(fake.transcribeCalls).toHaveLength(6);
    expect(fake.healthCalls).toHaveLength(0);
    expect(timers.pending).toBe(0);
  });

  it('without fetch: health is null and transcribe is unavailable', async () => {
    const server = createSpeechServer({ fetch: null }, new ManualTimers());
    expect(await server.health()).toBeNull();
    expect((await failure(ask(server))).kind).toBe('unavailable');
  });
});

describe('Readiness.speechServer()', () => {
  it('answers the model and the device when /health does; null without a server', async () => {
    const world = testWorld();
    const port = new FakePort();
    const { server, timers, fake } = rig();
    const readiness = createReadinessWith(world.deps, port, timers, new FakeLanguageModel(), server);
    expect(await readiness.speechServer()).toEqual({ model: 'large-v3-turbo', device: 'cuda' });
    fake.health = () => ({ status: 503, body: {} });
    expect(await readiness.speechServer()).toBeNull();
    expect(await createReadinessWith(world.deps, port, timers, new FakeLanguageModel()).speechServer()).toBeNull();
  });
});
