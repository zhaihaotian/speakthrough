// Wave 4, decision 1: Gemini Nano does not word the interviewer's replies unless the routing says so
// (`routing.deviceBrain`) or the evals page asks for it (`AiDeps.deviceBrainAllowed`). The device leg
// then misses at once, creates nothing and records nothing; hearing is not touched.

import { describe, expect, it } from 'vitest';
import { AiMissError } from '@/contracts';
import type { AiClient, TaskIO } from '@/contracts';
import { createClient } from './client';
import { COIN_NOTES, moment } from './evidence/brainMoments';
import { FakePort, ManualTimers, json, routingWith, testWorld } from './testing';
import type { TestWorld } from './testing';
import { FakeLanguageModel, clip } from './testingDevice';

const BRAIN_IN = moment('run-first').input;
const RUN_IT = json({ answers: false, approach: 'none', time: '', space: '', say: 'Sure, go ahead and run it.', intent: 'ack' });
const HEAR_IN: TaskIO['hearTurn']['in'] = { audio: clip(), durationMs: 4000, vocabulary: ['coins'], purpose: 'turn' };

interface Rig {
  world: TestWorld;
  lm: FakeLanguageModel;
  port: FakePort;
  timers: ManualTimers;
  client: AiClient;
}

function rig(opts: { deviceBrain?: boolean; allowed?: boolean; cloudBrain?: boolean } = {}): Rig {
  const world = testWorld({ routing: routingWith({ deviceBrain: opts.deviceBrain ?? false }), cloudBrain: opts.cloudBrain ?? false });
  if (opts.allowed !== undefined) world.deps.deviceBrainAllowed = () => opts.allowed === true;
  const lm = new FakeLanguageModel();
  lm.answer = () => RUN_IT;
  const port = new FakePort();
  const timers = new ManualTimers();
  return { world, lm, port, timers, client: createClient(world.deps, port, timers, lm) };
}

async function missOf(promise: Promise<unknown>): Promise<AiMissError> {
  try {
    await promise;
  } catch (err) {
    if (err instanceof AiMissError) return err;
    throw err;
  }
  throw new Error('expected a miss');
}

describe('decision 1: the device leg of interviewerTurn follows routing.deviceBrain', () => {
  it('off (the default) and not allowed: the device engine misses at once as unavailable, no session, no record', async () => {
    const { lm, client, world, timers } = rig();
    const miss = await missOf(client.run('interviewerTurn', BRAIN_IN, { engines: ['device'] }));
    expect(miss).toMatchObject({ task: 'interviewerTurn', engine: 'device', reason: 'unavailable' });
    expect(lm.creates).toEqual([]);
    expect(lm.prompts).toEqual([]);
    expect(world.meter.records).toEqual([]);
    expect(timers.now()).toBe(0);
    expect(timers.pending).toBe(0);
  });

  it('off and deviceBrainAllowed() false: still off', async () => {
    const { lm, client } = rig({ allowed: false });
    expect(await missOf(client.run('interviewerTurn', BRAIN_IN))).toMatchObject({ engine: 'device', reason: 'unavailable' });
    expect(lm.creates).toEqual([]);
  });

  it('a cloud miss before the skipped device leg keeps its own reason (the session counts misses by it)', async () => {
    const { client, port, lm } = rig({ cloudBrain: true });
    port.cloud = () => { throw new Error('boom'); };
    const miss = await missOf(client.run('interviewerTurn', BRAIN_IN, { engines: ['cloud', 'device'] }));
    expect(miss).toMatchObject({ engine: 'cloud', reason: 'error' });
    expect(lm.creates).toEqual([]);
  });

  it('prepareInterview creates the hearing base but no brain base', async () => {
    const { lm, client } = rig();
    await client.prepareInterview?.(COIN_NOTES);
    expect(lm.brainBases).toHaveLength(0);
    expect(lm.hearingBases).toHaveLength(1);
  });

  it('hearing is not affected', async () => {
    const { lm, client } = rig();
    lm.answer = () => 'so I think we need a table';
    const heard = await client.run('hearTurn', HEAR_IN);
    expect(heard).toMatchObject({ source: 'on_device', value: { text: 'so I think we need a table', lang: 'en' } });
  });

  it.each([
    ['routing.deviceBrain true', { deviceBrain: true }],
    ['deviceBrainAllowed() true (the evals page)', { allowed: true }],
  ] as const)('%s: the device leg runs and prepareInterview creates the brain base', async (_name, opts) => {
    const { lm, client } = rig(opts);
    await client.prepareInterview?.(COIN_NOTES);
    expect(lm.brainBases).toHaveLength(1);
    const result = await client.run('interviewerTurn', BRAIN_IN, { engines: ['device'] });
    expect(result).toMatchObject({ source: 'on_device', value: { act: 'reply', say: 'Sure, go ahead and run it.' } });
  });

  it('review m3: the flag turns on mid-interview; the next hearing call warms the brain base and the device turn answers', async () => {
    const { lm, client, world } = rig();
    await client.prepareInterview?.(COIN_NOTES);
    lm.answer = () => 'so I think we need a table';
    await client.run('hearTurn', HEAR_IN);
    expect(lm.brainBases).toHaveLength(0); // still off: nothing warmed
    world.state.routing = routingWith({ deviceBrain: true });
    await client.run('hearTurn', HEAR_IN);
    await new Promise((r) => setTimeout(r, 0));
    expect(lm.brainBases).toHaveLength(1);
    await client.run('hearTurn', HEAR_IN); // asked once, not on every call
    lm.answer = () => RUN_IT;
    const result = await client.run('interviewerTurn', BRAIN_IN, { engines: ['device'] });
    expect(result).toMatchObject({ source: 'on_device', value: { act: 'reply', say: 'Sure, go ahead and run it.' } });
    expect(lm.brainBases).toHaveLength(1);
  });
});
