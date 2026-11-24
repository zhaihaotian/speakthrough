// The v0.3 direct tasks on their engines: the device sessions (prepareInterview, clone, destroy),
// the cloud brain leg, deadlines and miss reasons, hearing (one or two calls), speculative calls
// and their telemetry (acceptance item 28, AI part).

import { describe, expect, it } from 'vitest';
import { AiAbortedError, AiMissError } from '@/contracts';
import type { AiClient, AiResult, RunOpts, TaskIO } from '@/contracts';
import { SCRIPTED_BRAIN } from '@/session/fixtures/evidenceCoinChange';
import { createClient } from './client';
import { COIN_NOTES, moment } from './evidence/brainMoments';
import { ModelError } from './port';
import { BRAIN_SYSTEM } from './tasks/brainPrompt';
import { MEANING_INSTRUCTION, TRANSCRIBE_INSTRUCTION } from './tasks/hearTurn';
import { FakePort, ManualTimers, NEVER, json, testWorld } from './testing';
import type { TestWorld } from './testing';
import { FakeLanguageModel, clip, hasAudio, promptText } from './testingDevice';

type HearIn = TaskIO['hearTurn']['in'];

interface Rig {
  world: TestWorld;
  port: FakePort;
  timers: ManualTimers;
  lm: FakeLanguageModel;
  client: AiClient;
}

function rig(state: Partial<TestWorld['state']> = {}): Rig {
  const world = testWorld(state);
  const port = new FakePort();
  const timers = new ManualTimers();
  const lm = new FakeLanguageModel();
  return { world, port, timers, lm, client: createClient(world.deps, port, timers, lm) };
}

const BRAIN_IN = moment('run-first').input;
const RUN_IT = json({
  heard: BRAIN_IN.turn.heard, kind: 'willRun', also: [], answersPending: false, approachId: 'none', approachQuality: 'unclear', time: '', space: '',
  edgeIds: [], answerValue: '', lineRefs: [], act: 'reply', say: 'Sure, go ahead and run it.', intent: 'ack',
});

const HEAR_IN: HearIn = { audio: clip(), durationMs: 4000, vocabulary: ['coins', 'amount', 'dp of i'], purpose: 'turn' };

async function missOf(promise: Promise<unknown>): Promise<AiMissError> {
  try {
    await promise;
  } catch (err) {
    if (err instanceof AiMissError) return err;
    throw err;
  }
  throw new Error('expected a miss');
}

