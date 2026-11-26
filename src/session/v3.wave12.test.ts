// Wave 12, session decisions S1 to S5 (docs/briefs/iter2/wave12.md). Generic phrases only.

import { describe, expect, it } from 'vitest';
import { DEFAULT_ROUTING } from '@/contracts';
import type { PolicyEvent, TurnBrief } from '@/contracts';
import type { CoachLine } from './coaching';
import { COACHING_WAIT_MS, COACH_BEFORE_CHARS, COACH_MAX_TURNS, COACH_TEXT_CHARS, coachedTurns, coachingInput } from './coaching';
import { CLOUD_REPORT, answered, defer } from './testkit/fakes';
import { setup } from './testkit/harness';
import type { Harness } from './testkit/harness';
import { COIN_CHANGE, candidateLines, fakeBrain, goTo, setupV3, speak } from './testkit/v3';
import { chineseTurn, plausibleReading } from './turnText';

type TurnEvent = Extract<PolicyEvent, { kind: 'turn' }>;
const turnsOf = (h: Harness): TurnEvent[] => h.policy.events.filter((e): e is TurnEvent => e.kind === 'turn');
const MUST: Partial<TurnBrief> = { callBrain: true, mustReply: true, maySpeak: true, addressed: true };
const ATTEMPTS = DEFAULT_ROUTING.brain.attempts;

function hybrid(track: 'S' | 'R' = 'R', opts: Parameters<typeof setupV3>[1] = {}): Harness {
  const h = setupV3(track, { onDevice: 'unavailable', ...opts });
  h.policy.briefPatch = MUST;
  return h;
}

describe('S1: the last attempt is final; every attempt has a fresh brief', () => {
  it('the model hears final: true only on the last attempt, the turn events say finalAttempt, and each attempt gets its own brief', async () => {
    const h = hybrid();
    let n = 0;
    h.policy.briefPatch = () => {
      n += 1;
      return { ...MUST, secLeft: 100 + n };
    };
    const brain = fakeBrain(h, (_input, call) => ({ say: `Reply number ${call}.` }));
    h.policy.onTurn((e) => (e.finalAttempt === true ? { move: 'answer', say: e.brain?.verdict.say ?? null } : { unanswered: true, unansweredWhy: 'too long' }));
    await h.start();
    await speak(h, { startedAt: 10, endedAt: 11, draft: 'can the list be empty' });
    await goTo(h, 30);
    const expected = [...Array<boolean>(ATTEMPTS - 1).fill(false), true];
    expect(brain.finals).toEqual(expected);
    expect(turnsOf(h).map((t) => t.finalAttempt)).toEqual(expected);
    // A fresh brief per attempt: the policy may change it between attempts (P3).
    expect(brain.inputs.map((i) => i.brief.secLeft)).toEqual(expected.map((_, i) => 101 + i));
    expect(h.interviewerLines()).toEqual([`Reply number ${ATTEMPTS}.`]);
  });

  it('with one attempt in the routing, that attempt is final', async () => {
    const h = hybrid('R', { routing: { brain: { ...DEFAULT_ROUTING.brain, attempts: 1 } } });
    const brain = fakeBrain(h, () => ({ say: 'Yes, it can.' }));
    h.policy.onTurn((e) => ({ move: 'answer', say: e.brain?.verdict.say ?? null }));
    await h.start();
    await speak(h, { startedAt: 10, endedAt: 11, draft: 'can the list be empty' });
    await goTo(h, 20);
    expect(brain.finals).toEqual([true]);
    expect(turnsOf(h).map((t) => t.finalAttempt)).toEqual([true]);
  });

  it('an accepted first attempt is not final and is not asked again', async () => {
    const h = hybrid();
    const brain = fakeBrain(h, () => ({ say: 'Yes, it can.' }));
    h.policy.onTurn((e) => ({ move: 'answer', say: e.brain?.verdict.say ?? null }));
    await h.start();
    await speak(h, { startedAt: 10, endedAt: 11, draft: 'can the list be empty' });
    await goTo(h, 20);
    expect(brain.finals).toEqual([false]);
    expect(turnsOf(h).map((t) => t.finalAttempt)).toEqual([false]);
  });
});

