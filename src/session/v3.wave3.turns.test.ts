// Fix wave 3, the turn side: the assembler, hearing, the echo filter and the interviewer's voice.
// Each test names the verifier finding (TT-*, ACC-*) or the lead's decision it covers, and fails on
// the build before the wave (05da732).

import { describe, expect, it } from 'vitest';
import { DEFAULT_ROUTING } from '@/contracts';
import type { PolicyEvent } from '@/contracts';
import { answered } from './testkit/fakes';
import { candidateLines, goTo, setupV3, speak, speakPromoted } from './testkit/v3';
import type { Track } from './testkit/v3';
import { AFTER_PLAYBACK_MS, WORDLESS_CLOSE_MS } from './turns';

type TurnEvent = Extract<PolicyEvent, { kind: 'turn' }>;
const turnsOf = (events: PolicyEvent[]): TurnEvent[] => events.filter((e): e is TurnEvent => e.kind === 'turn');
const floorsOf = (events: PolicyEvent[]) => events.filter((e): e is Extract<PolicyEvent, { kind: 'floor' }> => e.kind === 'floor');
const FLOOR = DEFAULT_ROUTING.floor;
const POLL_SEC = 0.15;

describe('TT-M2: a final that only confirms the shown words does not restart the silence clock', () => {
  const cases = [
    { ending: 'addressed', draft: 'can I assume the coins are positive', closeMs: FLOOR.addressedMs },
    { ending: 'complete', draft: 'I will use a table of size amount plus one', closeMs: FLOOR.completeMs },
    { ending: 'dangling', draft: 'so we fill the table with', closeMs: FLOOR.danglingMs },
  ] as const;
  for (const c of cases) {
    it(`TT-M2: ${c.ending} ending closes ${c.closeMs} ms after the last voice, with the final 800 ms late`, async () => {
      const h = setupV3('R');
      h.policy.onTurn({ move: 'ack', say: 'Okay.' });
      await h.start();
      await speakPromoted(h, { startedAt: 10, endedAt: 12, draft: c.draft });
      await goTo(h, 25);
      const [turn] = turnsOf(h.policy.events);
      expect(turn?.turn.draft).toBe(c.draft);
      expect(turn?.at).toBeGreaterThanOrEqual(12 + c.closeMs / 1000);
      expect(turn?.at).toBeLessThanOrEqual(12 + c.closeMs / 1000 + POLL_SEC);
    });
  }
});

describe('TT-M3: the echo of a line whose final arrives after the line ended is not a turn', () => {
  it('TT-M3: the promoted echo of the opening is dropped; the candidate speaking afterwards is heard', async () => {
    const h = setupV3('R', { headphones: true });
    const LINE = 'Given a list of coin values and an amount, return the fewest coins that make the amount.';
    h.policy.on('start', { move: 'opening', say: LINE });
    h.policy.onTurn({ move: 'ack', say: 'Okay.' });
    h.speaker.auto = false;
    await h.start();
    await goTo(h, 1);
    const echo = 'given a list of coin values and an amount return the fewest coins';
    h.speech.interim(echo);
    await goTo(h, 5);
    h.speaker.finish();
    // The speech layer promotes the still interim 800 ms after the words stopped.
    await goTo(h, 5.8);
    h.speech.segment(echo);
    h.speech.interim('');
    h.speaker.auto = true;
    await goTo(h, 12);
    expect(h.policy.count('turn')).toBe(0);
    expect(candidateLines(h)).toHaveLength(0);
    // One line was echoed: the headphones box is still trusted.
    expect(h.view().headphones).not.toBe(false);

    await speak(h, { startedAt: 14, endedAt: 15, draft: 'can the amount be zero' });
    await goTo(h, 20);
    expect(turnsOf(h.policy.events).map((e) => e.turn.draft)).toEqual(['can the amount be zero']);
  });
});

