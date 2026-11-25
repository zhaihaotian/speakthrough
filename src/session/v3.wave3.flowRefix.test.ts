// v0.3 session, fix wave 3 re-review (flow package): a device is demoted only after fair tries,
// a typed turn drops stale unprompted lines on a real clock, Ask survives hearing that finds only
// filler, and the closing line said because time ran out waits for the quiet.

import { describe, expect, it } from 'vitest';
import { AiMissError } from '@/contracts';
import type { BrainVerdict, PolicyEvent } from '@/contracts';
import type { SessionCore } from './core';
import { scriptedBrainTurn } from './fixtures/evidenceCoinChange';
import { createOutbox } from './outbox';
import { answered, defer } from './testkit/fakes';
import { goTo, setupV3, speak } from './testkit/v3';
import type { Voice } from './voice';

type TurnEvent = Extract<PolicyEvent, { kind: 'turn' }>;
type Spoken = Extract<PolicyEvent, { kind: 'spoken' }>;
const turnsOf = (events: PolicyEvent[]): TurnEvent[] => events.filter((e): e is TurnEvent => e.kind === 'turn');

function verdict(heard: string): BrainVerdict {
  const scripted = scriptedBrainTurn(2);
  if (!scripted) throw new Error('the fixture has no scripted brain turn for segment 2');
  return { ...scripted.verdict, heard, say: 'There are at most twelve coin values.' };
}

function brainSession() {
  // The device as a second engine is the routing.deviceBrain=true path (wave 4, decision 1).
  const h = setupV3('R', { interviewMode: 'hybrid', routing: { deviceBrain: true } });
  h.policy.briefPatch = { callBrain: true, mustReply: true };
  return h;
}

async function oneTurn(h: ReturnType<typeof brainSession>, at: number, words: string): Promise<TurnEvent | undefined> {
  await speak(h, { startedAt: at, endedAt: at + 1, draft: words });
  await goTo(h, at + 6);
  return turnsOf(h.policy.events).at(-1);
}

describe('minor-1: the device is demoted only after fair tries', () => {
  it('device timeouts in the cloud\'s left-over time do not move later turns to the rules', async () => {
    const h = brainSession();
    h.ai.on('interviewerTurn', (_input, opts) => {
      if (opts?.engines?.[0] === 'cloud') throw new AiMissError('interviewerTurn', 'cloud', 'badOutput', 'miss');
      throw new AiMissError('interviewerTurn', 'device', 'timeout', 'deadline');
    });
    await h.start();
    await oneTurn(h, 10, 'Is that okay');
    await oneTurn(h, 20, 'What do you mean');
    expect(h.view().interviewer).toMatchObject({ engine: 'device', lastSwitch: { from: 'cloud', to: 'device', reason: 'misses' } });
  });

  it('a device demoted before the cloud came back is tried again at the next cloud outage, once its retry time passed', async () => {
    const h = brainSession();
    // Wave 9, decision 2: while the cloud is off a turn that owes a reply still tries it; only
    // optional turns (maySpeak, no reply owed) wait for the retry time, so these turns are optional.
    h.policy.briefPatch = { callBrain: true, mustReply: false, maySpeak: true, addressed: false };
    let cloud: 'ok' | 'quota' = 'quota';
    let device: 'ok' | 'timeout' = 'timeout';
    h.ai.on('interviewerTurn', (input, opts) => {
      const engine = opts?.engines?.[0];
      if (engine === 'cloud' && cloud === 'quota') throw new AiMissError('interviewerTurn', 'cloud', 'quota', '429');
      if (engine === 'device' && device === 'timeout') throw new AiMissError('interviewerTurn', 'device', 'timeout', 'deadline');
      return answered(verdict(input.turn.heard), { source: engine === 'cloud' ? 'cloud' : 'on_device' });
    });
    await h.start();
    await oneTurn(h, 10, 'Is that okay');
    await oneTurn(h, 20, 'What do you mean');
    await oneTurn(h, 30, 'Can the amount be zero?');
    expect(h.view().interviewer).toMatchObject({ engine: 'rules', lastSwitch: { from: 'device', to: 'rules' } });
    cloud = 'ok';
    const back = await oneTurn(h, 80, 'Is that right?');
    expect(back?.brain?.engine).toBe('cloud');
    cloud = 'quota';
    device = 'ok';
    const later = await oneTurn(h, 100, 'Should I return minus one?');
    expect(later?.brain?.engine).toBe('device');
    expect(h.view().interviewer?.engine).toBe('device');
  });
});

