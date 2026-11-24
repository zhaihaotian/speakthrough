// Iteration-2 fix wave, policy part: the findings of the acceptance verifier (ACC-M1 … ACC-m6) and
// the lead's decisions 4–6 (docs/briefs/iter2/fixwave.md). Each test failed on the build before the
// fix. Track R is replayed through the real policy by evidenceDriver.ts; the split of the DP
// explanation that track R really produced in the app ([22], [23], [24, 25]) is built by hand here.

import { describe, expect, it } from 'vitest';
import type { BrainTurn, BrainVerdict, CodeFacts, Decision, Policy } from '@/contracts';
import { scriptedBrainTurn } from '../fixtures/evidenceCoinChange';
import { createPolicy } from '../policy';
import { normalise, questionSentence, sameQuestion, sentenceCount } from './cues';
import { evidenceFacts, replayEvidence } from './evidenceDriver';
import type { Replay } from './evidenceDriver';
import { ASK_COMPLEXITY_REACT, COMPLEXITY_SHORT, PARK_COMPLEXITY, PARK_LINES, REASK, crashQuestion, failReplyLine } from './talkLines';
import { createV3, variant } from './v3state';
import { OPTIMAL, initWith, judged, turnOf, typed } from './testkit';

const NO_FACTS: CodeFacts = { lines: [], missingLines: [], syntax: null, codeLines: 0, changedSinceJudge: true };
const COMPLEXITY_Q = /complexit|running time grow|work grow|extra memory/i;

function patched(seg: number, patch: Partial<BrainVerdict>): BrainTurn {
  const base = scriptedBrainTurn(seg);
  if (!base) throw new Error(`no scripted brain for ${seg}`);
  return { ...base, verdict: { ...base.verdict, ...patch } };
}

/**
 * Track R up to just after the complexity question was played. Wave 4 (ACC-M1): the cut-off turn
 * of 203.5 gets only "Go on.", so the question comes at 249.5 (played by 253).
 */
function afterComplexityAsk(): Replay {
  const r = replayEvidence({ track: 'R', until: 255 });
  expect(r.policy.view().pending).toBe('complexity');
  return r;
}

/** A turn of track R's real split: the explanation goes on after the question ("…maintain this"). */
function explanationGoesOn(p: Policy, text = 'So each slot keeps the smallest count for that amount and we maintain this'): Decision {
  p.dispatch({ kind: 'floor', at: 256, open: true });
  const request = { at: 263.2, heardAt: 262, turn: turnOf(text, 'answer', {}, { startedAt: 256 }), facts: NO_FACTS };
  const brief = p.brief(request);
  expect(brief.fallback.move).not.toBe('goAhead');
  const d = p.dispatch({ kind: 'turn', ...request, brain: null });
  p.dispatch({ kind: 'floor', at: 263.2, open: false });
  return d;
}

/** Complexity questions decided before the first judge and not dropped. */
function complexityAsksBeforeJudge(r: Replay): string[] {
  const firstJudge = r.steps.find((s) => s.event.kind === 'judged')?.at ?? Infinity;
  const dropped = r.spoken.filter((s) => s.outcome === 'dropped').map((s) => s.line);
  return r.steps
    .filter((s) => s.at < firstJudge && s.decision.say !== null && questionSentence(s.decision.say) !== null)
    .map((s) => s.decision.say ?? '')
    .filter((line) => COMPLEXITY_Q.test(questionSentence(line) ?? '') && !dropped.includes(line));
}