describe('S2: the brain\'s reading becomes the line\'s text', () => {
  const DRAFT = 'can the lest be MT';
  const LOCAL = 'can the lest be empty';
  const READ = 'can the list be empty';

  function heardSession(): Harness {
    const h = hybrid('S');
    h.ai.on('hearTurn', () => answered({ text: LOCAL, lang: 'en', original: null }, { source: 'on_device' }));
    return h;
  }

  it('a plausible reading replaces the heard text; heardLocal keeps the on-device text; the report reads the corrected text', async () => {
    const h = heardSession();
    fakeBrain(h, () => ({ heard: READ, say: 'Yes, it can.' }));
    h.policy.onTurn((e) => ({ move: 'answer', say: e.brain?.verdict.say ?? null }));
    await h.start();
    await speak(h, { startedAt: 10, endedAt: 12, draft: DRAFT });
    await goTo(h, 20);
    expect(candidateLines(h)[0]).toMatchObject({ text: READ, heardLocal: LOCAL, heardAs: DRAFT, heardBy: 'cloud', stage: 'heard' });
    h.actions.end();
    await h.settle();
    h.actions.end();
    await h.settle();
    expect(h.view().report.payload?.transcript.filter((l) => l.who === 'you').map((l) => l.text)).toEqual([READ]);
  });

  it('a silent verdict corrects the line too', async () => {
    const h = heardSession();
    fakeBrain(h, () => ({ heard: READ, act: 'silent', say: null, intent: null }));
    h.policy.onTurn({});
    await h.start();
    await speak(h, { startedAt: 10, endedAt: 12, draft: DRAFT });
    await goTo(h, 20);
    expect(candidateLines(h)[0]).toMatchObject({ text: READ, heardLocal: LOCAL });
  });

  it('an implausible reading (far more words) leaves the line alone', async () => {
    const h = heardSession();
    fakeBrain(h, () => ({ heard: 'can the list be empty and what about a list with only one item in it at all', say: 'Yes.' }));
    h.policy.onTurn((e) => ({ move: 'answer', say: e.brain?.verdict.say ?? null }));
    await h.start();
    await speak(h, { startedAt: 10, endedAt: 12, draft: DRAFT });
    await goTo(h, 20);
    expect(candidateLines(h)[0]?.text).toBe(LOCAL);
    expect(candidateLines(h)[0]?.heardLocal ?? null).toBeNull();
  });

  it('a turn left unanswered on every attempt keeps its line', async () => {
    const h = heardSession();
    fakeBrain(h, () => ({ heard: READ, say: 'Yes.' }));
    h.policy.onTurn({ unanswered: true });
    await h.start();
    await speak(h, { startedAt: 10, endedAt: 12, draft: DRAFT });
    await goTo(h, 30);
    expect(candidateLines(h)[0]?.text).toBe(LOCAL);
  });

  it('the plausibility rule: 0.6 to 1.6 times the longer of draft and heard text', () => {
    expect(plausibleReading('one two three', 'one two three four five', 'one two')).toBe(true);
    expect(plausibleReading('one two', 'one two three four five', 'one two')).toBe(false);
    expect(plausibleReading('a b c d e f g h', 'a b c d e', 'a b c')).toBe(true);
    expect(plausibleReading('a b c d e f g h i', 'a b c d e', 'a b c')).toBe(false);
    expect(plausibleReading('', 'a b', 'a b')).toBe(false);
  });
});

describe('S3: effect finish with a line ends the session as End does, after the line', () => {
  const CLOSING = 'Thanks, that is all for today. Goodbye.';

  it('the closing line plays to its end, then the report flow starts exactly as for End', async () => {
    const h = hybrid();
    fakeBrain(h, () => ({ say: CLOSING, intent: 'close' }));
    h.policy.onTurn((e) => (e.brain?.verdict.intent === 'close' ? { move: 'wrapUp', say: e.brain.verdict.say, effects: ['finish'] } : {}));
    await h.start();
    h.speaker.auto = false;
    await speak(h, { startedAt: 10, endedAt: 11, draft: 'no I have nothing more to ask' });
    await goTo(h, 20);
    expect(h.speaker.texts()).toEqual([CLOSING]);
    expect(h.view().status).toBe('live');
    h.speaker.finish();
    await goTo(h, 21);
    const ended = h.view();

    // The same session ended by the End button pressed twice.
    const other = hybrid();
    await other.start();
    other.actions.end();
    await other.settle();
    other.actions.end();
    await other.settle();

    expect(ended.status).toBe(other.view().status);
    expect(ended.status).toBe('finishing');
    expect(ended.mic).toBe(other.view().mic);
    expect(ended.report.state).toBe(other.view().report.state);
    expect(ended.report.payload?.transcript.at(-1)).toMatchObject({ who: 'interviewer', text: CLOSING });
  });
});

