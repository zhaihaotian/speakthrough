// Wave 5, session package, the voice and the turn assembler: silent lines (decision 3), the echo
// tail only with an open microphone (decision 4), short-lived wordless turns (decision 2), one
// voice-list question per interview (speech-review m1), the 45 s cap during a Chinese hold (N-m6)
// and the late-final check (turns-review m2). Each test fails on the wave-5 baseline (e17c83f).

import { describe, expect, it } from 'vitest';
import type { PolicyEvent } from '@/contracts';
import { answered } from './testkit/fakes';
import { candidateLines, goTo, setupV3, speak } from './testkit/v3';
import { TEXT_ONLY_NOTE } from './voice';

type TurnEvent = Extract<PolicyEvent, { kind: 'turn' }>;
const turnsOf = (events: PolicyEvent[]): TurnEvent[] => events.filter((e): e is TurnEvent => e.kind === 'turn');
const QUESTION = 'Would you go top down or bottom up?';

/**
 * The verifier's probe (wave 4, M1): private mode, no headphones; the interviewer asks a choice
 * question and the candidate says "bottom up" at once, which the restarting recogniser misses.
 */
async function bottomUp(opts: { hasDeviceVoice: boolean; headphones?: boolean }) {
  const h = setupV3('S', { interviewMode: 'private', ...(opts.headphones ? { headphones: true } : {}) });
  h.speaker.hasDeviceVoice = opts.hasDeviceVoice;
  h.ai.on('hearTurn', () => answered({ text: 'bottom up', lang: 'en', original: null }, { source: 'on_device', latencyMs: 300 }));
  h.policy.on('start', { move: 'opening', say: 'Hi.' });
  let n = 0;
  h.policy.onTurn(() => {
    n += 1;
    if (n === 1) {
      h.policy.state = { ...h.policy.state, pending: 'approach' };
      return { move: 'answer', say: QUESTION };
    }
    return { move: 'ack', say: 'Okay, bottom up.' };
  });
  await h.start();
  await goTo(h, 2);
  h.actions.say('which way should I fill the table');
  await goTo(h, 4);
  const pausesBefore = h.speech.log.filter((x) => x === 'pause:tts').length;
  h.speech.voiceOn();
  await goTo(h, 4.5);
  h.speech.voiceOff();
  await goTo(h, 12);
  return { h, pausesBefore };
}

describe('M1 / decision 3: a line that makes no sound runs no playback machinery', () => {
  it('M1: text-only private mode: "bottom up" right after the question is heard and answered; the microphone is never paused', async () => {
    const { h, pausesBefore } = await bottomUp({ hasDeviceVoice: false });
    expect(h.systemLines()).toContain(TEXT_ONLY_NOTE);
    expect(turnsOf(h.policy.events).map((e) => e.turn.text)).toEqual(['which way should I fill the table', 'bottom up']);
    expect(h.interviewerLines()).toContain('Okay, bottom up.');
    expect(pausesBefore).toBe(0);
    expect(h.speech.log.filter((x) => x.startsWith('pause:tts') || x.startsWith('resume:tts'))).toEqual([]);
  });

  it('decision 3: voice right after a silent line opens a turn at once (no 300 ms loudspeaker wait)', async () => {
    const h = setupV3('R', { interviewMode: 'private' });
    h.speaker.hasDeviceVoice = false;
    h.policy.on('start', { move: 'opening', say: 'Hi.' });
    h.policy.onTurn({ move: 'answer', say: QUESTION });
    await h.start();
    await goTo(h, 2);
    h.actions.say('which way');
    await h.settle();
    expect(h.interviewerLines()).toContain(QUESTION);
    h.speech.voiceOn();
    await h.settle();
    expect(h.view().turnOpen).toBe(true);
    h.speech.voiceOff();
  });

  it('decision 3: a muted voice pauses no microphone and shows no "speaking"', async () => {
    const h = setupV3('R', { voiceMuted: true });
    h.policy.on('start', { move: 'opening', say: 'Hi.' });
    h.policy.onTurn({ move: 'answer', say: QUESTION });
    await h.start();
    h.actions.say('which way');
    await goTo(h, 3);
    expect(h.interviewerLines()).toEqual(['Hi.', QUESTION]);
    expect(h.speech.log.filter((x) => x === 'pause:tts')).toEqual([]);
    expect(h.view().mic).not.toBe('speaking');
  });
});

describe('decision 4: a short answer is an echo only if the loudspeaker could be heard', () => {
  it('decision 4: device voice, no headphones (microphone paused while it played): "bottom up" is the answer', async () => {
    const { h } = await bottomUp({ hasDeviceVoice: true });
    expect(h.speech.log).toContain('pause:tts');
    expect(turnsOf(h.policy.events).map((e) => e.turn.text)).toEqual(['which way should I fill the table', 'bottom up']);
    expect(h.interviewerLines()).toContain('Okay, bottom up.');
  });

  it('decision 4: device voice with headphones (the line played into an open microphone): the same words are its tail', async () => {
    const { h } = await bottomUp({ hasDeviceVoice: true, headphones: true });
    expect(turnsOf(h.policy.events).map((e) => e.turn.text)).toEqual(['which way should I fill the table']);
  });
});