describe('ACC-M1 and decision 4: the complexity question', () => {
  it('ACC-M1: a bare answer mid-explanation does not settle it: no go-ahead, the question stays open, no agreement', () => {
    const r = afterComplexityAsk();
    const d = explanationGoesOn(r.policy);
    expect(d.move).not.toBe('goAhead');
    expect(d.say ?? '').not.toMatch(/go ahead|sounds good|makes sense/i);
    // Wave 7, decision 3 retires the "go on" here: the question again, in its short form.
    expect(COMPLEXITY_SHORT as readonly string[]).toContain(d.say);
    expect(r.policy.view().pending).toBe('complexity');
    expect(r.policy.view().complexity).toEqual({ time: null, space: null });
  });

  it('ACC-M1: the brain may not agree with a go-ahead either while no time claim was made', () => {
    const r = afterComplexityAsk();
    const p = r.policy;
    p.dispatch({ kind: 'floor', at: 256, open: true });
    const turn = turnOf('So each slot keeps the smallest count and we maintain this', 'answer', {}, { startedAt: 256 });
    const brain = patched(25, { kind: 'answer', also: [], intent: 'goAhead', say: 'Sounds good. Go ahead and code it.', answersPending: true, time: null, space: null });
    const d = p.dispatch({ kind: 'turn', at: 263.2, heardAt: 262, turn, facts: NO_FACTS, brain });
    expect(d.words).toBe('bank');
    expect(d.say ?? '').not.toMatch(/go ahead|sounds good/i);
    expect(p.view().pending).toBe('complexity');
  });

  it('decision 4: "I don\'t know" settles it without agreement, and the question comes back after the code passes', () => {
    const p = createPolicy(initWith());
    p.dispatch({ kind: 'start', at: 0 });
    p.dispatch({ kind: 'floor', at: 20, open: true });
    const plan = turnOf('I keep a window of the last seen letters', 'approach', { approach: OPTIMAL });
    const asked = p.dispatch({ kind: 'turn', at: 30, heardAt: 29, turn: plan, facts: NO_FACTS, brain: null });
    expect(asked.move).toBe('askComplexity');
    p.dispatch({ kind: 'spoken', at: 33, move: asked.move, line: asked.say ?? '', outcome: 'played' });
    const dunno = turnOf("Hmm, I don't know the complexity yet", 'answer');
    const d = p.dispatch({ kind: 'turn', at: 40, heardAt: 39, turn: dunno, facts: NO_FACTS, brain: null });
    expect(d).toMatchObject({ move: 'ack', say: PARK_COMPLEXITY });
    expect(p.view().pending).toBeNull();
    p.dispatch({ kind: 'spoken', at: 43, move: d.move, line: d.say ?? '', outcome: 'played' });
    p.dispatch(typed(60));
    expect(p.view().phase).toBe('coding');
    const done = p.dispatch({ kind: 'doneButton', at: 200 });
    expect(done.effects).toContain('judge');
    // The pipeline asks for a walkthrough first; once that is answered, the complexity comes back once.
    const walk = p.dispatch(judged(201));
    expect(walk.move).toBe('askWalkthrough');
    p.dispatch({ kind: 'spoken', at: 205, move: walk.move, line: walk.say ?? '', outcome: 'played' });
    const traced = turnOf('With abba the window moves after the second b', 'tracing');
    const back = p.dispatch({ kind: 'turn', at: 220, heardAt: 219, turn: traced, facts: NO_FACTS, brain: null });
    expect(back.move).toBe('askComplexity');
    expect(back.say).toMatch(/complexity\?$/);
  });

  it('decision 4: at most two complexity questions before coding on both tracks, and never a go-ahead without a time claim', () => {
    for (const track of ['S', 'R'] as const) {
      const r = replayEvidence({ track });
      expect(complexityAsksBeforeJudge(r).length, track).toBeLessThanOrEqual(2);
      for (const s of r.steps) expect(s.decision.move, `${track} ${s.at}`).not.toBe('goAhead');
    }
  });

  it('decision 4: after two asks the next turn parks the question with the line that does not agree', () => {
    const r = replayEvidence({ track: 'R' });
    const parked = r.steps.find((s) => s.decision.say?.includes("We'll come back to") || s.decision.say?.includes('come back to that'));
    expect(parked, 'a parking line').toBeDefined();
    expect(parked?.decision.say ?? '').not.toMatch(/\b(sounds good|good|great|makes sense|go ahead)\b/i);
    expect(r.steps.filter((s) => s.at > (parked?.at ?? 0) && s.at < 378 && COMPLEXITY_Q.test(questionSentence(s.decision.say ?? '') ?? ''))).toEqual([]);
  });

  it('decision 4: the parking lines agree with nothing and ask nothing', () => {
    expect(PARK_LINES[0]).toBe("Okay, let's see it in code. We'll come back to complexity.");
    for (const line of PARK_LINES) {
      expect(line).not.toMatch(/\b(sounds good|good|great|makes sense|go ahead|yes|right|sure)\b|\?/i);
      expect(sentenceCount(line)).toBeLessThanOrEqual(2);
    }
  });

  it('decision 4: the brain may not ask a third time', () => {
    const r = replayEvidence({ track: 'S', until: 268 });
    expect(complexityAsksBeforeJudge(r)).toHaveLength(2);
    const p = r.policy;
    p.dispatch({ kind: 'floor', at: 280, open: true });
    const turn = turnOf('Okay, okay', 'smallTalk', {}, { startedAt: 280 });
    const brain = patched(26, { kind: 'smallTalk', also: [], intent: 'askComplexity', say: 'So how fast is it, and how much memory does it need, in big O?', answersPending: true });
    const d = p.dispatch({ kind: 'turn', at: 288.5, heardAt: 287, turn, facts: NO_FACTS, brain });
    expect(questionSentence(d.say ?? '') ?? '').not.toMatch(/big O|complexit/i);
  });
});

