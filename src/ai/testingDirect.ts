// Shared rig of the direct-runner tests (direct.test.ts, direct.hear.test.ts): a client on fake
// device and cloud ports with manual timers, with the device brain leg turned on.

import { AiMissError } from '@/contracts';
import type { AiClient, TaskIO } from '@/contracts';
import { createClient } from './client';
import { moment } from './evidence/brainMoments';
import { FakePort, ManualTimers, json, routingWith, testWorld } from './testing';
import type { TestWorld } from './testing';
import { FakeLanguageModel, clip } from './testingDevice';

export type HearIn = TaskIO['hearTurn']['in'];

export interface Rig {
  world: TestWorld;
  port: FakePort;
  timers: ManualTimers;
  lm: FakeLanguageModel;
  client: AiClient;
}

export function rig(state: Partial<TestWorld['state']> = {}): Rig {
  // These tests are about the device brain leg, which is off by default since wave 4
  // (routing.deviceBrain; direct.wave4.test.ts covers the off case).
  const world = testWorld({ routing: routingWith({ deviceBrain: true }), ...state });
  const port = new FakePort();
  const timers = new ManualTimers();
  const lm = new FakeLanguageModel();
  return { world, port, timers, lm, client: createClient(world.deps, port, timers, lm) };
}

export const BRAIN_IN = moment('run-first').input;
export const RUN_IT = json({
  heard: BRAIN_IN.turn.heard, kind: 'willRun', also: [], answersPending: false, approachId: 'none', approachQuality: 'unclear', time: '', space: '',
  edgeIds: [], answerValue: '', lineRefs: [], act: 'reply', say: 'Sure, go ahead and run it.', intent: 'ack',
});

export const HEAR_IN: HearIn = { audio: clip(), durationMs: 4000, vocabulary: ['coins', 'amount', 'dp of i'], purpose: 'turn' };

export async function missOf(promise: Promise<unknown>): Promise<AiMissError> {
  try {
    await promise;
  } catch (err) {
    if (err instanceof AiMissError) return err;
    throw err;
  }
  throw new Error('expected a miss');
}
