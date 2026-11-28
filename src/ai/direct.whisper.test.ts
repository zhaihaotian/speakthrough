// hearTurn on the Whisper engine (the local speech server, a fake behind an injected fetch): the
// server's text, lang 'en' for a turn and 'auto' for the Chinese hold, every failure a miss of
// Whisper itself, and Gemini Nano never asked.

import { describe, expect, it } from 'vitest';
import { AiAbortedError, DEFAULT_ROUTING, LOCAL_SPEECH_SERVER } from '@/contracts';
import { createClient } from './client';
import { createSpeechServer } from './speechServer';
import { WHISPER_PROMPT_LEAD, whisperPrompt } from './tasks/hearTurn';
import { FakePort, ManualTimers, NEVER, testWorld } from './testing';
import { FakeLanguageModel } from './testingDevice';
import { HEARING_NOTES, HEAR_IN as NANO_IN, missOf } from './testingDirect';
import type { HearIn } from './testingDirect';
import { FakeSpeechServer, queryOf, said } from './testingServer';

const DEADLINE = DEFAULT_ROUTING.hearing.deadlineMs;
const HEAR_IN: HearIn = { ...NANO_IN, engine: 'whisper' };
const ENGLISH = 'So dp of i is the fewest coins that add up to exactly i.';

function rig() {
  const world = testWorld();
  const port = new FakePort();
  const timers = new ManualTimers();
  const lm = new FakeLanguageModel();
  lm.answer = () => ENGLISH;
  const fake = new FakeSpeechServer();
  const server = createSpeechServer({ fetch: fake.fetch }, timers);
  const client = createClient(world.deps, port, timers, lm, server);
  return { world, port, timers, lm, fake, client };
}

