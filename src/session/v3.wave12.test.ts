// Wave 12, session decisions S3 to S5 (docs/briefs/iter2/wave12.md). Generic phrases only.

import { describe, expect, it } from 'vitest';
import type { CoachLine } from './coaching';
import { COACHING_WAIT_MS, COACH_BEFORE_CHARS, COACH_MAX_TURNS, COACH_TEXT_CHARS, coachedTurns, coachingInput } from './coaching';
import { CLOUD_REPORT, answered, defer } from './testkit/fakes';
import { setup } from './testkit/harness';
import type { Harness } from './testkit/harness';
import { fakeAct, goTo, setupV3, speak } from './testkit/v3';

describe('S3: effect finish with a line ends the session as End does, after the line', () => {
  const CLOSING = 'Thanks, that is all for today. Goodbye.';

  it('the closing line plays to its end, then the report flow starts exactly as for End', async () => {
    const h = setupV3();
    fakeAct(h, () => ({ reply: CLOSING, action: 'end' }));
    h.policy.onTurn((e) => (e.act?.action === 'end' ? { move: 'wrapUp', say: e.act.reply, effects: ['finish'] } : {}));
    await h.start();
    h.speaker.auto = false;
    await speak(h, { startedAt: 10, endedAt: 11, text: 'no I have nothing more to ask' });
    await goTo(h, 20);
    expect(h.speaker.texts()).toEqual([CLOSING]);
    expect(h.view().status).toBe('live');
    h.speaker.finish();
    await goTo(h, 21);
    const ended = h.view();

    // The same session ended by the End button pressed twice.
    const other = setupV3();
    await other.start();
    other.actions.end();
    await other.settle();
    other.actions.end();
    await other.settle();

    expect(ended.status).toBe(other.view().status);
    expect(ended.status).toBe('ended');
    expect(ended.mic).toBe(other.view().mic);
    expect(ended.report.state).toBe(other.view().report.state);
    expect(ended.report.payload?.transcript.at(-1)).toMatchObject({ who: 'interviewer', text: CLOSING });
  });
});

describe('S5: per-turn coaching at report time', () => {
  /** A short session with two substantive turns and one short one; `script` runs before End. */
  async function talked(script: (h: Harness) => void = () => {}) {
    const h = setup();
    h.policy.on('start', { move: 'opening', say: 'Here is the problem.' });
    h.policy.onText('empty', { move: 'react', say: 'Yes, it can be empty.' });
    h.policy.on('endPressed', { effects: ['finish'] });
    await h.start();
    await h.clock.advance(10_000);
    await h.say('Can the string be empty?', 1000);
    await h.clock.advance(10_000);
    await h.say('Okay.', 1000);
    await h.clock.advance(10_000);
    await h.say('I would keep a window over the string.', 1000);
    script(h);
    h.actions.end();
    await h.settle();
    return h;
  }

  const youLine = (h: Harness, text: string) => h.view().lines.find((l) => l.who === 'you' && l.text === text);

  it('coachTurns goes to the cloud in parallel with finalReport; the report carries it', async () => {
    const gate = defer<void>();
    const h = await talked((s) => {
      s.ai.on('finalReport', async () => {
        await gate.promise;
        return CLOUD_REPORT;
      });
      s.ai.on('coachTurns', (input) => answered({
        items: [
          { id: input.turns[1]?.id ?? '', meant: 'I would use a sliding window.', better: 'I would use a sliding window over the string.', why: 'more direct' },
          { id: 'not-a-turn', meant: 'x', better: 'y', why: null },
        ],
      }, { source: 'cloud' }));
    });
    // Asked before the report answered.
    const call = h.ai.callsOf('coachTurns')[0];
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
    expect(report?.cloudNote).toContain('the coaching request with the report');
    expect(h.meter.privacyLog().some((e) => e.what === 'Report coaching')).toBe(true);
  });

  it('the report waits up to 25 s; then [] and null, and a later answer is dropped', async () => {
    const late = defer<void>();
    const h = await talked((s) => {
      s.ai.on('coachTurns', async (input) => {
        await late.promise;
        return answered({ items: [{ id: input.turns[0]?.id ?? '', meant: 'm', better: 'b', why: null }] }, { source: 'cloud' });
      });
    });
    await h.clock.advance(COACHING_WAIT_MS - 1000);
    expect(h.view().report.state).toBe('generating');
    await h.clock.advance(1500);
    expect(h.view().report.state).toBe('ready');
    expect(h.view().report.report).toMatchObject({ source: 'cloud', turnCoaching: [], coachingSource: null });
    expect(h.view().report.report?.cloudNote).toContain('a coaching request with the report, which got no answer');
    late.resolve();
    await h.settle();
    expect(h.view().report.report).toMatchObject({ turnCoaching: [], coachingSource: null });
  });

  it('a failed coaching call: [] and null', async () => {
    const h = await talked((s) => {
      s.ai.on('coachTurns', () => { throw new Error('model broke'); });
    });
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
