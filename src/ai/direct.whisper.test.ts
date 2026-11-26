// Wave 12b, H1: hearTurn goes to the local speech server (Whisper on this computer's GPU) first while
// it is known to be up; Gemini Nano exactly as before on any server failure, inside the same
// deadline; source stays 'on_device'; `engine` says which one heard. A fake server, no network.

import { describe, expect, it } from 'vitest';
import { AiAbortedError, DEFAULT_ROUTING, LOCAL_SPEECH_SERVER } from '@/contracts';
import { createClient } from './client';
import { SERVER_MAX_MS, serverBudget } from './directHear';
import { COIN_NOTES } from './evidence/brainMoments';
import { REPROBE_MS, createSpeechServer } from './speechServer';
import { MEANING_INSTRUCTION, TRANSCRIBE_INSTRUCTION, WHISPER_PROMPT_LEAD, whisperPrompt } from './tasks/hearTurn';
import { FakePort, ManualTimers, NEVER, settle, testWorld } from './testing';
import { FakeLanguageModel, hasAudio, promptText } from './testingDevice';
import { HEAR_IN, missOf } from './testingDirect';
import { FakeSpeechServer, queryOf, said } from './testingServer';

const DEADLINE = DEFAULT_ROUTING.hearing.deadlineMs;
const ENGLISH = 'So dp of i is the fewest coins that add up to exactly i.';

async function rig(opts: { hostname?: string; health?: boolean } = {}) {
  const world = testWorld();
  const port = new FakePort();
  const timers = new ManualTimers();
  const lm = new FakeLanguageModel();
  const fake = new FakeSpeechServer();
  if (opts.health === false) fake.health = () => new TypeError('Failed to fetch');
  const server = createSpeechServer({ fetch: fake.fetch, hostname: opts.hostname ?? '127.0.0.1' }, timers);
  const client = createClient(world.deps, port, timers, lm, server);
  await settle();
  return { world, port, timers, lm, fake, server, client };
}