describe('hearTurn on Whisper', () => {
  it('English: the server\'s text, engine whisper, source on_device; Gemini Nano is not asked', async () => {
    const { client, fake, lm, world } = rig();
    fake.transcribe = () => said(` "${ENGLISH}" `);
    const result = await client.run('hearTurn', HEAR_IN);
    expect(result).toMatchObject({ source: 'on_device', task: 'hearTurn', value: { text: ENGLISH, lang: 'en', original: null, engine: 'whisper' } });
    expect(lm.prompts).toEqual([]);
    expect(fake.transcribeCalls[0]?.body).toBe(HEAR_IN.audio);
    expect(queryOf(fake.transcribeCalls[0]).lang).toBe('en');
    expect(world.meter.records).toEqual([expect.objectContaining({ task: 'hearTurn', source: 'on_device', ok: true })]);
  });

  it('the prompt: the lead sentence, the problem title and the vocabulary, at most 500 characters', async () => {
    const { client, fake } = rig();
    fake.transcribe = () => said(ENGLISH);
    await client.prepareInterview?.(HEARING_NOTES);
    await client.run('hearTurn', HEAR_IN);
    expect(queryOf(fake.transcribeCalls[0]).prompt).toBe(`${WHISPER_PROMPT_LEAD} ${HEARING_NOTES.title}. coins, amount, dp of i.`);
    const many = Array.from({ length: 80 }, (_, i) => `identifier_number_${i}`);
    const long = whisperPrompt('Coin Change', many);
    expect(long.length).toBeLessThanOrEqual(500);
    expect(long.startsWith(`${WHISPER_PROMPT_LEAD} Coin Change. identifier_number_0, `)).toBe(true);
    expect(long.endsWith('.')).toBe(true);
    expect(whisperPrompt(null, Array.from({ length: 50 }, (_, i) => `w${i}`)).split(', ')).toHaveLength(40);
  });

  it('the Chinese hold: lang=auto; the Chinese comes back as written, and Nano is not asked for a meaning', async () => {
    const { client, fake, lm } = rig();
    fake.transcribe = () => said('我想先枚举所有的组合', 'zh');
    const result = await client.run('hearTurn', { ...HEAR_IN, purpose: 'zhHold' });
    expect(queryOf(fake.transcribeCalls[0]).lang).toBe('auto');
    expect(result.value).toEqual({ text: '我想先枚举所有的组合', lang: 'zh', original: '我想先枚举所有的组合', engine: 'whisper' });
    expect(lm.prompts).toEqual([]);
  });

  it.each([
    ['an error', () => ({ status: 500, body: { error: 'CUDA out of memory' } }), 'error'],
    ['no connection', () => new TypeError('Failed to fetch'), 'offline'],
    ['a reply without text', () => ({ status: 200, body: { language: 'en' } }), 'badOutput'],
    ['a runaway', () => said(Array.from({ length: 40 }, () => 'word').join(' ')), 'badOutput'],
  ] as const)('%s is a miss of Whisper (%s); Gemini Nano is never asked instead', async (_what, reply, reason) => {
    const { client, fake, lm } = rig();
    fake.transcribe = reply;
    expect(await missOf(client.run('hearTurn', HEAR_IN))).toMatchObject({ engine: 'whisper', reason });
    expect(lm.prompts).toEqual([]);
  });

  it("silence comes back as no words; a short turn is kept exactly as said", async () => {
    const { client, fake } = rig();
    fake.transcribe = () => said('');
    expect((await client.run('hearTurn', HEAR_IN)).value).toEqual({ text: '', lang: 'en', original: null, engine: 'whisper' });
    fake.transcribe = () => said('Thank you.');
    expect((await client.run('hearTurn', HEAR_IN)).value.text).toBe('Thank you.');
  });

  it('a server that hangs is cut at the hearing deadline: a timeout miss', async () => {
    const { client, fake, lm, timers } = rig();
    fake.transcribe = () => NEVER;
    const pending = missOf(client.run('hearTurn', HEAR_IN));
    await timers.advance(DEADLINE);
    expect(await pending).toMatchObject({ engine: 'whisper', reason: 'timeout' });
    expect(fake.aborted).toHaveLength(1);
    expect(lm.prompts).toEqual([]);
    expect(timers.pending).toBe(0);
  });

  it('every call asks the server again: a failure is not remembered', async () => {
    const { client, fake } = rig();
    fake.transcribe = () => new TypeError('Failed to fetch');
    await missOf(client.run('hearTurn', HEAR_IN));
    fake.transcribe = () => said(ENGLISH);
    expect((await client.run('hearTurn', HEAR_IN)).value.engine).toBe('whisper');
    expect(fake.transcribeCalls).toHaveLength(2);
    expect(fake.healthCalls).toEqual([]);
  });

  it('a speculative call aborted before it answered is dropped and recorded as discarded', async () => {
    const { client, fake, world } = rig();
    fake.transcribe = () => NEVER;
    const controller = new AbortController();
    const pending = client.run('hearTurn', HEAR_IN, { speculative: true, signal: controller.signal });
    await new Promise((r) => { setImmediate(r); });
    expect(fake.transcribeCalls).toHaveLength(1);
    controller.abort();
    await expect(pending).rejects.toBeInstanceOf(AiAbortedError);
    expect(fake.aborted).toHaveLength(1);
    expect(world.meter.records).toEqual([expect.objectContaining({ task: 'hearTurn', source: 'on_device', ok: false, speculative: true, discarded: true })]);
  });

  it('the audio goes to LOCAL_SPEECH_SERVER only, never cloud Gemini', async () => {
    const { client, fake, port } = rig();
    fake.transcribe = () => said(ENGLISH);
    port.cloud = () => ENGLISH;
    expect((await client.run('hearTurn', HEAR_IN)).value.engine).toBe('whisper');
    expect(port.calls).toEqual([]);
    expect(fake.calls.every((c) => c.url.startsWith(`${LOCAL_SPEECH_SERVER}/`))).toBe(true);
  });
});

describe('hearTurn on Nano never asks Whisper', () => {
  it('a Nano call with the server up: only Nano', async () => {
    const { client, fake, lm } = rig();
    fake.transcribe = () => said('should not be used');
    expect((await client.run('hearTurn', NANO_IN)).value).toEqual({ text: ENGLISH, lang: 'en', original: null, engine: 'nano' });
    expect(fake.calls).toEqual([]);
    expect(lm.prompts).toHaveLength(1);
  });
});
