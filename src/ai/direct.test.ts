// The v0.3 direct tasks on their engines: the device brain sessions (prepareInterview, clone,
// destroy), the cloud brain leg, deadlines and miss reasons. Hearing is in direct.hear.test.ts.

import { describe, expect, it } from 'vitest';
import { AiAbortedError, AiMissError } from '@/contracts';
import { SCRIPTED_BRAIN } from '@/session/fixtures/evidenceCoinChange';
import { createClient } from './client';
import { COIN_NOTES, moment } from './evidence/brainMoments';
import { ModelError } from './port';
import { BRAIN_SYSTEM, DEVICE_SYSTEM } from './tasks/brainPrompt';
import { FakePort, ManualTimers, NEVER, json } from './testing';
import { promptText } from './testingDevice';
import { BRAIN_IN, HEAR_IN, RUN_IT, missOf, rig } from './testingDirect';

describe('the device brain: one base session per interview, a clone per turn', () => {
  it('prepareInterview creates the brain base (system + notes + practice turns) and the hearing base (audio + English text)', async () => {
    const { lm, client } = rig();
    await client.prepareInterview?.(COIN_NOTES);
    expect(lm.brainBases).toHaveLength(1);
    expect(lm.hearingBases).toHaveLength(1);
    const brain = lm.brainBases[0]?.options;
    const first = brain?.initialPrompts?.[0];
    expect(first?.role).toBe('system');
    // The device leg's own, narrower system prompt (the lead's device tuning, 2026-11-24).
    expect(String(first?.content)).toContain(DEVICE_SYSTEM);
    expect(String(first?.content)).not.toContain(BRAIN_SYSTEM);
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

  it('timeout after routing.brain.cloudDeadlineMs (2.8 s since wave 4)', async () => {
    const { port, client, timers, world } = rig({ cloudBrain: true });
    expect(world.state.routing.brain.cloudDeadlineMs).toBe(2800);
    port.cloud = () => NEVER;
    const pending = missOf(client.run('interviewerTurn', BRAIN_IN, { engines: ['cloud'] }));
    await timers.advance(2799);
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