describe('the device brain: one base session per interview, a clone per turn', () => {
  it('prepareInterview creates the brain base (system + notes + practice turns) and the hearing base (audio + English text)', async () => {
    const { lm, client } = rig();
    await client.prepareInterview?.(COIN_NOTES);
    expect(lm.brainBases).toHaveLength(1);
    expect(lm.hearingBases).toHaveLength(1);
    const brain = lm.brainBases[0]?.options;
    const first = brain?.initialPrompts?.[0];
    expect(first?.role).toBe('system');
    expect(String(first?.content)).toContain(BRAIN_SYSTEM);
    expect(String(first?.content)).toContain('INTERVIEW NOTES');
    expect(String(first?.content)).toContain(COIN_NOTES.statement);
    expect(brain?.initialPrompts?.slice(1).map((m) => m.role)).toEqual(Array.from({ length: (brain?.initialPrompts?.length ?? 1) - 1 }, (_, i) => (i % 2 === 0 ? 'user' : 'assistant')));
    expect(lm.hearingBases[0]?.options.expectedInputs).toEqual([{ type: 'audio' }, { type: 'text', languages: ['en'] }]);
    expect(String(lm.hearingBases[0]?.options.initialPrompts?.[0]?.content)).toMatch(/^You transcribe what a candidate says in a coding interview\. The problem: Coin Change\./);
  });

  it('each turn clones the base, prompts with the schema (not as input), destroys the clone; the base is reused', async () => {
    const { lm, client, world } = rig();
    lm.answer = () => RUN_IT;
    await client.prepareInterview?.(COIN_NOTES);
    const a = await client.run('interviewerTurn', BRAIN_IN, { engines: ['device'] });
    const b = await client.run('interviewerTurn', BRAIN_IN, { engines: ['device'] });
    expect(a).toMatchObject({ source: 'on_device', task: 'interviewerTurn', value: { act: 'reply', say: 'Sure, go ahead and run it.', intent: 'ack', guardNote: null } });
    expect(b.source).toBe('on_device');
    expect(lm.creates).toHaveLength(2);
    expect(lm.brainBases[0]?.clones).toBe(2);
    expect(lm.prompts).toHaveLength(2);
    for (const call of lm.prompts) {
      expect(call.session.base).toBe(lm.brainBases[0]);
      expect(call.session.destroyed).toBe(true);
      expect(call.options?.responseConstraint).toBeDefined();
      expect(call.options?.omitResponseConstraintInput).toBe(true);
      expect(promptText(call)).toContain('BRIEF');
      // The notes are in the base, not repeated per turn.
      expect(promptText(call)).not.toContain('INTERVIEW NOTES');
    }
    expect(world.meter.records.map((r) => [r.task, r.source, r.ok])).toEqual([['interviewerTurn', 'on_device', true], ['interviewerTurn', 'on_device', true]]);
  });

  it('creates the base lazily without prepareInterview, and creates it again after it broke', async () => {
    const { lm, client } = rig();
    lm.answer = () => RUN_IT;
    await client.run('interviewerTurn', BRAIN_IN);
    expect(lm.brainBases).toHaveLength(1);
    lm.cloneFails = true;
    const miss = await missOf(client.run('interviewerTurn', BRAIN_IN));
    expect(miss).toMatchObject({ engine: 'device', reason: 'error' });
    expect(lm.brainBases[0]?.destroyed).toBe(true);
    lm.cloneFails = false;
    await client.run('interviewerTurn', BRAIN_IN);
    expect(lm.brainBases).toHaveLength(2);
  });

  it('no Nano here: the device engine misses as unavailable, nothing is created and nothing is recorded', async () => {
    const { lm, client, world } = rig();
    lm.text = 'downloadable';
    const miss = await missOf(client.run('interviewerTurn', BRAIN_IN));
    expect(miss).toMatchObject({ engine: 'device', reason: 'unavailable', task: 'interviewerTurn' });
    expect(miss).toBeInstanceOf(AiMissError);
    expect(lm.creates).toEqual([]);
    expect(world.meter.records).toEqual([]);
    const none = createClient(world.deps, new FakePort(), new ManualTimers(), null);
    expect(await missOf(none.run('hearTurn', HEAR_IN))).toMatchObject({ reason: 'unavailable' });
  });

  it('deadline → timeout; the model call is aborted through its signal (a runaway would block the device)', async () => {
    const { lm, client, timers, world } = rig();
    lm.answer = () => NEVER;
    const pending = missOf(client.run('interviewerTurn', BRAIN_IN, { engines: ['device'] }));
    await timers.advance(world.state.routing.brain.deviceDeadlineMs);
    expect(await pending).toMatchObject({ engine: 'device', reason: 'timeout' });
    expect(lm.aborted).toHaveLength(1);
    expect(world.meter.records).toEqual([expect.objectContaining({ task: 'interviewerTurn', source: 'on_device', ok: false, latencyMs: 4000 })]);
    expect(timers.pending).toBe(0);
  });

  it('a reply that is not JSON is a badOutput miss', async () => {
    const { lm, client } = rig();
    lm.answer = () => 'Sure, go ahead.';
    expect(await missOf(client.run('interviewerTurn', BRAIN_IN))).toMatchObject({ reason: 'badOutput', engine: 'device' });
  });
});

