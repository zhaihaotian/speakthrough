// Wave 6 refix, the policy side (conversation-review.md): an offer followed by the explanation is
// the explanation (Major 1), a reduced relative clause is finished (Major 3), a repeated question
// stays a question (m1), the crash is not asked about again once named (m6), steps need a verb (m5).
// Each test failed on the wave-6 working tree before the refix.

import { describe, expect, it } from 'vitest';
import { bareOffer, describesSteps, offersToExplain } from './cues';
import { initWith, turnOf } from './testkit';
import { CODE_V1 } from '../fixtures/evidenceCoinChange';
import { evidenceFacts } from './evidenceDriver';
import { sayOtherwise } from './engine';
import { createState } from './state';
import { GO_ON, GO_ON_SHORT, OFFER_REPLY } from './talkLines';
import { ask, newTurn } from './turn';
import { early } from './wave5-kit';

const DP = { approach: { id: 'dp-bottom-up', quality: 'optimal' } } as const;
const isGoOn = (line: string | null): boolean => [...GO_ON, ...GO_ON_SHORT].includes(line as never);

describe('Major 1: an offer followed by the explanation in the same turn is the explanation', () => {
  const rows = [
    [186, 'let me explain how I would solve it, I would use dynamic programming with a table from zero up to the amount and take the minimum over the coins'],
    [30, 'can I explain my approach, so I would use dynamic programming bottom up with a table of size amount plus one'],
    [186, 'let me tell you my idea, it is bottom up dynamic programming'],
  ] as const;
  for (const [at, text] of rows) {
    it(`"${text.slice(0, 45)}…" gets the reply to the approach, not "Sure, go ahead."`, () => {
      const e = early(at);
      const { d } = e.talk(at + 4, text, 'approach', DP, 2.5);
      expect(d.say).not.toBeNull();
      expect(d.say).not.toBe(OFFER_REPLY);
      expect(e.p.view().pending).not.toBe('approach');
    });
  }

  it('a stated complexity inside the offer is the claim, not an offer', () => {
    const text = 'can I tell you what I think the complexity is O of n';
    expect(bareOffer(text)).toBe(false);
    const e = early(186);
    const { d } = e.talk(190, text, 'complexity', { time: 'O(n)' }, 2.5);
    expect(d.say).not.toBe(OFFER_REPLY);
  });

  it('"could I share my screen" is not an offer to explain (the app cannot share a screen)', () => {
    expect(offersToExplain('could I share my screen')).toBe(false);
    expect(offersToExplain('can I tell you something')).toBe(false);
  });

  it('guard: a bare offer is still an offer', () => {
    for (const text of ['okay can I explain how I would solve it', 'can I explain my approach first?', 'let me walk you through my idea, okay?']) {
      expect(bareOffer(text), text).toBe(true);
    }
  });
});

describe('m5: steps need a step verb', () => {
  it('"the list is from zero up" is not a plan told as steps', () => {
    expect(describesSteps('the list is from zero up')).toBe(false);
    expect(describesSteps('the array is a list of the coins and the table')).toBe(false);
  });
  it('guard: a plan told as steps still counts', () => {
    expect(describesSteps('I would fill the table and then loop over the coins')).toBe(true);
    expect(describesSteps('for each amount we take the min over the coins')).toBe(true);
    expect(describesSteps('I would fill a table from zero up to the amount and take the minimum over the coins')).toBe(true);
  });
});

describe('Major 3: a preposition at the end of a reduced relative clause is finished', () => {
  for (const text of ["I'm not sure yet, greedy is the first idea I came up with", 'I think DP is the approach I\'d go with']) {
    it(`"${text}" gets the real reply at the close, with no "Go on."`, () => {
      const e = early(186);
      const { d, closedAt } = e.talk(190, text, 'answer', {}, 4.5);
      e.wait(closedAt + 7);
      expect(d.say, 'the reply comes at the close').not.toBeNull();
      expect(isGoOn(d.say), d.say ?? '').toBe(false);
      const later = e.said.filter((x) => x.at > closedAt && x.d.say !== null);
      expect(later.map((x) => x.d.say)).toEqual([]);
    });
  }
});

describe('m1: a one-sentence question decided again stays a question', () => {
  // The rules avoid this (the brain's repeat is rejected, layer 1 picks variants); the engine's last
  // guard must still keep the question when some producer repeats it word for word.
  it('the engine guard rewords a repeated one-sentence question instead of "Okay, go on.", and the brief keeps a question', () => {
    const s = createState(initWith());
    const asked = 'Before you code, can you walk me through your approach?';
    s.v3.lastSpokenLine = asked;
    const t = newTurn(80);
    ask(s, t, 'askApproachFirst', asked, 'approach', 'none');
    sayOtherwise(s, t, asked);
    expect(t.out.say).not.toBe(asked);
    expect(isGoOn(t.out.say), t.out.say ?? '').toBe(false);
    expect(t.out.say).toMatch(/\?$/);
    expect(t.out.move).toBe('askApproachFirst');
    expect(s.v3.pendingLine).toBe(t.out.say);
  });

  it('with no other wording left, the "go on" fallback does not replace the open question in the brief', () => {
    const s = createState(initWith());
    const asked = "Want to talk me through where you're stuck?";
    s.v3.lastSpokenLine = asked;
    const t = newTurn(80);
    ask(s, t, 'checkIn', asked, 'checkIn', 'none');
    sayOtherwise(s, t, "I mean: tell me what you're thinking right now, and where it gets hard.");
    expect(isGoOn(t.out.say), t.out.say ?? '').toBe(true);
    expect(s.v3.pendingLine).toBe(asked);
  });
});

describe('m6: once they named the range problem, the index is not asked about again', () => {
  it('diagnosis, then "yes, that is right" twice (scenario a): no "which index goes past the end?", and no line twice', () => {
    const judged = evidenceFacts(CODE_V1, CODE_V1);
    const e = early(380);
    e.wait(399);
    const text = "the array is one too short so the last index is out of range, I'm fairly sure about that";
    const first = e.p.dispatch({ kind: 'turn', at: 407, heardAt: 406, turn: turnOf(text, 'answer', {}, { startedAt: 400 }), facts: judged, brain: null });
    e.p.dispatch({ kind: 'spoken', at: 410, move: first.move, line: first.say ?? '', outcome: 'played' });
    const lines = [first.say ?? ''];
    for (const at of [420, 440]) {
      const { d } = e.talk(at, "yes that's right, I'm fairly sure about that", 'answer', {}, 1.2, judged);
      lines.push(d.say ?? '');
    }
    for (const line of lines.slice(1)) {
      expect(line, lines.join(' | ')).not.toBe('');
      expect(line, lines.join(' | ')).not.toMatch(/which index/i);
    }
    for (let i = 1; i < lines.length; i += 1) expect(lines[i], lines.join(' | ')).not.toBe(lines[i - 1]);
  });
});
