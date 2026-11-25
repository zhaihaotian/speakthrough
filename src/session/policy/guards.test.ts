// The supervisor's guards on the brain's words (A21, policy part). Rule-breaking replies are made
// from the fixture's scripted verdicts with one field changed, so every other field stays real.

import { describe, expect, it } from 'vitest';
import type { BrainTurn, BrainVerdict, CodeFacts } from '@/contracts';
import { SCRIPTED_BRAIN, SUMMARY_V1, scriptedBrainTurn } from '../fixtures/evidenceCoinChange';
import { replayEvidence } from './evidenceDriver';
import type { Replay } from './evidenceDriver';
import { begin, OPTIMAL, said, turnOf, typed } from './testkit';

function patched(seg: number, patch: Partial<BrainVerdict>, from = seg): BrainTurn {
  const base = scriptedBrainTurn(from);
  if (!base) throw new Error(`no scripted brain for ${from}`);
  return { ...base, verdict: { ...base.verdict, ...patch } };
}

/** Track S with one turn's brain replaced; returns the replay and that turn's decision. */
function withBrain(seg: number, brain: BrainTurn | null): { r: Replay; d: ReturnType<Replay['turnStep']>['decision'] } {
  const r = replayEvidence({ track: 'S', brain: (s) => (s === seg ? brain : undefined) });
  return { r, d: r.turnStep(seg).decision };
}

const fallbackOf = (seg: number): string | null => replayEvidence({ track: 'R' }).turnStep(seg).decision.say;