describe('ACC-M2 (decision 5): the crash question names no single subscript without a fact', () => {
  it('line 10 with dp[i] and dp[i - value]: asks about the length of dp and which index; never i - value alone', () => {
    const q = crashQuestion('dp[i] = min(dp[i] , dp[i - value] + 1)', 'IndexError');
    expect(q).not.toMatch(/i - value/);
    expect(q).toMatch(/`dp`/);
    expect(q).toMatch(/which index/i);
  });

  it('one subscript on the line is the one that overflowed: it may be named', () => {
    expect(crashQuestion('dp[value] = 1', 'IndexError')).toBe('How long is `dp` there, and what is `value`?');
  });

  it('two different lists on the line: no single list or index is named', () => {
    const q = crashQuestion('total = prices[i] + fees[i + 1]', 'IndexError');
    expect(q).not.toMatch(/`(prices|fees|i \+ 1|i)`/);
    expect(q).toMatch(/which index/i);
  });

  it('track R at 400: the reply to "-1" does not point at i - value', () => {
    expect(replayEvidence({ track: 'R' }).turnStep(33).decision.say ?? '').not.toMatch(/i - value/);
  });
});

describe('ACC-M3 (decision 6): a crash judged before an edit is "the last run, before your edit"', () => {
  it('track R at 465 (V2 in the editor): the line-10 crash is not stated in the present tense', () => {
    const say = replayEvidence({ track: 'R' }).turnStep(34).decision.say ?? '';
    expect(say).toMatch(/before your edit/);
    expect(say).not.toMatch(/the tests crash/i);
  });

  it('no line named, code changed: "The last run, before your edit, …"', () => {
    const r = replayEvidence({ track: 'R', until: 470 });
    const p = r.policy;
    const facts = evidenceFacts('x = 1\n', null);
    const d = p.dispatch({ kind: 'turn', at: 500, heardAt: 499, turn: turnOf('what is wrong with my code', 'codeQuestion'), facts, brain: null });
    expect(d.say).toMatch(/before your edit/);
    const same = { ...facts, changedSinceJudge: false };
    const e = p.dispatch({ kind: 'turn', at: 520, heardAt: 519, turn: turnOf('why does it crash', 'codeQuestion'), facts: same, brain: null });
    expect(e.say).not.toMatch(/before your edit/);
  });

  it('the failing-input reply says the crash was before the edit when the code changed', () => {
    const crash = { type: 'IndexError', line: 10, lineText: 'dp[i] = min(dp[i] , dp[i - value] + 1)' };
    const line = failReplyLine({ input: 'coins = [2], amount = 3', expected: '-1', value: '-1', valueMatches: true, crash, rung: 1, stale: true });
    expect(line).toMatch(/before your edit/);
    expect(line).not.toMatch(/raises/);
  });
});

describe('ACC-m1: the repeat guard compares the question sentence', () => {
  it('two lines with different lead-ins and the same question are the same question', () => {
    expect(sameQuestion('Okay. So what would the time and space complexity be?', 'That makes sense. What would the time and space complexity be?')).toBe(true);
    expect(sameQuestion('What would be the time and space complexity?', 'Okay, that works. What would the time and space complexity be?')).toBe(true);
    expect(sameQuestion('Okay. And the time complexity?', 'Okay. And the space complexity?')).toBe(false);
    expect(sameQuestion('Okay, go on.', 'Okay, go on.')).toBe(false);
  });

  it('a variant whose question was among the last three lines is skipped', () => {
    const v = createV3();
    const options = REASK.complexity ?? [];
    expect(variant(v, 'reask', options, ['Right. What about the time and space complexity?'])).toBe(options[1]);
  });

  it('the brain\'s words are replaced when their question repeats one of the last three lines', () => {
    const r = replayEvidence({ track: 'S', until: 255 });
    const p = r.policy;
    p.dispatch({ kind: 'floor', at: 252, open: true });
    const turn = turnOf('Is that okay?', 'checkIdea', {}, { startedAt: 252 });
    const brain = patched(26, { say: 'Right. What would the time and space complexity be?', intent: 'askComplexity' });
    const d = p.dispatch({ kind: 'turn', at: 258.2, heardAt: 257, turn, facts: NO_FACTS, brain });
    expect(d.words).toBe('bank');
  });

  it('no complexity question sentence is said twice on either track', () => {
    for (const track of ['S', 'R'] as const) {
      const qs = complexityAsksBeforeJudge(replayEvidence({ track })).map((l) => normalise(questionSentence(l) ?? ''));
      expect(new Set(qs).size, track).toBe(qs.length);
    }
  });
});

