// hearTurn on the Nano engine: the one transcribe prompt, the hearing base across vocabulary
// changes, speculative calls and their telemetry (acceptance item 28, AI part), and prepareInterview.

import { describe, expect, it } from 'vitest';
import { AiAbortedError } from '@/contracts';
import type { AiResult, TaskIO } from '@/contracts';
import { wavBlob } from '@/speech/capture/wav';
import { NANO_TAIL_SILENCE_MS, TRANSCRIBE_INSTRUCTION } from './tasks/hearTurn';
import { NEVER } from './testing';
import { hasAudio, promptText } from './testingDevice';
import { HEARING_NOTES, HEAR_IN, missOf, rig } from './testingDirect';
import type { HearIn } from './testingDirect';

describe('hearTurn on the device', () => {
  const english = 'So dp[i] means the smallest number of coins that add up to exactly i.';

  it('English: one call with the literal prompt and the audio; text = the transcript, lang en, original null', async () => {
    const { lm, client, world } = rig();
    lm.answer = () => `"${english}"\n`;
    const result = await client.run('hearTurn', HEAR_IN);
    expect(result).toMatchObject({ source: 'on_device', task: 'hearTurn', value: { text: english, lang: 'en', original: null } });
    expect(lm.prompts).toHaveLength(1);
    const call = lm.prompts[0];
    expect(call && hasAudio(call)).toBe(true);
    expect(call && promptText(call)).toBe(TRANSCRIBE_INSTRUCTION);
    // Plain text: no responseConstraint with audio (measured: the schema got transcribed).
    expect(call?.options?.responseConstraint).toBeUndefined();
    expect(call?.options?.signal).toBeDefined();
    expect(String(call?.session.base?.options.initialPrompts?.[0]?.content)).toContain('Words likely to come up: coins, amount, dp of i.');
    expect(world.meter.records).toEqual([expect.objectContaining({ task: 'hearTurn', source: 'on_device', ok: true })]);
  });

  it('Nano hears the clip with NANO_TAIL_SILENCE_MS of silence after it (a clip that stops at the voice made it go on talking)', async () => {
    const { lm, client } = rig();
    lm.answer = () => 'Okay.';
    const audio = wavBlob(new Int16Array(8000), 16000);
    await client.run('hearTurn', { ...HEAR_IN, audio, durationMs: 500 });
    const sent = lm.prompts[0]?.input;
    const part = typeof sent === 'string' ? undefined : sent?.[0]?.content;
    const value = typeof part === 'string' ? undefined : part?.find((c) => c.type === 'audio')?.value;
    expect(value).toBeInstanceOf(Blob);
    expect((value as Blob).size).toBe(44 + (8000 + (16000 * NANO_TAIL_SILENCE_MS) / 1000) * 2);
  });

  it('A13 (ai part): Mandarin comes back as written, in one call: lang zh / mixed, no meaning prompt', async () => {
    const { lm, client } = rig();
    const zh = '这行的语法是不是有问题？我想先跑一下看看结果。';
    lm.answer = () => zh;
    const result = await client.run('hearTurn', HEAR_IN);
    expect(result.value).toEqual({ text: zh, lang: 'zh', original: zh, engine: 'nano' });
    lm.answer = () => '你的 line 有问题吗';
    expect((await client.run('hearTurn', HEAR_IN)).value).toMatchObject({ text: '你的 line 有问题吗', lang: 'mixed' });
    expect(lm.prompts.map(promptText)).toEqual([TRANSCRIBE_INSTRUCTION, TRANSCRIBE_INSTRUCTION]);
  });

  it("'zhHold' uses the same transcribe prompt, and is never labelled English", async () => {
    const { lm, client } = rig();
    lm.answer = () => 'dynamic programming';
    const result = await client.run('hearTurn', { ...HEAR_IN, purpose: 'zhHold' });
    expect(lm.prompts.map(promptText)).toEqual([TRANSCRIBE_INSTRUCTION]);
    expect(result.value).toEqual({ text: 'dynamic programming', lang: 'mixed', original: 'dynamic programming', engine: 'nano' });
  });

  it('a runaway is a miss (badOutput): more than 4.5 words a second + 6', async () => {
    const { lm, client } = rig();
    lm.answer = () => Array.from({ length: 25 }, () => 'word').join(' ');
    expect(await missOf(client.run('hearTurn', HEAR_IN))).toMatchObject({ reason: 'badOutput', engine: 'nano' });
    lm.answer = () => Array.from({ length: 24 }, () => 'word').join(' ');
    expect((await client.run('hearTurn', HEAR_IN)).value.text.split(' ')).toHaveLength(24);
  });

  it('an empty answer is no words heard, not a miss', async () => {
    const { lm, client } = rig();
    lm.answer = () => '  ';
    expect((await client.run('hearTurn', HEAR_IN)).value).toEqual({ text: '', lang: 'en', original: null, engine: 'nano' });
    expect((await client.run('hearTurn', { ...HEAR_IN, purpose: 'zhHold' })).value).toMatchObject({ text: '', lang: 'en' });
  });

  it('the call fits in hearing.deadlineMs; a hang is aborted at the deadline through the signal', async () => {
    const { lm, client, timers } = rig();
    lm.answer = () => NEVER;
    const pending = missOf(client.run('hearTurn', HEAR_IN));
    await timers.advance(2500);
    expect(await pending).toMatchObject({ reason: 'timeout', engine: 'nano' });
    expect(lm.aborted).toHaveLength(1);
  });

  it('A18 (ai part): hearing never asks cloud Gemini: Nano without audio input is a miss, nothing else is asked', async () => {
    const { port, lm, client, world } = rig();
    port.cloud = () => english;
    lm.audio = 'unavailable';
    expect(await missOf(client.run('hearTurn', HEAR_IN))).toMatchObject({ reason: 'unavailable', engine: 'nano' });
    expect(port.calls).toEqual([]);
    expect(world.meter.records.filter((r) => r.source === 'cloud')).toEqual([]);
  });
});