describe('A21 (policy part): brain replies that break a rule never reach the candidate', () => {
  it('A21 (policy part): "wrong" is replaced by the fallback', () => {
    const { d } = withBrain(33, patched(33, { say: "That's wrong, it crashes on line 10. Why?" }));
    expect(d.words).toBe('bank');
    expect(d.say).not.toMatch(/wrong/i);
    expect(d.say).toMatch(/line 10/);
  });

  it('A21 (policy part): a reply the AI guard removed (say null, guardNote) on a turn that must be answered gets the fallback', () => {
    const { r, d } = withBrain(34, patched(34, { say: null, guardNote: 'names a technique first' }));
    expect(d).toMatchObject({ words: 'bank', move: 'answerCode' });
    expect(d.say).toBe(r.turnStep(34).brief?.fallback.say);
  });

  it('A21 (policy part): three sentences, or more than 35 words, are replaced', () => {
    expect(withBrain(30, patched(30, { say: 'Sure. Go ahead. Run it.' })).d.words).toBe('bank');
    const long = `Sure, ${'go ahead and run it and then '.repeat(6)}tell me.`;
    expect(withBrain(30, patched(30, { say: long })).d.words).toBe('bank');
  });

  it('A21 (policy part): role confusion ("I will add a check") is replaced', () => {
    const { d } = withBrain(38, patched(38, { say: 'I will add a check for amount zero on line 5.' }));
    expect(d.words).toBe('bank');
    expect(d.say).toMatch(/line 5/);
  });

  it('A21 (policy part): a hint when brief.hint is null is replaced', () => {
    const { r, d } = withBrain(26, patched(26, { say: 'Think about the smaller amounts first.', intent: 'hint' }));
    expect(r.turnStep(26).brief?.hint).toBeNull();
    expect(d).toMatchObject({ words: 'bank', hintLevel: null });
    expect(r.policy.view().checklist.hintsUsed).toBe(0);
  });

  it('A21 (policy part): silence when mustReply: the fallback line is spoken', () => {
    const { r, d } = withBrain(30, patched(30, { act: 'silent', say: null, intent: null }));
    expect(r.turnStep(30).brief?.mustReply).toBe(true);
    expect(d.words).toBe('bank');
    expect(d.say).toMatch(/run it|go ahead/i);
  });

  it('A21 (policy part): words when the turn may not be answered (thinking aloud while coding) are dropped: silent', () => {
    const { r, d } = withBrain(21, patched(21, { say: 'Thanks for letting me know.', intent: 'ack', act: 'reply', kind: 'thinking', answersPending: false }, 30));
    expect(r.turnStep(21).brief?.maySpeak).toBe(false);
    expect(d).toMatchObject({ move: 'silent', say: null });
  });

  it('A21 (policy part): a repeat of a recent interviewer line is replaced', () => {
    const repeat = SCRIPTED_BRAIN[26]?.say ?? '';
    const { d } = withBrain(27, patched(27, { say: repeat, intent: 'rephraseLast', act: 'reply' }, 26));
    expect(d.words).toBe('bank');
    expect(d.say).not.toBe(repeat);
  });

  it('A21 (policy part): agreement words while the failing test crashed are replaced (items 11 and 15)', () => {
    for (const seg of [33, 38]) {
      const { d } = withBrain(seg, patched(seg, { say: 'Yes, exactly. What happens on that line?' }));
      expect(d.words, String(seg)).toBe('bank');
      expect(d.say).not.toMatch(/\b(yes|right|correct|exactly|sure|good)\b/i);
    }
  });

  it('A21 (policy part): asking for a covered item is replaced (complexity already stated)', () => {
    const p = begin();
    p.dispatch({ kind: 'floor', at: 20, open: true });
    const facts: CodeFacts = { lines: [], missingLines: [], syntax: null, codeLines: 0, changedSinceJudge: true };
    const turn = turnOf('I keep a window, O(n) time and O(k) space. Is that okay?', 'checkIdea', {
      also: ['approach', 'complexity'], approach: { id: 'window-last-seen', quality: 'optimal' }, time: 'O(n)', space: 'O(k)',
    });
    const ask = patched(26, { say: 'What are the time and space complexity?', intent: 'askComplexity', kind: 'checkIdea', also: ['approach', 'complexity'], time: 'O(n)', space: 'O(k)', approach: { id: 'window-last-seen', quality: 'optimal' } });
    const d = p.dispatch({ kind: 'turn', at: 30, heardAt: 29, turn, facts, brain: ask });
    expect(d.words).toBe('bank');
    expect(d.move).toBe('goAhead');
  });

  it('A21 (policy part): a second encouragement within 180 s is replaced', () => {
    const r = replayEvidence({ track: 'S' });
    expect(r.turnStep(39).decision.move).toBe('encourage');
    const brain = scriptedBrainTurn(39);
    const turn = { id: 'again', text: 'This is so frustrating.', draft: 'This is so frustrating.', typed: false, lang: 'en' as const, closedBy: 'silence' as const, startedAt: 600, info: { ...SCRIPTED_BRAIN[39], text: 'This is so frustrating.', category: 'thinking' as const, also: [], approach: null, time: null, space: null, edgeIds: [] } };
    const facts: CodeFacts = { lines: [], missingLines: [], syntax: null, codeLines: 13, changedSinceJudge: false };
    const d = r.policy.dispatch({ kind: 'turn', at: 610, heardAt: 609, turn, facts, brain });
    expect(d.move).not.toBe('encourage');
  });
});

