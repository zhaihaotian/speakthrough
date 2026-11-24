// Wave 7 policy re-fix (independent review): a stated fix must name code to change and carry no
// answer (M1); every common "let me think" turn holds the floor (M2); a second bare "yes" to the
// check-in is not met with silence (m1); a cloud line that asks for the fix just stated is refused
// in any common wording (m2). Each test failed before the re-fix unless it is marked as a guard.

import { describe, expect, it } from 'vitest';
import type { PendingAsk } from '@/contracts';
import { evidenceFacts } from './evidenceDriver';
import { holdsFloor, statesFix } from './cues';
import { CHECK_IN_STEP, CHECK_IN_WHAT, FIX_GO_AHEAD } from './talkLines';
import { early } from './wave5-kit';
import { DIAGNOSIS, DP, JUDGED, PLAN, replying, silent } from './wave7-kit';

const ANSWERS_NOT_FIXES = [
  'I think we can use one coin of one and one coin of two so it should return two',
  'let me start from the beginning and trace it',
  'let me set the amount to three and walk through it',
  'it should start at zero and go up to the amount',
  'I would use the example amount three',
  'we should start with dp of zero equal to zero',
  'it should use the coin of two then the coin of one',
];

describe('M1: an answer or a trace after the failing-input question is not a stated fix', () => {
  for (const text of ANSWERS_NOT_FIXES) {
    it(`M1: "${text}" keeps the failing-input question and gets no go-ahead`, () => {
      const e = early(380);
      e.wait(399);
      expect(e.p.view().pending).toBe('failingInput');
      const { d } = e.talk(400, text, 'answer', {}, 1.5, JUDGED);
      expect(d.say).not.toBe(FIX_GO_AHEAD);
      expect(e.p.view().pending).toBe('failingInput');
      expect(statesFix(text)).toBe(false);
    });
  }

  it('M1 guard: the lead\'s phrasings are still stated fixes', () => {
    for (const text of [
      'I will change the size to amount plus one', 'I would make the table one longer', "I'll set the length to amount plus one",
      'it should start from one', 'I need to increase the size of the array', 'I would start the loop at one',
      'let me change line 10',
    ]) expect(statesFix(text), text).toBe(true);
  });
});

const HOLDS = [
  'let me just think', 'mm let me think', 'um let me see, hmm', 'let me think, um', 'uh let me think okay',
  'give me a moment to think', 'let me think for a bit', 'let me think a little', 'bear with me', 'I need a second',
  'wait let me see', 'hmm hold on let me check', 'just a second I am thinking', 'let me think about this problem',
];

describe('M2: every common way of asking for time to think gets no line', () => {
  const cases: Array<{ name: string; start: () => ReturnType<typeof early>; at: number; pending: PendingAsk }> = [
    { name: 'after "Can you see why?"', start: () => { const e = early(380); e.wait(399); return e; }, at: 400, pending: 'failingInput' },
    { name: 'after "How would you solve it?"', start: () => early(186), at: 190, pending: 'approach' },
  ];
  for (const c of cases) {
    for (const brain of ['silent', 'none'] as const) {
      it(`M2 ${c.name}, brain ${brain}: no line, the question stays open`, () => {
        const talked: string[] = [];
        for (const text of HOLDS) {
          const e = c.start();
          expect(e.p.view().pending).toBe(c.pending);
          const { d } = e.talk(c.at, text, 'thinking', {}, 2.5, c.pending === 'failingInput' ? JUDGED : undefined,
            brain === 'silent' ? silent('thinking') : null);
          if (d.say !== null || e.p.view().pending !== c.pending) talked.push(`${text} -> ${d.say}`);
        }
        expect(talked).toEqual([]);
      });
    }
  }

  it('M2 guard: a turn with content, or one that puts the question off, is not a hold', () => {
    for (const text of ['let me think about it later', 'let me think, I would use a table', 'okay let me think about the coins', 'I am thinking about a hash map'])
      expect(holdsFloor(text), text).toBe(false);
    for (const text of [...HOLDS, 'hmm let me think about it', 'give me a second', 'okay so let me think'])
      expect(holdsFloor(text), text).toBe(true);
  });
});

describe('m1: a second bare yes to the check-in, still no code, is not met with silence', () => {
  it('m1: "yes", "yeah", "yes please" each get a different line', () => {
    const e = early(186);
    e.talk(190, PLAN, 'approach', DP, 2.5);
    e.talk(205, 'the time is O of amount times coins and the space is O of amount', 'complexity', { time: 'O(n*k)', space: 'O(n)' });
    e.p.dispatch({ kind: 'codeChanged', at: 215, lines: 2, chars: 40 });
    e.wait(320);
    const ci = e.said.find((x) => x.d.move === 'checkIn');
    expect(ci).toBeDefined();
    // After the check-in's playback (it is played 3 s after it is decided).
    let at = (ci?.at ?? 0) + 6;
    const lines: Array<string | null> = [];
    for (const text of ['yes', 'yeah', 'yes please']) {
      const r = e.talk(at, text, 'answer', {}, 1.2, evidenceFacts(null, null));
      lines.push(r.d.say);
      at = r.closedAt + 5;
    }
    expect(lines.slice(0, 2)).toEqual([CHECK_IN_WHAT, CHECK_IN_STEP]);
    expect(lines.every((l) => l !== null)).toBe(true);
    expect(new Set(lines).size).toBe(3);
    expect(lines.join(' ')).not.toMatch(/right track/i);
  });
});

describe('m2: after a stated fix, a cloud line that asks what they would change is not used', () => {
  for (const line of ['Where would you change it?', 'Okay. So what would you do to fix it?', 'Which line would you change?',
    'Okay. What change would you make?', 'How would you change your code?']) {
    it(`m2: "${line}" is refused; layer 1's go-ahead is said`, () => {
      const e = early(380);
      e.wait(399);
      const a = e.talk(400, DIAGNOSIS, 'answer', {}, 1.2, JUDGED);
      const { d } = e.talk(a.closedAt + 5, 'I will change the size to amount plus one', 'answer', {}, 1.2, JUDGED,
        replying(line, { kind: 'answer', intent: 'probe' }));
      expect(d.say).toBe(FIX_GO_AHEAD);
    });
  }
});
