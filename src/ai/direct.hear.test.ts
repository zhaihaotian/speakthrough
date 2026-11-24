// The v0.3 direct runner, hearing side: hearTurn on the device (one or two calls), the hearing base
// across vocabulary changes, speculative calls and their telemetry (acceptance item 28, AI part),
// ruleOnly, and prepareInterview without a ready model. Split from direct.test.ts (400-line rule).

import { describe, expect, it } from 'vitest';
import { AiAbortedError } from '@/contracts';
import type { AiResult, RunOpts, TaskIO } from '@/contracts';
import { COIN_NOTES } from './evidence/brainMoments';
import { MEANING_INSTRUCTION, TRANSCRIBE_INSTRUCTION } from './tasks/hearTurn';
import { NEVER, json } from './testing';
import { hasAudio, promptText } from './testingDevice';
import { BRAIN_IN, HEAR_IN, RUN_IT, missOf, rig } from './testingDirect';
import type { HearIn } from './testingDirect';

describe('hearTurn on the device', () => {
  const english = 'So dp[i] means the smallest number of coins that add up to exactly i.';

  it('English: one call with the literal prompt and the audio; text = the transcript, lang en, original null', async () => {
    const { lm, client, world } = rig();
    lm.answer = () => `"${english}"\n`;
    const result = await client.run('hearTurn', HEAR_IN, { engines: ['device'] });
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

  it('A13 (ai part): Han characters → a second call on the same clip gives the English meaning; original keeps the transcript', async () => {
    const { lm, client } = rig();
    const zh = '这行的语法是不是有问题？我想先跑一下看看结果。';
    lm.answer = (call) => (promptText(call) === MEANING_INSTRUCTION ? "Is there a problem with this line's syntax? I'll run it first to see the result." : zh);
    const result = await client.run('hearTurn', HEAR_IN);
    expect(result.value).toEqual({ text: "Is there a problem with this line's syntax? I'll run it first to see the result.", lang: 'zh', original: zh });
    expect(lm.prompts.map(promptText)).toEqual([TRANSCRIBE_INSTRUCTION, MEANING_INSTRUCTION]);
    expect(lm.prompts.every(hasAudio)).toBe(true);
    const mixed = await (async () => { lm.answer = (call) => (promptText(call) === MEANING_INSTRUCTION ? 'Is there something wrong with this line?' : '你的 line 有问题吗'); return client.run('hearTurn', HEAR_IN); })();
    expect(mixed.value).toMatchObject({ lang: 'mixed', original: '你的 line 有问题吗' });
  });

  it("'zhHold' always makes both calls", async () => {
    const { lm, client } = rig();
    lm.answer = (call) => (promptText(call) === MEANING_INSTRUCTION ? 'I want to use dynamic programming.' : 'dynamic programming');
    const result = await client.run('hearTurn', { ...HEAR_IN, purpose: 'zhHold' });
    expect(lm.prompts.map(promptText)).toEqual([TRANSCRIBE_INSTRUCTION, MEANING_INSTRUCTION]);
    expect(result.value).toMatchObject({ text: 'I want to use dynamic programming.', original: 'dynamic programming' });
    expect(result.value.lang).not.toBe('en');
  });

  it('runaway or empty output is a miss (badOutput): more than 4.5 words a second + 6', async () => {
    const { lm, client } = rig();
    lm.answer = () => Array.from({ length: 25 }, () => 'word').join(' ');
    expect(await missOf(client.run('hearTurn', HEAR_IN))).toMatchObject({ reason: 'badOutput', engine: 'device' });
    lm.answer = () => Array.from({ length: 24 }, () => 'word').join(' ');
    expect((await client.run('hearTurn', HEAR_IN)).value.text.split(' ')).toHaveLength(24);
    lm.answer = () => '  ';
    expect(await missOf(client.run('hearTurn', HEAR_IN))).toMatchObject({ reason: 'badOutput' });
    lm.answer = (call) => (promptText(call) === MEANING_INSTRUCTION ? '这是中文' : '这是中文');
    expect(await missOf(client.run('hearTurn', HEAR_IN))).toMatchObject({ reason: 'badOutput' });
  });

  it('both calls fit in hearing.deadlineMs; a hang is aborted at the deadline through the signal', async () => {
    const { lm, client, timers } = rig();
    lm.answer = () => NEVER;
    const pending = missOf(client.run('hearTurn', HEAR_IN));
    await timers.advance(2500);
    expect(await pending).toMatchObject({ reason: 'timeout', engine: 'device' });
    expect(lm.aborted).toHaveLength(1);
  });

  it('A18 (ai part): audio never goes to the cloud, whatever the engines and the mode say', async () => {
    const { port, lm, client, world } = rig({ cloudBrain: true, cloudAllowed: true });
    port.cloud = () => english;
    lm.audio = 'unavailable';
    for (const engines of [['cloud'], ['cloud', 'device'], ['device', 'cloud']] as const) {
      const miss = await missOf(client.run('hearTurn', HEAR_IN, { engines }));
      expect(miss.reason === 'refused' || miss.reason === 'unavailable', String(engines)).toBe(true);
    }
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
    await client.prepareInterview?.(COIN_NOTES);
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
    await client.prepareInterview?.(COIN_NOTES);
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
  it('an interactive hearing aborted while it waits behind a brain turn records nothing', async () => {
    const { lm, client, world } = rig();
    let releaseBrain: (text: string) => void = () => {};
    lm.answer = (call) => (hasAudio(call) ? 'like how many coins will it have' : new Promise<string>((r) => { releaseBrain = r; }));
    const brain = client.run('interviewerTurn', BRAIN_IN, { deadlineMs: 60_000 });
    await new Promise((r) => { setImmediate(r); });
    const controller = new AbortController();
    const hearing = client.run('hearTurn', HEAR_IN, { signal: controller.signal, deadlineMs: 60_000 });
    await new Promise((r) => { setImmediate(r); });
    controller.abort();
    await expect(hearing).rejects.toBeInstanceOf(AiAbortedError);
    releaseBrain(RUN_IT);
    await brain;
    expect(lm.prompts.filter(hasAudio)).toEqual([]);
    expect(world.meter.records.map((r) => [r.task, r.ok])).toEqual([['interviewerTurn', true]]);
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

  it('A28 (ai part): a speculative hearing gives the device to a brain turn and runs again after it', async () => {
    const { lm, client } = rig();
    let releaseHearing: (text: string) => void = () => {};
    let hearingStarts = 0;
    lm.answer = (call) => {
      if (hasAudio(call)) {
        hearingStarts += 1;
        return hearingStarts === 1 ? NEVER : new Promise<string>((resolve) => { releaseHearing = resolve; });
      }
      return RUN_IT;
    };
    const order: string[] = [];
    const hearing = client.run('hearTurn', HEAR_IN, { speculative: true, deadlineMs: 60_000 }).then((r: AiResult<TaskIO['hearTurn']['out']>) => { order.push('hearing'); return r; });
    await Promise.resolve();
    await new Promise((r) => { setImmediate(r); });
    const brain = client.run('interviewerTurn', BRAIN_IN, { deadlineMs: 60_000 }).then((r) => { order.push('brain'); return r; });
    await brain;
    await new Promise((r) => { setImmediate(r); });
    releaseHearing('like how many coins will it have');
    await hearing;
    expect(order).toEqual(['brain', 'hearing']);
    expect(hearingStarts).toBe(2);
    expect(lm.aborted).toHaveLength(1);
  });
});

describe('ruleOnly (layer 1)', () => {
  it('answers from the prefilter and the rule only: no model, source rule', async () => {
    const { port, lm, client, world } = rig({ cloudAllowed: true });
    port.device = () => json({ category: 'question', also: [], edgeIds: [] });
    port.cloud = () => json({ category: 'question', also: [], edgeIds: [] });
    const opts: RunOpts = { ruleOnly: true };
    const result = await client.run('classifyUtterance', { utterance: 'so the window keeps growing while the letters are new', recent: [], pending: null, coding: false, edgeCases: [] }, opts);
    expect(result.source).toBe('rule');
    expect(port.calls).toEqual([]);
    expect(lm.prompts).toEqual([]);
    expect(world.meter.records).toEqual([expect.objectContaining({ task: 'classifyUtterance', source: 'rule', ok: true })]);
  });
});

describe('prepareInterview without a ready model', () => {
  it('creates nothing for a model that is only downloadable (that would start a download)', async () => {
    const { lm, client } = rig();
    lm.text = 'downloadable';
    lm.audio = 'unavailable';
    await client.prepareInterview?.(COIN_NOTES);
    expect(lm.creates).toEqual([]);
    lm.text = 'available';
    const ready = rig();
    ready.lm.audio = 'downloadable';
    await ready.client.prepareInterview?.(COIN_NOTES);
    expect(ready.lm.brainBases).toHaveLength(1);
    expect(ready.lm.hearingBases).toHaveLength(0);
  });
});
