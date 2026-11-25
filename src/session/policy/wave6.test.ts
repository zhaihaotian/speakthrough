// Wave 6, conversation package, the policy side: one cut-off rule (decision 1, M1), layer 1's reply
// over a model's silence (decision 2), a question the brain asked is owed a reply (decision 3, M5),
// a diagnosis is not a return value (M2), never the same line twice (decision 6, M3), "can I explain"
// is an offer (decision 5), steps are an approach (m3) and short failing-input replies (m9). Each
// test failed on the wave-6 baseline (85cfbae).

import { describe, expect, it } from 'vitest';
import type { BrainTurn, BrainVerdict } from '@/contracts';
import { CODE_V1, EVIDENCE_SEGMENTS, layer1Info } from '../fixtures/evidenceCoinChange';
import { evidenceFacts, replayEvidence } from './evidenceDriver';
import { statedValue } from './numbers';
import { FAIL_REPLY_MAX_WORDS } from './talk';
import { createEngine } from './engine';
import { DIAGNOSED, GO_AHEAD_FIX, GO_ON, GO_ON_SHORT, OFFER_REPLY, PARK_LINES, REASK, RUN_IT, TESTS_RUNNING } from './talkLines';
import { initWith, turnOf } from './testkit';
import { early } from './wave5-kit';

const JUDGED = evidenceFacts(CODE_V1, CODE_V1);
const DP = { approach: { id: 'dp-bottom-up', quality: 'optimal' } } as const;
const isGoOn = (line: string | null): boolean => [...GO_ON, ...GO_ON_SHORT].includes(line as never);

function brainSaying(say: string | null, patch: Partial<BrainVerdict> = {}): BrainTurn {
  return {
    engine: 'cloud', latencyMs: 900,
    verdict: {
      heard: '', kind: 'answer', also: [], answersPending: false, approach: null, time: null, space: null, edgeIds: [],
      answerValue: null, lineRefs: [], act: say === null ? 'silent' : 'reply', say, intent: say === null ? null : 'answer',
      guardNote: null, ...patch,
    },
  };
}

describe('M1 / decision 1: finished endings get the real reply at once', () => {
  it('M1: "…I think it\'s fine as it is" gets the reply to the approach, not "Go on."', () => {
    const e = early(186);
    const text = "I would use dynamic programming with a table of size amount plus one, I think it's fine as it is";
    const { d } = e.talk(190, text, 'approach', DP, 2.5);
    expect(d.say).not.toBeNull();
    expect(isGoOn(d.say), d.say ?? 'null').toBe(false);
  });
});

describe('decision 2: layer 1\'s reply beats a model\'s silence', () => {
  const seg = EVIDENCE_SEGMENTS.findIndex((x) => x.startedAt === 367.8);
  const runFirst = () => {
    const r = replayEvidence({ track: 'R', until: 366 });
    const info = layer1Info(seg, 'heard');
    if (!info) throw new Error('no layer-1 info for the run-first turn');
    const text = 'Yeah, I think I finished. You can take a look at my code, and let me run it first.';
    return { r, turn: turnOf(text, info.category, { ...info, text }, { startedAt: 367.8 }) };
  };

  it('decision 2 (the lead\'s device case): hybrid, the brain silent with kind startCoding on "…let me run it first" → "Sure, go ahead and run it."', () => {
    const { r, turn } = runFirst();
    const brain = brainSaying(null, { kind: 'startCoding' });
    const brief = r.policy.brief({ at: 376.2, heardAt: 375, turn, facts: evidenceFacts(CODE_V1, null) });
    expect(brief.mustReply).toBe(true);
    const d = r.policy.dispatch({ kind: 'turn', at: 376.2, heardAt: 375, turn, facts: evidenceFacts(CODE_V1, null), brain });
    expect(RUN_IT as readonly string[]).toContain(d.say);
    expect(d.words).toBe('bank');
  });

  it('decision 2: a silent brain on a question layer 1 answers still gets the answer', () => {
    const e = early(30);
    e.p.dispatch({ kind: 'floor', at: 31, open: true });
    const turn = turnOf('can the amount be zero', 'question', {}, { startedAt: 31 });
    const d = e.p.dispatch({ kind: 'turn', at: 34, heardAt: 33, turn, facts: evidenceFacts(null, null), brain: brainSaying(null, { kind: 'thinking' }) });
    expect(d.move).toBe('answer');
    expect(d.effects).toContain('answerQuestion');
  });

  it('decision 2: a deliberate silence on thinking aloud still stands', () => {
    const e = early(30);
    const turn = turnOf('hmm so the coins are sorted maybe', 'thinking', {}, { startedAt: 31 });
    const d = e.p.dispatch({ kind: 'turn', at: 35, heardAt: 34, turn, facts: evidenceFacts(null, null), brain: brainSaying(null) });
    expect(d.move).toBe('silent');
  });
});