describe.each(['S', 'R'] as const)('TT-M4: a Chinese hold inside an open turn, track %s', (track: Track) => {
  it(`TT-M4: keeps the English said before the hold, and never hears the held audio (${track})`, async () => {
    const h = setupV3(track);
    h.speech.flushOnZhPause = true;
    h.policy.onTurn({ move: 'ack', say: 'Okay.' });
    await h.start();
    await goTo(h, 10);
    h.speech.voiceOn();
    h.speech.interim('so for the base case I set dp of zero to');
    await goTo(h, 12);
    h.speech.voiceOff();
    await goTo(h, 12.3);
    h.actions.zhBegin();
    await goTo(h, 15);
    h.actions.zhEnd();
    await goTo(h, 15.5);
    h.speech.voiceOn();
    h.speech.interim('zero');
    await goTo(h, 16);
    h.speech.voiceOff();
    h.speech.segment('zero');
    h.speech.interim('');
    await goTo(h, 30);
    const turns = turnsOf(h.policy.events);
    expect(turns.map((e) => e.turn.draft)).toEqual(['so for the base case I set dp of zero to zero']);
    // No clip of the turn covers any of the hold (12.3 s to 15 s).
    for (const clip of h.speech.clips) expect(clip.to <= 12_300 || clip.from >= 15_000, JSON.stringify(clip)).toBe(true);
    if (track === 'S') expect(h.speech.clips.length).toBeGreaterThan(0);
  });
});

describe('TT-M5: speculative hearing uses the close\'s clip rule and staleness, and a short result is refused', () => {
  it('TT-M5: words without voice activity: the clip reaches the last word, and changed words make an attempt stale', async () => {
    const h = setupV3('S');
    h.policy.onTurn({ move: 'ack', say: 'Okay.' });
    await h.start();
    await goTo(h, 10);
    h.speech.interim('so I will');
    await goTo(h, 11);
    h.speech.interim('so I will use a table of size amount plus one');
    await goTo(h, 12);
    h.speech.interim('so I will use a table of size amount plus one and fill it bottom up');
    await goTo(h, 25);
    const last = h.speech.clips.at(-1);
    expect(last?.to).toBeGreaterThanOrEqual(12_000);
    // Each attempt that heard less than the words on show was dropped, not reused.
    const used = h.ai.callsOf('hearTurn').length;
    expect(used).toBeGreaterThanOrEqual(1);
    expect(h.policy.count('turn')).toBe(1);
  });

  it('TT-M5: a hearing result with far fewer words than the draft does not replace it (English and Mandarin)', async () => {
    const h = setupV3('S');
    h.policy.onTurn({ move: 'ack', say: 'Okay.' });
    let next = 'okay';
    h.ai.on('hearTurn', () => answered({ text: next, lang: 'en', original: null }, { source: 'on_device' }));
    await h.start();
    const long = 'so I will use a table of size amount plus one and fill it from the bottom up';
    await speak(h, { startedAt: 10, endedAt: 14, draft: long });
    await goTo(h, 20);
    expect(turnsOf(h.policy.events)[0]?.turn.text).toBe(long);

    // Mandarin has no spaces: a long English meaning of a short Han draft is not "fewer words".
    next = 'I think we can use dynamic programming for this problem';
    await speak(h, { startedAt: 30, endedAt: 33, draft: '我觉得可以用动态规划来做这个题目' });
    await goTo(h, 45);
    expect(turnsOf(h.policy.events)[1]?.turn.text).toBe(next);
  });
});

describe('TT-M6: a wordless turn (decision 3, the turn side)', () => {
  it(`TT-M6: a turn the VAD opened with no words closes after ${WORDLESS_CLOSE_MS} ms of quiet and is discarded`, async () => {
    const h = setupV3('R');
    await h.start();
    await goTo(h, 10);
    h.speech.voiceOn();
    await goTo(h, 10.2);
    h.speech.voiceOff();
    await goTo(h, 10.2 + WORDLESS_CLOSE_MS / 1000 + POLL_SEC);
    expect(h.view().turnOpen).toBe(false);
    // Wave 4 (TT-M6 rest): a noise never counts as the candidate taking the floor.
    expect(floorsOf(h.policy.events).some((e) => e.open)).toBe(false);
    await goTo(h, 20);
    expect(h.policy.count('turn')).toBe(0);
    expect(candidateLines(h)).toHaveLength(0);
  });

  it(`TT-M6: no turn opens by voice alone within ${AFTER_PLAYBACK_MS} ms after a line ends; voice that goes on does open one`, async () => {
    const h = setupV3('R', { headphones: true });
    h.policy.on('start', { move: 'opening', say: 'Here is the problem.' });
    h.speaker.auto = false;
    await h.start();
    await goTo(h, 5);
    h.speaker.finish();
    await goTo(h, 5.1);
    // The loudspeaker's tail.
    h.speech.voiceOn();
    await goTo(h, 5.2);
    h.speech.voiceOff();
    await goTo(h, 7);
    expect(floorsOf(h.policy.events)).toHaveLength(0);

    // The candidate starts talking right as a line ends and goes on.
    h.policy.onTurn({ move: 'ack', say: 'Yes, that works.' });
    h.actions.say('Is that okay?');
    await goTo(h, 9);
    expect(h.speaker.playing).toBe(true);
    h.speaker.finish();
    await h.settle();
    h.speech.voiceOn();
    await goTo(h, 9.6);
    expect(h.view().turnOpen).toBe(true);
    h.speech.voiceOff();
  });
});

