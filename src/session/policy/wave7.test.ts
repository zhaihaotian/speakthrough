// Wave 7, policy package: layer 1's "must reply" beats a model's silence for answers too (decision 1,
// B1), thinking aloud is owed no line, the short complexity re-ask instead of "Okay, go on."
// (decision 3, policy side), no "You're on the right track." to a bare "yes" with an empty editor
// (m4), and a stated fix gets a go-ahead (item 4). Each test failed on the wave-7 baseline (f119f67)
// unless it is marked as a guard. 1b and the verdict matrix are in wave7-1b.test.ts.

import { describe, expect, it } from 'vitest';
import type { BrainTurn, BrainVerdict } from '@/contracts';
import { CODE_V1 } from '../fixtures/evidenceCoinChange';
import { evidenceFacts, replayEvidence } from './evidenceDriver';
import type { Replay } from './evidenceDriver';
import { bareYes, holdsFloor, statesFix } from './cues';
import { asksAboutComplexity } from './parking';
import { CHECK_IN_WHAT, COMPLEXITY_SHORT, DEFER_LINE, DIAGNOSED, FIX_GO_AHEAD } from './talkLines';
import { turnOf } from './testkit';
import { early } from './wave5-kit';
import { DIAGNOSIS, DP, JUDGED, PLAN, isGoOn, replying, silent } from './wave7-kit';

const turnOfText = (text: string, startedAt: number) => turnOf(text, 'answer', {}, { startedAt });

describe('B1 / decision 1: a silent verdict does not take the reply to an answer away', () => {
  for (const kind of ['startCoding', 'thinking', 'answer'] as const) {
    it(`B1 (scenario f): "${DIAGNOSIS}" after "Can you see why?" with a silent ${kind} verdict gets layer 1's diagnosed line`, () => {
      const e = early(380);
      e.wait(399);
      const { d } = e.talk(400, DIAGNOSIS, 'answer', {}, 1.2, JUDGED, silent(kind));
      expect(DIAGNOSED as readonly string[]).toContain(d.say);
      expect(d.words).not.toBe('brain');
    });
  }

  it('B1 (scenario f): with a silent verdict on every turn, the approach answer and the complexity answer get layer 1\'s own lines', () => {
    const run = (brain: (k: BrainVerdict['kind']) => BrainTurn | null) => {
      const e = early(186);
      const a = e.talk(190, 'I would use dynamic programming with a table of size amount plus one', 'answer', DP, 2.5, undefined, brain('startCoding'));
      const c = e.talk(a.closedAt + 4, 'the time is O of amount times coins and the space is O of amount', 'complexity',
        { time: 'O(n*k)', space: 'O(n)' }, 1.2, undefined, brain('thinking'));
      return [a.d.say, c.d.say];
    };
    const withSilence = run((k) => silent(k));
    expect(withSilence.every((l) => l !== null), JSON.stringify(withSilence)).toBe(true);
    expect(withSilence).toEqual(run(() => null));
  });

  it('B1 (scenario f): a silent verdict with answersPending: false does not keep the failing-input question unanswered', () => {
    const e = early(380);
    e.wait(399);
    const { d } = e.talk(400, 'I think it returns minus one', 'answer', {}, 1.2, JUDGED, silent('answer'));
    expect(d.say).not.toBeNull();
  });

  describe('B1: the evidence session with a silent brain on every turn (the integrator\'s forced-silent replay)', () => {
    const silentRun = replayEvidence({ track: 'R', brain: () => silent() });
    const plain = replayEvidence({ track: 'R' });
    const turns = (r: Replay) => r.steps.filter((s) => s.event.kind === 'turn');

    it('B1: every turn layer 1 must reply to and does reply to (track R) gets a line with the silent brain too', () => {
      const missing: string[] = [];
      for (const step of turns(silentRun)) {
        if (!step.brief?.mustReply) continue;
        const ref = turns(plain).find((x) => x.lastSeg === step.lastSeg);
        if (!ref || ref.decision.move === 'silent') continue;
        if (step.decision.move === 'silent') missing.push(`${step.at} seg ${step.lastSeg}`);
      }
      expect(missing).toEqual([]);
    });

    it('B1: "Yeah, we definitely return -1." (536) and "Oh no, this is so frustrating." (548) are answered', () => {
      for (const seg of [38, 39]) {
        const step = silentRun.turnStep(seg);
        expect(step.decision.say, `turn ${seg} at ${step.at}`).not.toBeNull();
      }
    });
  });

  it('guard: "hmm let me think about it" with the failing-input question pending stays quiet with a silent verdict', () => {
    const e = early(380);
    e.wait(399);
    const { d } = e.talk(400, 'hmm let me think about it', 'thinking', {}, 2.5, JUDGED, silent('thinking'));
    expect(d.say).toBeNull();
  });

  it('guard: "give me a second" with the approach question pending stays quiet with a silent verdict', () => {
    const e = early(186);
    const { d } = e.talk(190, 'okay give me a second', 'thinking', {}, 2.5, undefined, silent('thinking'));
    expect(d.say).toBeNull();
  });

  it('guard: a turn cut off mid-sentence stays quiet with a silent verdict', () => {
    const e = early(186);
    const { d } = e.talk(190, 'so first I would make a table where', 'approach', DP, 2.5, undefined, silent('approach'));
    expect(d.say).toBeNull();
  });

  it('guard: a verdict that replies is still used', () => {
    const e = early(380);
    e.wait(399);
    const line = 'Which index does the loop reach when the amount is 3?';
    const { d } = e.talk(400, DIAGNOSIS, 'answer', {}, 1.2, JUDGED, replying(line));
    expect(d.say).toBe(line);
    expect(d.words).toBe('brain');
  });
});