describe('S4: an English turn is never treated as Chinese', () => {
  it('hearing labels a short English turn zh (no Han): the draft stands as English, no Chinese-help card', async () => {
    const h = hybrid('S');
    const DRAFT = 'okay give me a test case';
    h.ai.on('hearTurn', () => answered({ text: 'Okay, give me a test case.', lang: 'zh', original: null }, { source: 'on_device' }));
    fakeBrain(h, () => ({ say: 'What about an empty list?' }));
    h.policy.onTurn((e) => ({ move: 'answer', say: e.brain?.verdict.say ?? null }));
    await h.start();
    await speak(h, { startedAt: 10, endedAt: 12, draft: DRAFT });
    await goTo(h, 20);
    expect(turnsOf(h)[0]?.turn).toMatchObject({ text: DRAFT, lang: 'en' });
    expect(candidateLines(h)[0]?.lang).toBe('en');
    expect(h.view().tips.filter((t) => t.kind === 'howto')).toEqual([]);
    expect(h.ai.callsOf('howToSay')).toHaveLength(0);
  });

  it('Han in hearing but three or more Latin words in the draft: English', () => {
    expect(chineseTurn({ text: 'give me a case', original: '给我一个例子' }, 'give me a case')).toBe(false);
    expect(chineseTurn({ text: 'give me a case', original: '给我一个例子' }, '给 me')).toBe(true);
    expect(chineseTurn({ text: 'give me a case', original: null }, '')).toBe(false);
  });

  it('the hold key: howToSay gets the recogniser\'s Chinese, the problem title and the vocabulary; `meant` becomes the card\'s Chinese', async () => {
    const h = setupV3('S');
    const clip = new Blob(['hold'], { type: 'audio/wav' });
    h.zh.hold = { zh: '我想先每举', en: null, clip, durationMs: 4000 };
    h.ai.on('hearTurn', () => answered({ text: 'I want to first each lift', lang: 'zh', original: '我想先每举' }, { source: 'on_device' }));
    h.ai.on('howToSay', () => answered({ say: 'I want to try every option first.', alts: [], meant: '我想先枚举' }, { source: 'cloud' }));
    await h.start();
    await goTo(h, 20);
    h.actions.zhBegin();
    await goTo(h, 24);
    h.actions.zhEnd();
    await h.settle();
    await goTo(h, 26);
    const call = h.ai.callsOf('howToSay')[0];
    expect(call?.input).toMatchObject({ zh: '我想先每举', problemTitle: COIN_CHANGE.title, english: 'I want to first each lift' });
    expect(call?.input.vocabulary?.length ?? 0).toBeGreaterThan(0);
    expect(call?.opts?.deviceOnly).toBeUndefined();
    expect(h.view().tips.find((t) => t.kind === 'howto')).toMatchObject({ zh: '我想先枚举', better: 'I want to try every option first.' });
    // The cloud answered: the privacy log says so, and cloud mode is not claimed.
    expect(h.meter.privacyLog().some((e) => e.where === 'cloud' && e.what === 'Chinese help')).toBe(true);
    expect(h.view().cloudMode ?? false).toBe(false);
  });

  it('typed help: no deviceOnly; the title and vocabulary go with it; zh only for Chinese text', async () => {
    const h = setup();
    h.zh.translations['左边界'] = 'the left boundary';
    await h.start();
    h.actions.zhText('左边界');
    await h.settle();
    h.actions.zhText('how do you say move it back');
    await h.settle();
    const calls = h.ai.callsOf('howToSay');
    expect(calls).toHaveLength(2);
    expect(calls.map((c) => c.opts?.deviceOnly)).toEqual([undefined, undefined]);
    expect(calls.map((c) => c.input.problemTitle)).toEqual([h.deps.problem.title, h.deps.problem.title]);
    expect(calls.map((c) => c.input.zh)).toEqual(['左边界', undefined]);
  });
});