describe('TT-m2: late-final de-duplication needs an overlap of two words', () => {
  it('TT-m2: a new turn that starts with the closed turn\'s last word keeps it', async () => {
    const h = setupV3('R');
    await h.start();
    await speak(h, { startedAt: 5, endedAt: 6, draft: 'so we start from zero is that right' });
    await goTo(h, 8);
    await speak(h, { startedAt: 9, endedAt: 11, draft: 'right so then we fill the table' });
    await goTo(h, 20);
    expect(turnsOf(h.policy.events).map((e) => e.turn.draft)).toEqual(['so we start from zero is that right', 'right so then we fill the table']);
  });
});

describe('TT-m3: the 45 s cap keeps the pieces that were heard', () => {
  it('TT-m3: the second piece misses: the first piece\'s words stay, the rest comes from the draft', async () => {
    const h = setupV3('S');
    h.policy.onTurn({ move: 'ack', say: 'Okay.' });
    let calls = 0;
    h.ai.on('hearTurn', () => {
      calls += 1;
      if (calls === 1) return answered({ text: 'first part heard by the model', lang: 'en', original: null }, { source: 'on_device' });
      throw new Error('the second piece missed');
    });
    await h.start();
    await goTo(h, 10);
    h.speech.voiceOn();
    const words = Array.from({ length: 20 }, (_, i) => `w${i}`);
    h.speech.interim(words.slice(0, 10).join(' '));
    await goTo(h, 40);
    h.speech.interim(words.join(' '));
    await goTo(h, 10 + FLOOR.maxTurnMs / 1000 + 0.2);
    h.speech.voiceOff();
    await goTo(h, 70);
    const [turn] = turnsOf(h.policy.events);
    expect(turn?.turn.closedBy).toBe('cap');
    expect(calls).toBe(2);
    expect(turn?.turn.text.startsWith('first part heard by the model ')).toBe(true);
    expect(turn?.turn.text.endsWith('w19')).toBe(true);
    expect(turn?.turn.text).not.toContain('w0 ');
  });
});

describe('TT-m6: an empty draft with enough voice is heard before it is discarded', () => {
  it('TT-m6: S: 500 ms of voice the recogniser missed, heard as "yes": a turn', async () => {
    const h = setupV3('S');
    // Wave 5, decision 2: only an answer to a pending question is heard from voice alone.
    h.policy.state = { ...h.policy.state, pending: 'otherCases' };
    h.policy.onTurn({ move: 'ack', say: 'Okay.' });
    h.ai.on('hearTurn', () => answered({ text: 'yes', lang: 'en', original: null }, { source: 'on_device' }));
    await h.start();
    await goTo(h, 10);
    h.speech.voiceOn();
    await goTo(h, 10.5);
    h.speech.voiceOff();
    await goTo(h, 16);
    expect(turnsOf(h.policy.events).map((e) => e.turn.text)).toEqual(['yes']);
    expect(candidateLines(h)[0]).toMatchObject({ text: 'yes', stage: 'heard' });
  });

  it('TT-m6: under 300 ms of voice is not worth hearing: discarded, nothing heard', async () => {
    const h = setupV3('S');
    await h.start();
    await goTo(h, 10);
    h.speech.voiceOn();
    await goTo(h, 10.2);
    h.speech.voiceOff();
    await goTo(h, 16);
    expect(h.ai.callsOf('hearTurn')).toHaveLength(0);
    expect(h.policy.count('turn')).toBe(0);
  });
});