describe('decision 1: thinking aloud is owed no line by layer 1\'s own reading either', () => {
  it('holdsFloor: the whole turn asks for time; anything with content, or "later", does not', () => {
    for (const text of ['hmm let me think about it', 'okay give me a second', 'Hmm, let me think.', 'one moment please', 'wait a second', 'let me see']) {
      expect(holdsFloor(text), text).toBe(true);
    }
    for (const text of [
      'let me think about it later', 'let me think, I would use a table', 'hmm I think the array is too short',
      'give me a hint', 'wait, is the amount always positive', 'let me run it first',
    ]) expect(holdsFloor(text), text).toBe(false);
  });

  it('decision 1 (private, no brain): "hmm let me think about it" after "Can you see why?" gets no line; the question stays open', () => {
    const e = early(380);
    e.wait(399);
    const { d } = e.talk(400, 'hmm let me think about it', 'thinking', {}, 2.5, JUDGED);
    expect(d.say).toBeNull();
    expect(e.p.view().pending).toBe('failingInput');
  });

  it('guard: "let me think about it later" still defers the complexity question', () => {
    const e = early(186);
    e.talk(190, PLAN, 'approach', DP, 2.5);
    expect(e.p.view().pending).toMatch(/omplexity/);
    const { d } = e.talk(205, 'let me think about it later', 'thinking', {}, 2.5);
    expect(d.say).toBe(DEFER_LINE);
  });
});

describe('decision 3, policy side: a turn that continues the explanation while the complexity question is pending', () => {
  /** The approach told, the complexity question asked and played. */
  function complexityPending() {
    const e = early(186);
    const a = e.talk(190, PLAN, 'approach', DP, 2.5);
    expect(asksAboutComplexity(a.d.say ?? ''), a.d.say ?? 'null').toBe(true);
    expect(e.p.view().pending).toBe('complexity');
    return { e, at: a.closedAt + 6 };
  }

  for (const [text, cat] of [
    ['and I take one plus the best answer for the amount minus that coin', 'approach'],
    ['so for each amount I look at every coin that fits', 'thinking'],
    ['the table holds the fewest coins for that amount', 'answer'],
  ] as const) {
    it(`decision 3 (scenario i): "${text}" gets the complexity question again in its short form, not "Okay, go on."`, () => {
      const { e, at } = complexityPending();
      const { d } = e.talk(at, text, cat, cat === 'approach' ? DP : {}, 3.5);
      expect(isGoOn(d.say), d.say ?? 'null').toBe(false);
      expect(COMPLEXITY_SHORT as readonly string[]).toContain(d.say);
      expect(e.p.view().pending).toBe('complexity');
    });
  }

  it('decision 3: a second turn that still explains gets no third complexity question (parked as before)', () => {
    const { e, at } = complexityPending();
    const first = e.talk(at, 'and I take one plus the best answer for the amount minus that coin', 'approach', DP, 3.5);
    const second = e.talk(first.closedAt + 6, 'and at the end I return the last cell of the table', 'approach', DP, 3.5);
    expect(asksAboutComplexity(second.d.say ?? '')).toBe(false);
    expect(second.d.say).not.toBeNull();
  });

  it('decision 3: the short re-ask reported dropped leaves the heard question open, and the next part gets it again', () => {
    const { e, at } = complexityPending();
    e.p.dispatch({ kind: 'floor', at, open: true });
    const turn = { at: at + 6, heardAt: at + 3 };
    const d = e.p.dispatch({ kind: 'turn', ...turn, turn: turnOfText('the table holds the fewest coins for that amount', at), facts: evidenceFacts(CODE_V1, null), brain: null });
    e.p.dispatch({ kind: 'floor', at: turn.at, open: false });
    expect(COMPLEXITY_SHORT as readonly string[]).toContain(d.say);
    e.p.dispatch({ kind: 'spoken', at: turn.at + 0.5, move: d.move, line: d.say ?? '', outcome: 'dropped' });
    expect(e.p.view().pending).toBe('complexity');
    const next = e.talk(turn.at + 2, 'and I take one plus the best answer for the amount minus that coin', 'approach', DP, 3.5);
    expect(COMPLEXITY_SHORT as readonly string[]).toContain(next.d.say);
  });

  it('guard: the stated complexity is still taken as the answer', () => {
    const { e, at } = complexityPending();
    const { d } = e.talk(at, 'the time is O of amount times coins and the space is O of amount', 'complexity', { time: 'O(n*k)', space: 'O(n)' });
    expect(COMPLEXITY_SHORT as readonly string[]).not.toContain(d.say);
    expect(e.p.view().pending).not.toBe('complexity');
  });
});

