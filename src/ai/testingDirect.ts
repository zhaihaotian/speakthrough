// Shared rig of the hearing tests (direct.*.test.ts): a client on fake device and cloud ports with
// manual timers, and a hearTurn input for the Nano engine.

import { AiMissError } from '@/contracts';
import type { AiClient, HearingNotes, TaskIO } from '@/contracts';
import { createClient } from './client';
import { FakePort, ManualTimers, testWorld } from './testing';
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
  const world = testWorld(state);
  const port = new FakePort();
  const timers = new ManualTimers();
  const lm = new FakeLanguageModel();
  return { world, port, timers, lm, client: createClient(world.deps, port, timers, lm) };
}

export const HEAR_IN: HearIn = { engine: 'nano', audio: clip(), durationMs: 4000, vocabulary: ['coins', 'amount', 'dp of i'], purpose: 'turn' };

/** What the session knows at Start: the problem and the words to listen for (the same as HEAR_IN's). */
export const HEARING_NOTES: HearingNotes = {
  title: 'Coin Change',
  statement: 'You are given coins of different denominations and a total amount. Return the fewest coins that make up that amount.',
  vocabulary: HEAR_IN.vocabulary,
};

export async function missOf(promise: Promise<unknown>): Promise<AiMissError> {
  try {
    await promise;
  } catch (err) {
    if (err instanceof AiMissError) return err;
    throw err;
  }
  throw new Error('expected a miss');
}