describe('the hearing base across vocabulary changes (review M1)', () => {
  const flush = async (): Promise<void> => { for (let i = 0; i < 5; i += 1) await new Promise((r) => { setImmediate(r); }); };
  const vocab = (...extra: string[]): HearIn => ({ ...HEAR_IN, vocabulary: ['coins', 'amount', ...extra] });
  const hearingSystemOf = (call: { session: { base: { options: LanguageModelCreateOptions } | null } }): string => String(call.session.base?.options.initialPrompts?.[0]?.content);

  it('the base prepared at Start answers the first turn while the new vocabulary is built in the background; one rebuild at a time', async () => {
    const { lm, client } = rig();
    lm.answer = () => 'like how many coins will it have';
    await client.prepareInterview?.(HEARING_NOTES);
    const prepared = lm.hearingBases[0];
    expect(lm.hearingBases).toHaveLength(1);
    // From now on a create is cold: it lands only when released.
    let release: () => void = () => {};
    const held = new Promise<void>((r) => { release = r; });
    lm.createGate = () => held;

    await client.run('hearTurn', vocab('dp'));
    expect(lm.prompts[0]?.session.base).toBe(prepared);
    expect(lm.hearingBases).toHaveLength(2);
    expect(prepared?.destroyed).toBe(false);

    // Another change while the rebuild is still cold: no second create, the prepared base answers again.
    await client.run('hearTurn', vocab('dp', 'value'));
    expect(lm.prompts[1]?.session.base).toBe(prepared);
    expect(lm.hearingBases).toHaveLength(2);

    // The rebuild lands: it is swapped in, the old base is destroyed, and one more rebuild goes toward the latest words.
    release();
    await flush();
    expect(prepared?.destroyed).toBe(true);
    expect(lm.hearingBases).toHaveLength(3);
    await client.run('hearTurn', vocab('dp', 'value'));
    expect(hearingSystemOf(lm.prompts[2] as never)).toContain('dp, value');
    expect(lm.hearingBases).toHaveLength(3);
    expect(lm.hearingBases[1]?.destroyed).toBe(true);
    expect(lm.hearingBases[2]?.destroyed).toBe(false);
  });

  it('an unchanged vocabulary keeps the one base: no create at all', async () => {
    const { lm, client } = rig();
    lm.answer = () => 'like how many coins will it have';
    await client.run('hearTurn', HEAR_IN);
    await client.run('hearTurn', HEAR_IN);
    await flush();
    expect(lm.hearingBases).toHaveLength(1);
    expect(lm.prompts.map((p) => p.session.base)).toEqual([lm.hearingBases[0], lm.hearingBases[0]]);
  });

  it('a base in use is destroyed only after its call ends', async () => {
    const { lm, client } = rig();
    let finish: (text: string) => void = () => {};
    lm.answer = () => new Promise<string>((r) => { finish = r; });
    await client.prepareInterview?.(HEARING_NOTES);
    const prepared = lm.hearingBases[0];
    const first = client.run('hearTurn', vocab('dp'), { deadlineMs: 60_000 });
    await flush();
    // The rebuild already landed and was swapped in, but the prepared base still serves the call.
    expect(lm.hearingBases).toHaveLength(2);
    expect(prepared?.destroyed).toBe(false);
    finish('like how many coins will it have');
    await first;
    expect(prepared?.destroyed).toBe(true);
  });
});