describe('speech-review m1: the voice list is asked about once per interview', () => {
  it('m1: private mode asks deviceVoice() once, and with none never hands a line to the speaker', async () => {
    const h = setupV3('R', { interviewMode: 'private' });
    h.speaker.hasDeviceVoice = false;
    let asked = 0;
    h.speaker.deviceVoice = () => { asked += 1; return Promise.resolve(false); };
    h.policy.on('start', { move: 'opening', say: 'Hi.' });
    h.policy.onTurn({ move: 'ack', say: 'Okay.' });
    await h.start();
    for (const at of [2, 4, 6]) {
      await goTo(h, at);
      h.actions.say(`question at ${at}`);
    }
    await goTo(h, 10);
    expect(asked).toBe(1);
    expect(h.interviewerLines().length).toBe(4);
    expect(h.speaker.spoken).toEqual([]);
  });

  it('m1: a voice list that never answers costs one wait, not one per line', async () => {
    const h = setupV3('R', { interviewMode: 'private' });
    h.speaker.deviceVoice = () => new Promise<boolean>(() => {});
    h.policy.on('start', { move: 'opening', say: 'Hi.' });
    h.policy.onTurn({ move: 'ack', say: 'Okay.' });
    await h.start();
    await goTo(h, 5);
    const spokenAt = () => h.policy.events.filter((e) => e.kind === 'spoken').map((e) => e.at);
    expect(spokenAt()).toHaveLength(1);
    h.actions.say('a question');
    await h.settle();
    await goTo(h, 5.1);
    expect(spokenAt()).toHaveLength(2);
    expect(spokenAt()[1]).toBeLessThan(5.2);
    expect(h.systemLines()).toContain(TEXT_ONLY_NOTE);
  });
});

describe('m1 / decision 2: a wordless turn is short-lived', () => {
  it('m1: voice 10-40 s with no word is discarded; words at 40 s start a turn at about 39.5 s with no model call', async () => {
    const h = setupV3('S', { interviewMode: 'private' });
    h.policy.onTurn({ move: 'ack', say: 'Okay.' });
    await h.start();
    await goTo(h, 10);
    h.speech.voiceOn();
    await goTo(h, 17);
    expect(h.view().turnOpen).toBe(false);
    await goTo(h, 40);
    h.speech.interim('can the amount be zero');
    await goTo(h, 41);
    h.speech.segment('can the amount be zero');
    h.speech.interim('');
    h.speech.voiceOff();
    await goTo(h, 48);
    const [turn] = turnsOf(h.policy.events);
    expect(turn?.turn.text).toBe('can the amount be zero');
    expect(turn?.turn.startedAt).toBeGreaterThanOrEqual(39.4);
    for (const call of h.ai.callsOf('hearTurn')) expect(await call.input.audio.text()).toMatch(/^39\d+-/);
  });

  it('decision 2: a late first word in a turn that was wordless for 4 s starts the turn at that word', async () => {
    const h = setupV3('R');
    await h.start();
    await goTo(h, 10);
    h.speech.voiceOn();
    await goTo(h, 14);
    h.speech.interim('so');
    await goTo(h, 15);
    h.speech.segment('so I use a table');
    h.speech.interim('');
    h.speech.voiceOff();
    await goTo(h, 22);
    const [turn] = turnsOf(h.policy.events);
    expect(turn?.turn.startedAt).toBeGreaterThanOrEqual(13);
    expect(turn?.turn.startedAt).toBeLessThan(14);
  });

  it('decision 2: with no question pending, 500 ms of wordless voice is dropped without a model call', async () => {
    const h = setupV3('S');
    await h.start();
    await goTo(h, 10);
    h.speech.voiceOn();
    await goTo(h, 10.5);
    h.speech.voiceOff();
    await goTo(h, 16);
    expect(h.ai.callsOf('hearTurn')).toHaveLength(0);
    expect(candidateLines(h)).toHaveLength(0);
  });

  it('decision 2: under a pending question, 4 s of wordless voice is not a missed short answer: no model call', async () => {
    const h = setupV3('S');
    h.policy.state = { ...h.policy.state, pending: 'otherCases' };
    await h.start();
    await goTo(h, 10);
    h.speech.voiceOn();
    await goTo(h, 14);
    h.speech.voiceOff();
    await goTo(h, 20);
    expect(h.ai.callsOf('hearTurn')).toHaveLength(0);
    expect(h.policy.count('turn')).toBe(0);
  });
});

describe('N-m6: the 45 s cap never closes a turn during a Chinese hold', () => {
  it('N-m6: a long turn passes 45 s while the hold key is down; it closes only after the hold', async () => {
    const h = setupV3('R');
    h.policy.onTurn({ move: 'ack', say: 'Okay.' });
    await h.start();
    await goTo(h, 10);
    h.speech.voiceOn();
    h.speech.interim('so first I build the table and');
    for (let t = 12; t <= 40; t += 2) {
      await goTo(h, t);
      h.speech.interim(`so first I build the table and then step ${t}`);
    }
    await goTo(h, 42);
    h.actions.zhBegin();
    await goTo(h, 60);
    expect(h.view().turnOpen).toBe(true);
    expect(h.policy.count('turn')).toBe(0);
    h.actions.zhEnd();
    await goTo(h, 61);
    expect(h.view().turnOpen).toBe(false);
    h.speech.voiceOff();
  });
});

describe('turns-review m2: the late-final check after a line that was already playing', () => {
  it('m2: a late final of a turn closed while a protected line played is not a new turn', async () => {
    const h = setupV3('R', { headphones: true });
    h.policy.on('start', { move: 'opening', say: 'Here is the problem. Return the fewest coins that make the amount.' });
    h.policy.onTurn({ move: 'ack', say: 'Okay.' });
    h.speaker.auto = false;
    await h.start();
    await speak(h, { startedAt: 2, endedAt: 3, draft: 'can the amount be zero' });
    await goTo(h, 5);
    expect(h.speaker.playing).toBe(true);
    expect(h.view().turnOpen).toBe(false);
    // The recogniser's revised final of the same words, while the opening still plays.
    h.speech.final('can the amount be zero');
    await goTo(h, 12);
    expect(candidateLines(h).map((l) => l.text)).toEqual(['can the amount be zero']);
  });
});