describe('H1: the turn goes to the local server first', () => {
  it('English: the server\'s text, engine whisper, source on_device; Gemini Nano is not asked', async () => {
    const { client, fake, lm, world } = await rig();
    fake.transcribe = () => said(` "${ENGLISH}" `);
    const result = await client.run('hearTurn', HEAR_IN, { engines: ['device'] });
    expect(result).toMatchObject({ source: 'on_device', task: 'hearTurn', value: { text: ENGLISH, lang: 'en', original: null, engine: 'whisper' } });
    expect(lm.prompts).toEqual([]);
    expect(fake.transcribeCalls[0]?.body).toBe(HEAR_IN.audio);
    expect(queryOf(fake.transcribeCalls[0]).lang).toBe('en');
    // Telemetry: the server is this computer, like Gemini Nano.
    expect(world.meter.records).toEqual([expect.objectContaining({ task: 'hearTurn', source: 'on_device', ok: true })]);
    expect(world.meter.records[0]).not.toHaveProperty('model');
  });

  it('the prompt: the lead sentence, the problem title and the vocabulary, at most 500 characters', async () => {
    const { client, fake } = await rig();
    fake.transcribe = () => said(ENGLISH);
    await client.prepareInterview?.(COIN_NOTES);
    await client.run('hearTurn', HEAR_IN);
    expect(queryOf(fake.transcribeCalls[0]).prompt).toBe(`${WHISPER_PROMPT_LEAD} ${COIN_NOTES.title}. coins, amount, dp of i.`);
    const many = Array.from({ length: 80 }, (_, i) => `identifier_number_${i}`);
    const long = whisperPrompt('Coin Change', many);
    expect(long.length).toBeLessThanOrEqual(500);
    expect(long.startsWith(`${WHISPER_PROMPT_LEAD} Coin Change. identifier_number_0, `)).toBe(true);
    expect(long.endsWith('.')).toBe(true);
    expect(whisperPrompt(null, Array.from({ length: 50 }, (_, i) => `w${i}`)).split(', ')).toHaveLength(40);
  });

  it('the Chinese hold: lang=zh; Gemini Nano gives the English meaning of the same clip; original = the server\'s Chinese', async () => {
    const { client, fake, lm } = await rig();
    fake.transcribe = () => said('我想先枚举所有的组合', 'zh');
    lm.answer = () => 'I want to enumerate all the combinations first.';
    const result = await client.run('hearTurn', { ...HEAR_IN, purpose: 'zhHold' });
    expect(queryOf(fake.transcribeCalls[0]).lang).toBe('zh');
    expect(result.value).toEqual({ text: 'I want to enumerate all the combinations first.', lang: 'zh', original: '我想先枚举所有的组合', engine: 'whisper' });
    // Only the meaning prompt: the transcript came from the server.
    expect(lm.prompts.map(promptText)).toEqual([MEANING_INSTRUCTION]);
    expect(lm.prompts.every(hasAudio)).toBe(true);
  });

  it('Mandarin where Gemini Nano cannot take audio (or its meaning is unusable): text = original = the transcript', async () => {
    const { client, fake, lm } = await rig();
    fake.transcribe = () => said('这一行的语法是不是有问题', 'zh');
    lm.audio = 'unavailable';
    expect((await client.run('hearTurn', HEAR_IN)).value).toEqual({ text: '这一行的语法是不是有问题', lang: 'zh', original: '这一行的语法是不是有问题', engine: 'whisper' });

    const other = await rig();
    other.fake.transcribe = () => said('这一行的语法是不是有问题', 'zh');
    other.lm.answer = () => '这一行';
    expect((await other.client.run('hearTurn', HEAR_IN)).value).toMatchObject({ text: '这一行的语法是不是有问题', original: '这一行的语法是不是有问题', engine: 'whisper' });
  });

  it('a meaning that hangs: the transcript at the deadline, not a miss', async () => {
    const { client, fake, lm, timers } = await rig();
    fake.transcribe = () => said('这一行的语法是不是有问题', 'zh');
    lm.answer = () => NEVER;
    const pending = client.run('hearTurn', HEAR_IN);
    await timers.advance(DEADLINE);
    expect((await pending).value).toMatchObject({ text: '这一行的语法是不是有问题', engine: 'whisper' });
    expect(timers.pending).toBe(0);
  });
});