describe('ACC-M1 (second bullet): a pending complexity question closes at 2.5 s unless the text has complexity words', () => {
  it('ACC-M1: an explanation with no complexity words waits 2.5 s; a complexity claim closes at 1.2 s; other asks keep 1.2 s', async () => {
    const h = setupV3('R');
    h.policy.state = { ...h.policy.state, pending: 'complexity' };
    await h.start();
    await speak(h, { startedAt: 10, endedAt: 12, draft: 'so dp of i means the smallest number of coins for that amount' });
    await goTo(h, 20);
    let turns = turnsOf(h.policy.events);
    expect(turns[0]?.at).toBeGreaterThanOrEqual(12 + FLOOR.completeMs / 1000);
    expect(turns[0]?.at).toBeLessThanOrEqual(12 + FLOOR.completeMs / 1000 + POLL_SEC);

    await speak(h, { startedAt: 30, endedAt: 32, draft: 'it runs in linear time in the amount times the coins' });
    await goTo(h, 40);
    turns = turnsOf(h.policy.events);
    expect(turns[1]?.at).toBeLessThanOrEqual(32 + FLOOR.addressedMs / 1000 + POLL_SEC);

    h.policy.state = { ...h.policy.state, pending: 'otherCases' };
    await speak(h, { startedAt: 50, endedAt: 52, draft: 'an empty list of coins and an amount of zero' });
    await goTo(h, 60);
    turns = turnsOf(h.policy.events);
    expect(turns[2]?.at).toBeLessThanOrEqual(52 + FLOOR.addressedMs / 1000 + POLL_SEC);
  });
});

describe('decisions 1 and 2: the interviewer\'s voice', () => {
  const CODE_LINE = 'How long is `dp` there, and which index on that line reaches past its end?';

  async function session(mode: 'private' | 'hybrid', extra: { cloudMode?: boolean } = {}) {
    const h = setupV3('R', { interviewMode: mode, ...extra });
    h.policy.on('start', { move: 'opening', say: 'Here is the problem. Return the fewest coins.' });
    h.policy.onText('repeat', { move: 'repeat', replayRate: 1 });
    h.policy.onText('brain', { move: 'answer', say: 'Sure: `dp[0]` is zero.', words: 'brain' });
    h.policy.onText('crash', { move: 'probe', say: CODE_LINE, words: 'bank' });
    await h.start();
    h.actions.say('why does it crash');
    await goTo(h, 5);
    h.actions.say('a brain question');
    await goTo(h, 10);
    h.actions.say('could you repeat that');
    await goTo(h, 15);
    const line = h.view().lines.find((l) => l.who === 'interviewer' && l.text === CODE_LINE);
    if (line) {
      h.actions.replay(line.id);
      h.actions.replay(line.id, 0.75);
    }
    await goTo(h, 20);
    return { h, line };
  }

  it('decision 1: private mode: every line, Replay, Slower and "repeat that" included, is localOnly; nothing is prefetched', async () => {
    const { h, line } = await session('private');
    expect(line).toBeDefined();
    const spoken = h.speaker.spoken;
    // opening, bank line, brain line, repeat, Replay, Slower
    expect(spoken.length).toBeGreaterThanOrEqual(6);
    for (const s of spoken) expect(s.opts?.localOnly, s.text).toBe(true);
    expect(h.speaker.prefetched).toEqual([]);
  });

  it('decision 1: hybrid mode: a line that quotes code goes to the cloud voice like any other', async () => {
    const { h } = await session('hybrid');
    const spoken = h.speaker.spoken;
    expect(spoken.length).toBeGreaterThanOrEqual(6);
    for (const s of spoken) expect(s.opts?.localOnly, s.text).not.toBe(true);
    expect(h.speaker.prefetched.length).toBeGreaterThan(0);
  });

  it('decision 1: private mode in cloud mode (no on-device model, consent given) may use the cloud voice', async () => {
    const { h } = await session('private', { cloudMode: true });
    expect(h.speaker.spoken.some((s) => s.opts?.localOnly !== true)).toBe(true);
  });

  it('decision 2: the speaker never gets a backtick; the transcript keeps them', async () => {
    const { h } = await session('hybrid');
    for (const s of h.speaker.spoken) expect(s.text).not.toContain('`');
    for (const batch of h.speaker.prefetched) for (const text of batch) expect(text).not.toContain('`');
    expect(h.interviewerLines()).toContain(CODE_LINE);
    expect(h.speaker.texts()).toContain(CODE_LINE.replace(/`/g, ''));
  });
});