describe('the cloud brain (hybrid)', () => {
  it('ONLY_IN_CLOUD, the first model of the chain, the same system prompt, the closed schema; recorded as cloud', async () => {
    const { port, client, world } = rig({ cloudBrain: true });
    port.cloud = () => RUN_IT;
    const result = await client.run('interviewerTurn', BRAIN_IN, { engines: ['cloud'] });
    expect(result).toMatchObject({ source: 'cloud', model: 'gemini-3.5-flash-lite', value: { say: 'Sure, go ahead and run it.' } });
    expect(port.calls).toHaveLength(1);
    expect(port.calls[0]).toMatchObject({ mode: 'ONLY_IN_CLOUD', cloudModel: 'gemini-3.5-flash-lite', system: BRAIN_SYSTEM });
    expect(port.calls[0]?.prompt).toContain('INTERVIEW NOTES');
    expect(port.calls[0]?.schema?.properties?.approachId?.enum).toContain('dp-table');
    expect(world.meter.records).toEqual([expect.objectContaining({ task: 'interviewerTurn', source: 'cloud', ok: true, model: 'gemini-3.5-flash-lite' })]);
  });

  it.each([
    ['429 → quota', new ModelError('http', 'Too Many Requests', 429), 'quota'],
    ['503 → error', new ModelError('http', 'high demand', 503), 'error'],
    ['network → offline', new ModelError('network', 'fetch failed'), 'offline'],
    ['blocked → badOutput', new ModelError('blocked', 'empty'), 'badOutput'],
  ] as const)('%s, one try only (no chain walk, no retry)', async (_name, error, reason) => {
    const { port, client } = rig({ cloudBrain: true });
    port.cloud = () => { throw error; };
    expect(await missOf(client.run('interviewerTurn', BRAIN_IN, { engines: ['cloud'] }))).toMatchObject({ engine: 'cloud', reason });
    expect(port.cloudAsked).toEqual(['gemini-3.5-flash-lite']);
  });

  it('timeout after routing.brain.cloudDeadlineMs (3.5 s)', async () => {
    const { port, client, timers } = rig({ cloudBrain: true });
    port.cloud = () => NEVER;
    const pending = missOf(client.run('interviewerTurn', BRAIN_IN, { engines: ['cloud'] }));
    await timers.advance(3499);
    let done = false;
    void pending.then(() => { done = true; });
    await timers.advance(0);
    expect(done).toBe(false);
    await timers.advance(1);
    expect(await pending).toMatchObject({ engine: 'cloud', reason: 'timeout' });
  });

  it('offline: no request at all, reason offline', async () => {
    const { port, client, world } = rig({ cloudBrain: true, online: false });
    expect(await missOf(client.run('interviewerTurn', BRAIN_IN, { engines: ['cloud'] }))).toMatchObject({ engine: 'cloud', reason: 'offline' });
    expect(port.calls).toEqual([]);
    expect(world.meter.records).toEqual([]);
  });

  it('private mode: the cloud is refused, without a request; a listed device engine answers instead', async () => {
    const { port, lm, client } = rig({ cloudBrain: false });
    port.cloud = () => RUN_IT;
    expect(await missOf(client.run('interviewerTurn', BRAIN_IN, { engines: ['cloud'] }))).toMatchObject({ engine: 'cloud', reason: 'refused' });
    lm.answer = () => RUN_IT;
    expect((await client.run('interviewerTurn', BRAIN_IN, { engines: ['cloud', 'device'] })).source).toBe('on_device');
    expect(port.calls).toEqual([]);
  });

  it('the caller aborting → AiAbortedError, not a miss', async () => {
    const { port, client } = rig({ cloudBrain: true });
    port.cloud = () => NEVER;
    const controller = new AbortController();
    const pending = client.run('interviewerTurn', BRAIN_IN, { engines: ['cloud'], signal: controller.signal });
    controller.abort();
    await expect(pending).rejects.toBeInstanceOf(AiAbortedError);
  });

  it('the scripted cloud reply for "is that okay" comes back as the fixture verdict', async () => {
    const { port, client } = rig({ cloudBrain: true });
    const m = moment('is-that-okay');
    const v = SCRIPTED_BRAIN[26];
    port.cloud = () => json({ heard: v?.heard, kind: v?.kind, also: v?.also, answersPending: false, approachId: 'none', approachQuality: 'unclear', time: '', space: '', edgeIds: [], answerValue: '', lineRefs: [], act: 'reply', say: v?.say, intent: v?.intent });
    expect((await client.run('interviewerTurn', m.input, { engines: ['cloud'] })).value).toEqual(v);
  });
});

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