describe('M5 / decision 3: a question the brain asked is owed an answer\'s reply', () => {
  const ASKED = 'Would you go top down or bottom up?';
  /** The brain answers "which way should I fill the table" with its own question, played at 28. */
  function brainAsks() {
    const e = early(20);
    e.p.dispatch({ kind: 'floor', at: 21, open: true });
    const q = turnOf('which way should I fill the table', 'question', {}, { startedAt: 21 });
    const brain = brainSaying(ASKED, { kind: 'question', intent: 'answer' });
    const d = e.p.dispatch({ kind: 'turn', at: 25, heardAt: 24, turn: q, facts: evidenceFacts(null, null), brain });
    e.p.dispatch({ kind: 'floor', at: 25, open: false });
    expect(d.say).toBe(ASKED);
    expect(e.p.view().pending).toBeNull();
    e.p.dispatch({ kind: 'spoken', at: 28, move: d.move, line: ASKED, outcome: 'played' });
    return e;
  }

  it('M5 (d2 worded): "bottom up" after the brain\'s question, the brain missing, gets a reply: an acknowledgement and the next question', () => {
    const e = brainAsks();
    const turn = turnOf('bottom up', 'answer', {}, { startedAt: 29.6 });
    const request = { at: 32.9, heardAt: 30.4, turn, facts: evidenceFacts(null, null) };
    expect(e.p.brief(request).mustReply).toBe(true);
    const d = e.p.dispatch({ kind: 'turn', ...request, brain: null });
    expect(d.say).not.toBeNull();
    expect(d.say).toMatch(/^Okay\b/);
    expect(d.say).toMatch(/\?$/);
  });

  it('M5: the same with a silent brain verdict: layer 1\'s reply stands', () => {
    const e = brainAsks();
    const turn = turnOf('bottom up', 'answer', {}, { startedAt: 29.6 });
    const d = e.p.dispatch({ kind: 'turn', at: 32.9, heardAt: 30.4, turn, facts: evidenceFacts(null, null), brain: brainSaying(null) });
    expect(d.say).not.toBeNull();
  });

  it('M5: more than 20 s after the question, thinking aloud is not owed a reply', () => {
    const e = brainAsks();
    const turn = turnOf('hmm let me think about the table', 'thinking', {}, { startedAt: 50 });
    const d = e.p.dispatch({ kind: 'turn', at: 54, heardAt: 52, turn, facts: evidenceFacts(null, null), brain: null });
    expect(d.say).toBeNull();
  });
});

describe('M2: "the array is one too short" is a diagnosis, not a return value', () => {
  it('M2: statedValue reads no value from a diagnosis; "it is minus one" still is one', () => {
    for (const text of [
      'the array is one too short so the last index is out of range',
      'dp is one element too small', 'the index is one past the end', 'there is one more step than I thought',
    ]) expect(statedValue(text), text).toBeNull();
    expect(statedValue('it is minus one')).toBe('-1');
    expect(statedValue('I think the answer would be three')).toBe('3');
    expect(statedValue("it's zero")).toBe('0');
  });

  it('M2 (scenario a): after the crash question the diagnosis gets no "you\'d return 1"; it is taken as the diagnosis', () => {
    const e = early(380);
    e.wait(399);
    const text = "the array is one too short so the last index is out of range, I'm fairly sure about that";
    const turn = turnOf(text, 'answer', {}, { startedAt: 400 });
    const d = e.p.dispatch({ kind: 'turn', at: 407, heardAt: 406, turn, facts: evidenceFacts(CODE_V1, CODE_V1), brain: null });
    expect(d.say).not.toMatch(/return 1\b/);
    expect(DIAGNOSED as readonly string[]).toContain(d.say);
  });
});