describe('S5: per-turn coaching at report time', () => {
  /** A short iteration-1 session with two substantive turns and one short one, ended. */
  async function talked(options: Parameters<typeof setup>[0] = {}) {
    const h = setup(options);
    h.policy.on('start', { move: 'opening', say: 'Here is the problem.' });
    h.policy.onText('empty', { move: 'answer', say: 'Yes, it can be empty.' });
    h.policy.on('endPressed', { effects: ['finish'] });
    await h.start();
    await h.clock.advance(10_000);
    await h.hear('Can the string be empty?');
    await h.clock.advance(10_000);
    await h.hear('Okay.');
    await h.clock.advance(10_000);
    await h.hear('I would keep a window over the string.');
    h.actions.end();
    await h.settle();
    return h;
  }

  const youLine = (h: Harness, text: string) => h.view().lines.find((l) => l.who === 'you' && l.text === text);

  it('approved: coachTurns goes to the cloud with consent, in parallel with finalReport; the report carries it', async () => {
    const h = await talked();
    const gate = defer<void>();
    h.ai.on('finalReport', async () => {
      await gate.promise;
      return CLOUD_REPORT;
    });
    h.ai.on('coachTurns', (input) => answered({
      items: [
        { id: input.turns[1]?.id ?? '', meant: 'I would use a sliding window.', better: 'I would use a sliding window over the string.', why: 'more direct' },
        { id: 'not-a-turn', meant: 'x', better: 'y', why: null },
      ],
    }, { source: 'cloud' }));
    h.actions.confirmReport();
    await h.settle();
    // Asked before the report answered.
    const call = h.ai.callsOf('coachTurns')[0];
    expect(call?.opts?.consented).toBe(true);
    expect(call?.opts?.deviceOnly).toBeUndefined();
    expect(call?.input.problemTitle).toBe(h.deps.problem.title);
    expect(call?.input.turns.map((t) => [t.text, t.before])).toEqual([
      ['Can the string be empty?', 'Here is the problem.'],
      ['I would keep a window over the string.', 'Yes, it can be empty.'],
    ]);
    expect(h.view().report.state).toBe('generating');
    gate.resolve();
    await h.settle();
    const report = h.view().report.report;
    const line = youLine(h, 'I would keep a window over the string.');
    expect(report?.coachingSource).toBe('cloud');
    expect(report?.turnCoaching).toEqual([{
      id: line?.id, meant: 'I would use a sliding window.', better: 'I would use a sliding window over the string.', why: 'more direct',
      said: 'I would keep a window over the string.', atSec: line?.t,
    }]);
    expect(report?.cloudNote).toContain('the coaching request you approved with the report');
    expect(h.meter.privacyLog().some((e) => e.what === 'Report coaching')).toBe(true);
  });

  it('declined: the same call on the device; the on-device report shows at once and gains the coaching', async () => {
    const h = await talked();
    const gate = defer<void>();
    h.ai.on('coachTurns', async (input) => {
      await gate.promise;
      return answered({ items: [{ id: input.turns[0]?.id ?? '', meant: 'Can it be empty?', better: 'Can the string be empty?', why: null }] }, { source: 'on_device' });
    });
    h.actions.declineReport();
    await h.settle();
    expect(h.view().report).toMatchObject({ state: 'ready', report: { source: 'local' } });
    expect(h.view().report.report?.turnCoaching).toBeUndefined();
    const call = h.ai.callsOf('coachTurns')[0];
    expect(call?.opts?.consented).toBeUndefined();
    expect(call?.opts?.deviceOnly).toBe(true);
    gate.resolve();
    await h.settle();
    expect(h.view().report.report).toMatchObject({ source: 'local', coachingSource: 'on_device' });
    expect(h.view().report.report?.turnCoaching?.map((c) => c.said)).toEqual(['Can the string be empty?']);
    expect(h.view().report.report?.cloudNote).not.toContain('coaching');
    expect(h.ai.tasks()).not.toContain('finalReport');
    expect(h.persisted.at(-1)?.report).toEqual(h.view().report.report);
  });

  it('offline: on the device at once', async () => {
    const h = await talked({ online: false });
    h.ai.on('coachTurns', () => answered({ items: [] }, { source: 'on_device' }));
    await h.settle();
    expect(h.view().report.state).toBe('deferred');
    expect(h.ai.callsOf('coachTurns')[0]?.opts?.deviceOnly).toBe(true);
  });

  it('the report waits up to 25 s; then [] and null, and a later answer is dropped', async () => {
    const h = await talked();
    const late = defer<void>();
    h.ai.on('coachTurns', async (input) => {
      await late.promise;
      return answered({ items: [{ id: input.turns[0]?.id ?? '', meant: 'm', better: 'b', why: null }] }, { source: 'cloud' });
    });
    h.actions.confirmReport();
    await h.settle();
    await h.clock.advance(COACHING_WAIT_MS - 1000);
    expect(h.view().report.state).toBe('generating');
    await h.clock.advance(1500);
    expect(h.view().report.state).toBe('ready');
    expect(h.view().report.report).toMatchObject({ source: 'cloud', turnCoaching: [], coachingSource: null });
    expect(h.view().report.report?.cloudNote).toContain('a coaching request you approved with the report, which got no answer');
    late.resolve();
    await h.settle();
    expect(h.view().report.report).toMatchObject({ turnCoaching: [], coachingSource: null });
  });

  it('a failed coaching call: [] and null', async () => {
    const h = await talked();
    h.ai.on('coachTurns', () => { throw new Error('model broke'); });
    h.actions.confirmReport();
    await h.settle();
    expect(h.view().report.report).toMatchObject({ source: 'cloud', turnCoaching: [], coachingSource: null });
  });

  it('selection: at least four words, at most 60 turns, clipped text and interviewer line, private lines left out', () => {
    const lines: CoachLine[] = [{ id: 'i0', t: 0, who: 'interviewer', text: 'q'.repeat(300) }];
    for (let i = 0; i < 70; i += 1) lines.push({ id: `y${i}`, t: i + 1, who: 'you', text: `word ${'x'.repeat(500)} two three four` });
    lines.splice(1, 0, { id: 'short', t: 0.5, who: 'you', text: 'okay go ahead' }, { id: 'help', t: 0.6, who: 'you', text: 'how do you say this word' });
    const input = coachingInput({ problemTitle: 'T', lines, privateLineIds: new Set(['help']) });
    expect(input.turns).toHaveLength(COACH_MAX_TURNS);
    expect(input.turns[0]?.id).toBe('y0');
    expect(input.turns.every((t) => t.text.length <= COACH_TEXT_CHARS)).toBe(true);
    expect(input.turns[0]?.before?.length).toBe(COACH_BEFORE_CHARS);
    expect(coachingInput({ problemTitle: 'T', lines: [{ id: 'a', t: 1, who: 'you', text: 'one two three four' }], privateLineIds: new Set() }).turns)
      .toEqual([{ id: 'a', text: 'one two three four', before: null }]);
  });

  it('coachedTurns keeps sent turns once, in the order said, with meant and better given', () => {
    const lines: CoachLine[] = [
      { id: 'a', t: 5, who: 'you', text: 'one two three four' },
      { id: 'b', t: 9, who: 'you', text: 'five six seven eight' },
    ];
    const input = coachingInput({ problemTitle: 'T', lines, privateLineIds: new Set() });
    const out = coachedTurns([
      { id: 'b', meant: 'm b', better: 'b b', why: '' },
      { id: 'a', meant: 'm a', better: 'b a', why: 'article' },
      { id: 'a', meant: 'again', better: 'again', why: null },
      { id: 'c', meant: 'm', better: 'b', why: null },
      { id: 'b', meant: '', better: 'x', why: null },
    ], input, lines);
    expect(out).toEqual([
      { id: 'a', meant: 'm a', better: 'b a', why: 'article', said: 'one two three four', atSec: 5 },
      { id: 'b', meant: 'm b', better: 'b b', why: null, said: 'five six seven eight', atSec: 9 },
    ]);
  });
});