describe('ACC-m2: "this line" and back-to-back questions', () => {
  it('track R at 476: "this line" is line 11 that was just discussed, not the crash on line 10', () => {
    const r = replayEvidence({ track: 'R' });
    const say = r.turnStep(36).decision.say ?? '';
    expect(say).toMatch(/line 11/i);
    expect(say).not.toMatch(/line 10/i);
  });

  it('never the same question sentence back to back', () => {
    const r = replayEvidence({ track: 'R' });
    const a = questionSentence(r.turnStep(34).decision.say ?? '');
    const b = questionSentence(r.turnStep(36).decision.say ?? '');
    expect(a !== null && b !== null && sameQuestion(a, b)).toBe(false);
  });

  it('a second question about the crash without a named line falls back to "which part"', () => {
    const r = replayEvidence({ track: 'R', until: 470 });
    const p = r.policy;
    const facts = evidenceFacts('x = 1\n', null);
    const first = p.dispatch({ kind: 'turn', at: 500, heardAt: 499, turn: turnOf('what is wrong with my code', 'codeQuestion'), facts, brain: null });
    const second = p.dispatch({ kind: 'turn', at: 510, heardAt: 509, turn: turnOf('so why does it crash', 'codeQuestion'), facts, brain: null });
    expect(sameQuestion(first.say ?? '', second.say ?? '')).toBe(false);
  });
});

describe('ACC-m4 and ACC-m5: grammar and short answerCode lines', () => {
  it('ACC-m4: the complexity reaction lines are grammatical', () => {
    for (const line of ASK_COMPLEXITY_REACT) expect(line).not.toMatch(/what are the time and space complexity\b/i);
    expect(replayEvidence({ track: 'R' }).turnStep(22).decision.say ?? '').not.toMatch(/What are the time and space complexity\?/);
  });

  it('ACC-m5: a bank answerCode line has at most 2 sentences (both tracks of the code at 464)', () => {
    for (const code of ['parses', 'noColon'] as const) {
      const r = replayEvidence({ track: 'R', code });
      for (const s of r.steps.filter((x) => x.decision.move === 'answerCode')) {
        expect(sentenceCount(s.decision.say ?? ''), s.decision.say ?? '').toBeLessThanOrEqual(2);
      }
    }
  });

  it('ACC-m5: every answerCode branch stays at 2 sentences', () => {
    const r = replayEvidence({ track: 'R', until: 470 });
    const p = r.policy;
    const code = 'a\nb\nc\n';
    const cases: CodeFacts[] = [
      { ...evidenceFacts(code, null, [2]) },
      { ...evidenceFacts(code, null, [2]), changedSinceJudge: false },
      { ...evidenceFacts(code, null, [9]) },
      { ...evidenceFacts(code, null), syntax: { ok: false, line: 2, message: 'invalid syntax' } },
    ];
    cases.forEach((facts, i) => {
      const d = p.dispatch({ kind: 'turn', at: 480 + i * 10, heardAt: 479 + i * 10, turn: turnOf(`line ${i}`, 'codeQuestion'), facts, brain: null });
      expect(sentenceCount(d.say ?? ''), d.say ?? '').toBeLessThanOrEqual(2);
    });
  });
});

describe('ACC-m6: the second askFailingInput has its own wording', () => {
  it('progress first, and a question sentence that differs from the first', () => {
    for (const track of ['S', 'R'] as const) {
      const r = replayEvidence({ track });
      const [first, second] = r.steps.filter((s) => s.event.kind === 'judged').map((s) => s.decision.say ?? '');
      // Wave 4 (ACC-m5): the progress is folded into the first of two sentences.
      expect(second, track).toMatch(/^Most tests pass now, 11 of 15, but /);
      expect(sameQuestion(first ?? '', second ?? ''), track).toBe(false);
      expect(normalise(questionSentence(second ?? '') ?? '')).not.toBe(normalise(questionSentence(first ?? '') ?? ''));
    }
  });

  it('the first crash question of a session keeps the rung-1 wording', () => {
    const r = replayEvidence({ track: 'R', until: 380 });
    const d = r.steps.find((s) => s.event.kind === 'judged')?.decision;
    expect(d?.say).toMatch(/^Let's try coins = \[2\], amount = 3: .*Can you see why\?$/);
  });
});