describe('M3 / decision 6: never the same line twice in a row', () => {
  it('M3 (scenario a): three "yes" turns after the failing-input question give no line twice in a row', () => {
    const e = early(380);
    const lines: string[] = [];
    for (const at of [400, 420, 440, 460]) {
      const { d } = e.talk(at, "yes that's right, I'm fairly sure about that", 'answer', {}, 1.2, JUDGED);
      lines.push(d.say ?? '');
    }
    for (let i = 1; i < lines.length; i += 1) expect(lines[i], lines.join(' | ')).not.toBe(lines[i - 1]);
    expect(lines.every((l) => l !== '')).toBe(true);
  });

  it('decision 6: a "go on" said last is not said again: the next variant comes', () => {
    const e = early(186);
    const a = e.talk(190, 'and for every amount we look at each coin', 'thinking', {}, 2.5).d.say;
    const b = e.talk(200, 'and for every amount we look at each coin', 'thinking', {}, 2.5).d.say;
    if (a !== null && b !== null) expect(b).not.toBe(a);
  });
});

describe('m9: a failing-input reply is short and does not quote a line just quoted', () => {
  it('m9: every reply to the crash question has at most 25 words; the line\'s code is not quoted again within two lines', () => {
    const e = early(380);
    const said: string[] = [];
    for (const [at, text] of [[400, 'I think it returns minus one'], [420, 'hmm I am not sure about it'], [440, 'maybe it returns zero'], [460, 'I still do not see it']] as const) {
      const { d } = e.talk(at, text, 'answer', {}, 1.2, JUDGED);
      said.push(d.say ?? '');
    }
    for (const line of said) expect(line.split(/\s+/).length, line).toBeLessThanOrEqual(FAIL_REPLY_MAX_WORDS);
    const quoted = said.map((l) => /`dp\[i\] = /.test(l));
    for (let i = 1; i < quoted.length; i += 1) expect(quoted[i] && (quoted[i - 1] || quoted[i - 2]), said.join(' | ')).toBeFalsy();
  });
});

describe('decision 5: "Can I explain how I would solve it?" is an offer', () => {
  for (const text of ['okay can I explain how I would solve it', 'okay I think I know how to do it, can I explain my approach', 'let me walk you through my idea']) {
    it(`decision 5: "${text}" → "Sure, go ahead.", the approach question pending, no clarifier`, () => {
      const e = early(30);
      const { d } = e.talk(31, text, 'question');
      expect(d.say).toBe(OFFER_REPLY);
      expect(d.effects).not.toContain('answerQuestion');
      expect(e.p.view().pending).toBe('approach');
    });
  }

  it('decision 5: the explanation after it is answered as the approach', () => {
    const e = early(30);
    e.talk(31, 'can I explain my approach', 'question');
    const { d } = e.talk(40, 'I would use dynamic programming with a table of the fewest coins for each amount', 'approach', DP, 2.5);
    expect(d.say).not.toBeNull();
    expect(isGoOn(d.say)).toBe(false);
  });
});

describe('m3: steps told without a technique name are an approach attempt', () => {
  const STEPS = "I would fill a table from zero up to the amount and take the minimum over the coins, that's what I'm going with";
  for (const cat of ['answer', 'thinking'] as const) {
    it(`m3 (${cat}): "${STEPS.slice(0, 40)}…" is not met with the approach question again`, () => {
      const e = early(186);
      const { d } = e.talk(190, STEPS, cat, {}, 2.5);
      expect(d.say).not.toBeNull();
      expect((REASK.approach ?? []) as readonly string[]).not.toContain(d.say);
      expect(d.say).not.toMatch(/how would you solve it|what steps/i);
    });
  }

  // Changed in wave 10 (the lead's addition 3): a turn that ends in a hold ("…I need to think") is a
  // hold in every phase, a question open or not: no reply is owed, and asking again would talk into it.
  it('m3 (wave 10): a vague answer that ends in a hold gets no line; the approach question stays open', () => {
    const e = early(186);
    const { d } = e.talk(190, 'hmm I am not sure yet, I need to think', 'thinking', {}, 2.5);
    expect(d.say).toBeNull();
    expect(d.move).toBe('silent');
  });

  it('m3 guard: a vague answer with no hold still gets the approach question again', () => {
    const e = early(186);
    const { d } = e.talk(190, 'hmm I am not sure yet how to start', 'thinking', {}, 2.5);
    expect(d.say).not.toBeNull();
  });
});

describe('decision 6: the engine never says the line said last again, whatever produced it', () => {
  it('decision 6: "let me run it" twice while the tests run: the second reply is shorter, not the same line', () => {
    const p = createEngine(initWith());
    p.dispatch({ kind: 'start', at: 0 });
    p.dispatch({ kind: 'codeChanged', at: 10, lines: 8, chars: 200 });
    const done = p.dispatch({ kind: 'doneButton', at: 20 });
    expect(done.effects).toContain('judge');
    const said: (string | null)[] = [];
    for (const at of [25, 35]) {
      const d = p.dispatch({ kind: 'turn', at, heardAt: at - 1, turn: turnOf('let me run it', 'willRun', {}, { startedAt: at - 2 }), facts: evidenceFacts(null, null), brain: null });
      if (d.say) p.dispatch({ kind: 'spoken', at: at + 3, move: d.move, line: d.say, outcome: 'played' });
      said.push(d.say);
    }
    expect(said[0]).toBe(TESTS_RUNNING);
    expect(said[1]).not.toBeNull();
    expect(said[1]).not.toBe(said[0]);
  });
});

describe('M6 / decision 4, policy side: a reply dropped because the explanation went on is never taken as heard', () => {
  it('M6: the complexity question dropped before it played is asked for the joined explanation, not parked unheard', () => {
    const e = early(30);
    const p = e.p;
    const first = 'so the idea is that we keep a table of the fewest coins for each amount';
    const both = `${first} and for every amount we look at each coin`;
    p.dispatch({ kind: 'floor', at: 31, open: true });
    const d1 = p.dispatch({ kind: 'turn', at: 40, heardAt: 37.5, turn: turnOf(first, 'approach', DP, { startedAt: 31 }), facts: evidenceFacts(null, null), brain: null });
    p.dispatch({ kind: 'floor', at: 40, open: false });
    expect(d1.move).toBe('askComplexity');
    p.dispatch({ kind: 'floor', at: 40.5, open: true });
    p.dispatch({ kind: 'spoken', at: 46.5, move: d1.move, line: d1.say ?? '', outcome: 'dropped' });
    const d2 = p.dispatch({ kind: 'turn', at: 46.5, heardAt: 44, turn: turnOf(both, 'approach', DP, { startedAt: 31 }), facts: evidenceFacts(null, null), brain: null });
    expect(d2.move).toBe('askComplexity');
    expect(d2.say).not.toBe(d1.say);
    expect(PARK_LINES as readonly string[]).not.toContain(d2.say);
  });
});

describe('decision 6: "okay, I\'ll do it then" during the crash talk is not answered with the crash again', () => {
  it('decision 6: they go to the code: a short go-ahead', () => {
    const e = early(380);
    const { d } = e.talk(400, "okay I'll do it then", 'startCoding', {}, 2.5, JUDGED);
    expect(GO_AHEAD_FIX as readonly string[]).toContain(d.say);
  });
});