describe('telemetry of calls that never reached a model (review m6)', () => {
  it('a hearing aborted while it waits behind another one records nothing', async () => {
    const { lm, client, world } = rig();
    let releaseFirst: (text: string) => void = () => {};
    lm.answer = () => new Promise<string>((r) => { releaseFirst = r; });
    const first = client.run('hearTurn', HEAR_IN, { deadlineMs: 60_000 });
    await new Promise((r) => { setImmediate(r); });
    const controller = new AbortController();
    const second = client.run('hearTurn', HEAR_IN, { signal: controller.signal, deadlineMs: 60_000 });
    await new Promise((r) => { setImmediate(r); });
    controller.abort();
    await expect(second).rejects.toBeInstanceOf(AiAbortedError);
    releaseFirst('like how many coins will it have');
    await first;
    expect(lm.prompts).toHaveLength(1);
    expect(world.meter.records.map((r) => [r.task, r.ok])).toEqual([['hearTurn', true]]);
  });
});

describe('A28 (ai part): speculative hearing', () => {
  it('A28 (ai part): aborted before it answered → AiAbortedError, recorded speculative + discarded, ok false (not counted)', async () => {
    const { lm, client, world } = rig();
    lm.answer = () => NEVER;
    const controller = new AbortController();
    const pending = client.run('hearTurn', HEAR_IN, { speculative: true, signal: controller.signal });
    await Promise.resolve();
    controller.abort();
    await expect(pending).rejects.toBeInstanceOf(AiAbortedError);
    expect(world.meter.records).toEqual([expect.objectContaining({ task: 'hearTurn', source: 'on_device', ok: false, speculative: true, discarded: true })]);
  });

  it('A28 (ai part): a speculative call that answered counts as an ordinary on-device call, even if the caller then drops it', async () => {
    const { lm, client, world } = rig();
    lm.answer = () => 'like how many coins will it have';
    const result = await client.run('hearTurn', HEAR_IN, { speculative: true });
    expect(result.source).toBe('on_device');
    expect(world.meter.records).toEqual([expect.objectContaining({ task: 'hearTurn', source: 'on_device', ok: true, speculative: true })]);
    expect(world.meter.records[0]?.discarded).toBeUndefined();
  });

  it('A28 (ai part): a caption gives Nano to the turn\'s final hearing and runs again after it', async () => {
    const { lm, client } = rig();
    let releaseCaption: (text: string) => void = () => {};
    let starts = 0;
    lm.answer = () => {
      starts += 1;
      // 1: the caption, stopped when the final hearing arrives; 2: the final hearing; 3: the caption again.
      if (starts === 1) return NEVER;
      if (starts === 2) return 'so dp of i is the fewest coins';
      return new Promise<string>((resolve) => { releaseCaption = resolve; });
    };
    const order: string[] = [];
    const caption = client.run('hearTurn', HEAR_IN, { speculative: true, deadlineMs: 60_000 }).then((r: AiResult<TaskIO['hearTurn']['out']>) => { order.push('caption'); return r; });
    await Promise.resolve();
    await new Promise((r) => { setImmediate(r); });
    await client.run('hearTurn', HEAR_IN, { deadlineMs: 60_000 }).then(() => { order.push('final'); });
    await new Promise((r) => { setImmediate(r); });
    releaseCaption('like how many coins will it have');
    await caption;
    expect(order).toEqual(['final', 'caption']);
    expect(starts).toBe(3);
    expect(lm.aborted).toHaveLength(1);
  });
});

describe('prepareInterview', () => {
  it('creates the hearing base (audio + English text) with the words and no problem statement', async () => {
    const { lm, client } = rig();
    await client.prepareInterview?.(HEARING_NOTES);
    expect(lm.hearingBases).toHaveLength(1);
    const system = String(lm.hearingBases[0]?.options.initialPrompts?.[0]?.content);
    expect(system).not.toMatch(/problem/i);
    expect(system).toContain('Words likely to come up: coins, amount, dp of i.');
  });

  it('creates nothing for a model that is only downloadable (that would start a download)', async () => {
    const { lm, client } = rig();
    lm.audio = 'downloadable';
    await client.prepareInterview?.(HEARING_NOTES);
    expect(lm.creates).toEqual([]);
  });
});