describe('H1: any server failure falls to Gemini Nano exactly as before, inside the same deadline', () => {
  it.each([
    ['an error', () => ({ status: 500, body: { error: 'CUDA out of memory' } })],
    ['no connection', () => new TypeError('Failed to fetch')],
    ['empty text', () => said('')],
    ['silence filler', () => said('Thank you.')],
    ['the prompt read back', () => said('A Python coding interview. Coin Change.')],
    ['a runaway', () => said(Array.from({ length: 40 }, () => 'word').join(' '))],
  ] as const)('%s → Nano\'s transcript, engine nano', async (_what, reply) => {
    const { client, fake, lm, world } = await rig();
    fake.transcribe = reply;
    lm.answer = () => ENGLISH;
    const result = await client.run('hearTurn', HEAR_IN);
    expect(result.value).toEqual({ text: ENGLISH, lang: 'en', original: null, engine: 'nano' });
    expect(lm.prompts.map(promptText)).toEqual([TRANSCRIBE_INSTRUCTION]);
    expect(world.meter.records).toEqual([expect.objectContaining({ task: 'hearTurn', source: 'on_device', ok: true })]);
  });

  it('a server that hangs is cut at its share of the deadline; Nano answers before the deadline', async () => {
    const { client, fake, lm, timers } = await rig();
    fake.transcribe = () => NEVER;
    lm.answer = () => ENGLISH;
    const pending = client.run('hearTurn', HEAR_IN);
    await timers.advance(serverBudget(DEADLINE));
    expect((await pending).value).toMatchObject({ text: ENGLISH, engine: 'nano' });
    expect(timers.now()).toBeLessThan(DEADLINE);
    expect(fake.aborted).toHaveLength(1);
    expect(serverBudget(DEADLINE)).toBe(1500);
    expect(serverBudget(10_000)).toBe(SERVER_MAX_MS);
    expect(serverBudget(200)).toBe(200);
  });

  it('no extra latency once down: the next turns go straight to Nano until the 30 s re-probe', async () => {
    const { client, fake, lm, timers } = await rig();
    fake.transcribe = () => new TypeError('Failed to fetch');
    lm.answer = () => ENGLISH;
    await client.run('hearTurn', HEAR_IN);
    const asked = fake.calls.length;
    for (let i = 0; i < 3; i += 1) expect((await client.run('hearTurn', HEAR_IN)).value.engine).toBe('nano');
    expect(fake.calls).toHaveLength(asked);
    // Back up: one probe after 30 s, then the server again.
    fake.transcribe = () => said(ENGLISH);
    await timers.advance(REPROBE_MS);
    await client.run('hearTurn', HEAR_IN);
    await settle();
    expect(fake.healthCalls).toHaveLength(2);
    expect((await client.run('hearTurn', HEAR_IN)).value.engine).toBe('whisper');
  });

  it('a server down at start is never waited on', async () => {
    const { client, fake, lm } = await rig({ health: false });
    lm.answer = () => ENGLISH;
    expect((await client.run('hearTurn', HEAR_IN)).value.engine).toBe('nano');
    expect(fake.transcribeCalls).toEqual([]);
  });

  it('down, and Gemini Nano cannot take audio: a miss that is not "unavailable" (the server may come back)', async () => {
    const { client, lm } = await rig({ health: false });
    lm.audio = 'unavailable';
    expect((await missOf(client.run('hearTurn', HEAR_IN))).reason).not.toBe('unavailable');
    // A server error with no Nano behind it keeps its own reason.
    const up = await rig();
    up.lm.audio = 'unavailable';
    up.fake.transcribe = () => said('');
    expect((await missOf(up.client.run('hearTurn', HEAR_IN))).reason).toBe('badOutput');
  });
});

describe('H1: speculative calls, other hosts, privacy', () => {
  it('a speculative call goes to the server too; aborted, it is dropped (and the server stays up)', async () => {
    const { client, fake, server, world } = await rig();
    fake.transcribe = () => NEVER;
    const controller = new AbortController();
    const pending = client.run('hearTurn', HEAR_IN, { speculative: true, signal: controller.signal });
    await settle();
    expect(fake.transcribeCalls).toHaveLength(1);
    controller.abort();
    await expect(pending).rejects.toBeInstanceOf(AiAbortedError);
    expect(fake.aborted).toHaveLength(1);
    expect(server.isUp()).toBe(true);
    expect(world.meter.records).toEqual([expect.objectContaining({ task: 'hearTurn', source: 'on_device', ok: false, speculative: true, discarded: true })]);
  });

  it('a page not served from this computer never asks the server: Nano as before', async () => {
    const { client, fake, lm } = await rig({ hostname: 'speakthrough.web.app' });
    lm.answer = () => ENGLISH;
    expect((await client.run('hearTurn', HEAR_IN)).value.engine).toBe('nano');
    expect(fake.calls).toEqual([]);
  });

  it('the audio goes to LOCAL_SPEECH_SERVER only, never the cloud, whatever the engines say', async () => {
    const { client, fake, port } = await rig();
    fake.transcribe = () => said(ENGLISH);
    port.cloud = () => ENGLISH;
    const engines = [['cloud'], ['cloud', 'device'], ['device', 'cloud']] as const;
    const heard = await Promise.all(engines.map((e) => client.run('hearTurn', HEAR_IN, { engines: [...e] }).then((r) => r.value.engine, () => 'missed')));
    // The cloud is refused for audio; the device engine (the server first) hears it.
    expect(heard).toEqual(['missed', 'whisper', 'whisper']);
    expect(port.calls).toEqual([]);
    expect(fake.calls.every((c) => c.url.startsWith(`${LOCAL_SPEECH_SERVER}/`))).toBe(true);
  });
});