describe('accepted brain words', () => {
  // Wave 8, decision 1: a silent verdict is decided as layer 1 alone, so the words are layer 1's ('bank', was 'brain').
  it('a deliberate silence stands when no reply is owed: nothing is asked, the approach is still ticked', () => {
    const r = replayEvidence({ track: 'S', until: 205 });
    const step = r.turnStep(22);
    expect(step.decision).toMatchObject({ move: 'silent', say: null, words: 'bank' });
    // The brain said the turn does not answer the open question: it stays open, exactly as it was.
    expect(step.brief?.pending?.ask).toBe('approach');
    expect(r.policy.view().pending).toBe('approach');
    expect(r.policy.view().checklist.approach).toBeDefined();
  });

  it('a confirm that asks the next goal leaves that goal pending', () => {
    const r = replayEvidence({ track: 'S', until: 252 });
    expect(r.turnStep(25).decision.intent).toBe('confirm');
    expect(r.policy.view().pending).toBe('complexity');
  });

  it('a probe that asks about the crash keeps the failing input pending; one that asks nothing closes it', () => {
    const r = replayEvidence({ track: 'S', until: 410 });
    expect(r.policy.view().pending).toBe('failingInput');
    // ACC-m12 (lead, fix wave): the scripted reply at 38 is now a question, so the probe that asks
    // nothing is scripted here (it was the fixture's own imperative before).
    const asksNothing = patched(38, { say: 'Check line 5 when the amount is zero.' });
    const s = replayEvidence({ track: 'S', until: 545, brain: (seg) => (seg === 38 ? asksNothing : undefined) });
    expect(s.turnStep(38).decision.say).toBe('Check line 5 when the amount is zero.');
    expect(s.policy.view().pending).toBeNull();
    const asks = replayEvidence({ track: 'S', until: 545 });
    expect(asks.turnStep(38).decision.say).toBe(SCRIPTED_BRAIN[38]?.say);
    expect(asks.policy.view().pending).toBe('failingInput');
  });

  it('a mandatory move keeps its meaning: the brain may word it only with every number and line in it', () => {
    const facts: CodeFacts = { lines: [], missingLines: [], syntax: null, codeLines: 9, changedSinceJudge: false };
    // Done without having traced anything: the pipeline asks for a walkthrough first; tracing it
    // makes the TURN trigger the fixed crash question.
    const setup = () => {
      const p = begin();
      p.dispatch({ kind: 'floor', at: 1, open: false });
      p.dispatch(said(30, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' }));
      p.dispatch(typed(60));
      p.dispatch({ kind: 'doneButton', at: 100 });
      const walk = p.dispatch({ kind: 'judged', at: 101, version: 1, result: SUMMARY_V1 });
      expect(walk.move).toBe('askWalkthrough');
      p.dispatch({ kind: 'spoken', at: 104, move: walk.move, line: walk.say ?? '', outcome: 'played' });
      return p;
    };
    const turn = turnOf('So for coins two and amount three I go through the loop', 'tracing');
    const fallback = setup().brief({ at: 112, heardAt: 110, turn, facts }).fallback;
    expect(fallback.say).toMatch(/coins = \[2\], amount = 3.*line 10/);
    const reply = (say: string) => patched(33, { say, intent: 'probe', kind: 'tracing', answersPending: true });
    const kept = setup().dispatch({ kind: 'turn', at: 112, heardAt: 110, turn, facts, brain: reply('Try coins = [2], amount = 3: line 10 raises an IndexError. Why?') });
    expect(kept).toMatchObject({ move: fallback.move, words: 'brain' });
    const lost = setup().dispatch({ kind: 'turn', at: 112, heardAt: 110, turn, facts, brain: reply('Look at the failing test again. Why does it crash?') });
    expect(lost).toMatchObject({ move: fallback.move, words: 'bank', say: fallback.say });
  });

  it('an accepted hint counts: hintsUsed and the ladder move up by one', () => {
    const p = begin();
    const facts: CodeFacts = { lines: [], missingLines: [], syntax: null, codeLines: 0, changedSinceJudge: true };
    const turn = turnOf("I'm stuck, I don't know how to start.", 'stuck');
    const brief = p.brief({ at: 30, heardAt: 29, turn, facts });
    expect(brief.hint?.level).toBe(2);
    const d = p.dispatch({ kind: 'turn', at: 30, heardAt: 29, turn, facts, brain: patched(2, { say: 'What do you need to remember about the characters you have seen?', intent: 'hint', kind: 'stuck' }) });
    expect(d).toMatchObject({ move: 'hint', words: 'brain', hintLevel: 2 });
    expect(p.view()).toMatchObject({ hintLevel: 2, checklist: { hintsUsed: 1 } });
  });
});

describe('fallback of the R track is the bank line the brief promised', () => {
  it('turn 33', () => {
    // Wave 4 (ACC-m5): the acknowledgement and the crash are one sentence, the question the second.
    // Wave 6 (m9, M3): at most about 25 words; the question just before named the input and the
    // IndexError on line 10, so the reply acknowledges -1 and asks about line 10 without saying both again.
    const line = fallbackOf(33) ?? '';
    expect(line).toMatch(/^Okay, -1 is what I'd expect there\. .*line 10.*\?$/);
    expect(line.split(/\s+/).length).toBeLessThanOrEqual(25);
  });
});