describe('m4: "yes" to the check-in with an empty editor', () => {
  /** The plan and the complexity told, then 90 s of quiet: the check-in. `code` is the editor then. */
  function checkedIn(code: { lines: number; chars: number } | null) {
    const e = early(186);
    e.talk(190, PLAN, 'approach', DP, 2.5);
    e.talk(205, 'the time is O of amount times coins and the space is O of amount', 'complexity', { time: 'O(n*k)', space: 'O(n)' });
    if (code) e.p.dispatch({ kind: 'codeChanged', at: 215, ...code });
    e.wait(330);
    const checkIn = e.said.find((x) => x.d.move === 'checkIn');
    expect(checkIn, e.said.map((x) => `${x.at} ${x.d.move} ${x.d.say}`).join(' | ')).toBeDefined();
    return { e, at: (checkIn?.at ?? 0) + 5 };
  }
  const YES = "yes that's right, I'm fairly sure about that";

  it('bareYes: agreement only, nothing they are thinking about', () => {
    for (const text of ['yes', 'Yeah, I think so.', YES, 'okay sure', 'yes please', 'mm-hm yes that is right']) expect(bareYes(text), text).toBe(true);
    for (const text of ['yes I am stuck on the table', 'no', 'yes the loop is wrong', 'I think so']) expect(bareYes(text), text).toBe(false);
  });

  for (const code of [{ lines: 2, chars: 40 }, { lines: 0, chars: 0 }]) {
    it(`m4 (scenario a): "${YES}" to "Want to talk me through where you're stuck?" with ${code.lines} lines in the editor asks what they are thinking about`, () => {
      const { e, at } = checkedIn(code);
      const { d } = e.talk(at, YES, 'answer', {}, 1.2, evidenceFacts(null, null));
      expect(d.say).not.toBe("You're on the right track.");
      expect(d.say).toBe(CHECK_IN_WHAT);
      expect(e.p.view().pending).toBe('checkIn');
    });
  }

  it('guard: with code written, "yes" to the check-in still gets the hint ladder', () => {
    const { e, at } = checkedIn({ lines: 14, chars: 400 });
    const { d } = e.talk(at, 'yes', 'answer', {}, 1.2);
    expect(d.say).not.toBe(CHECK_IN_WHAT);
    expect(d.move).toBe('hint');
  });

  it('guard: an answer with content to the check-in with an empty editor is not asked the same', () => {
    const { e, at } = checkedIn({ lines: 2, chars: 40 });
    const { d } = e.talk(at, 'yes I am not sure how to fill the table for each amount', 'stuck', {}, 1.2, evidenceFacts(null, null));
    expect(d.say).not.toBe(CHECK_IN_WHAT);
  });
});

describe('item 4: a stated fix after the failing-input question gets a go-ahead, not the question again', () => {
  function diagnosed() {
    const e = early(380);
    e.wait(399);
    const { d, closedAt } = e.talk(400, DIAGNOSIS, 'answer', {}, 1.2, JUDGED);
    expect(DIAGNOSED as readonly string[]).toContain(d.say);
    return { e, at: closedAt + 5 };
  }
  for (const text of [
    'I will change the size to amount plus one', 'I would make the table one longer', "I'll set the length to amount plus one",
    'it should start from one', 'I need to increase the size of the array',
  ]) {
    it(`item 4: "${text}" → "${FIX_GO_AHEAD}", nothing pending`, () => {
      const { e, at } = diagnosed();
      const { d } = e.talk(at, text, 'answer', {}, 1.2, JUDGED);
      expect(d.say).toBe(FIX_GO_AHEAD);
      expect(e.p.view().pending).toBeNull();
    });
  }

  it('item 4: right after "Can you see why?" a stated fix is a stated fix too', () => {
    const e = early(380);
    e.wait(399);
    const { d } = e.talk(400, 'I will change the size to amount plus one', 'answer', {}, 1.2, JUDGED);
    expect(d.say).toBe(FIX_GO_AHEAD);
  });

  it('item 4: a brain line that asks what they would change after a stated fix is not used', () => {
    const { e, at } = diagnosed();
    const brain = replying('Okay. What would you change in your code?', { kind: 'answer', intent: 'probe' });
    const { d } = e.talk(at, 'I will change the size to amount plus one', 'answer', {}, 1.2, JUDGED, brain);
    expect(d.say).toBe(FIX_GO_AHEAD);
  });

  it('guard: a diagnosis is still a diagnosis, and "what would you change" is never asked after a stated fix', () => {
    const { e, at } = diagnosed();
    const { d } = e.talk(at, 'I would make the table one longer', 'answer', {}, 1.2, JUDGED);
    expect(d.say ?? '').not.toMatch(/what would you change|how would you change/i);
    expect(statesFix(DIAGNOSIS)).toBe(false);
    expect(statesFix('I think it returns minus one')).toBe(false);
  });
});