describe('minor-2: a typed turn on a clock that moves', () => {
  it('drops the unprompted line that waited before it, although the clock moved between open and close', () => {
    // performance.now() moves between turnOpened() and the typed turn entering the pipeline.
    let t = 0;
    const told: Spoken[] = [];
    let pipeline = false;
    const core = {
      timers: { now: () => (t += 0.25), every: () => () => {}, after: () => () => {} },
      store: { update: () => {} },
      live: () => true,
      alive: () => true,
      secAt: (ms: number) => ms / 1000,
      addLine: () => ({}),
      deps: { routing: () => ({ floor: { unpromptedQuietMs: 2500, unpromptedGiveUpMs: 60_000 } }) },
    } as unknown as SessionCore;
    const voice = { speak: () => new Promise(() => {}) } as unknown as Voice;
    const outbox = createOutbox(core, voice, {
      openTurn: () => 'none', inPipeline: () => pipeline, quietMs: () => 0, tell: (e) => told.push(e),
    });
    void outbox.push({
      move: 'askApproachFirst', text: 'Before you code, can you walk me through your approach?', words: 'bank', source: 'bank',
      latencyMs: null, hintLevel: null, unprompted: true, localOnly: false, protect: false,
    });
    outbox.turnOpened();
    pipeline = true;
    outbox.pump();
    expect(told.map((e) => e.outcome)).toEqual(['dropped']);
  });
});

describe('minor-4: Ask and hearing that finds only filler', () => {
  it('a turn Ask was pressed for is answered with the recogniser\'s words when hearing returns only filler', async () => {
    const h = setupV3('S');
    const hearGate = defer<void>();
    h.ai.on('hearTurn', async () => {
      await hearGate.promise;
      return answered({ text: 'uh', lang: 'en', original: null }, { source: 'on_device' });
    });
    await h.start();
    await speak(h, { startedAt: 10, endedAt: 12, draft: 'so the amount can be zero' });
    await goTo(h, 15);
    expect(h.view().turnOpen).toBe(false);
    h.actions.ask();
    hearGate.resolve();
    await goTo(h, 20);
    const turns = turnsOf(h.policy.events);
    expect(turns.map((e) => [e.turn.text, e.turn.closedBy])).toEqual([['so the amount can be zero', 'ask']]);
  });
});

describe('minor-5: the closing line said because time ran out', () => {
  it('waits for the quiet after the candidate stops, like any unprompted line', async () => {
    const h = setupV3('R');
    const CLOSING = 'We are out of time. Thank you for today.';
    h.routing.floor = { ...h.routing.floor, unpromptedQuietMs: 6000 };
    await h.start();
    await goTo(h, 10);
    h.speech.voiceOn();
    h.speech.interim('so the loop');
    await goTo(h, 12);
    h.speech.segment('so the loop goes over every amount');
    h.speech.interim('');
    h.speech.voiceOff();
    h.policy.on('tick', { move: 'ack', say: CLOSING, effects: ['finish'], unprompted: true }, { once: true });
    await goTo(h, 16.5);
    expect(h.speaker.texts()).not.toContain(CLOSING);
    await goTo(h, 25);
    expect(h.speaker.texts()).toContain(CLOSING);
    expect(h.view().status).not.toBe('live');
  });
});
