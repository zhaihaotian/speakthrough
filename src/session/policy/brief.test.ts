// brief(): every TurnBrief field, and that asking for a brief changes nothing.

import { describe, expect, it } from 'vitest';
import type { BriefRequest, CandidateTurn, CodeFacts } from '@/contracts';
import { SUMMARY_V1 } from '../fixtures/evidenceCoinChange';
import { createPolicy } from '../policy';
import { evidenceFacts, evidenceTurn, replayEvidence } from './evidenceDriver';
import { begin, initWith, said, turnOf, typed } from './testkit';

const NO_FACTS: CodeFacts = { lines: [], missingLines: [], syntax: null, codeLines: 0, changedSinceJudge: true };

function request(at: number, turn: CandidateTurn, facts: CodeFacts = NO_FACTS, heardAt = at - 1): BriefRequest {
  return { at, heardAt, turn, facts };
}

describe('brief()', () => {
  it('is pure: the same request twice gives the same brief, and the view does not change', () => {
    const r = replayEvidence({ track: 'R', until: 400 });
    const view = r.policy.view();
    const req = { at: 401.5, heardAt: 399, turn: evidenceTurn(33, 'R', 401.5), facts: evidenceFacts(null, null) };
    const a = r.policy.brief(req);
    expect(r.policy.brief(req)).toEqual(a);
    expect(r.policy.view()).toEqual(view);
    expect(r.policy.dispatch({ kind: 'turn', ...req, brain: null }).say).toBe(a.fallback.say);
  });

  it('before the start, after the end, and for filler: callBrain false', () => {
    const p = createPolicy(initWith());
    expect(p.brief(request(5, turnOf('what is k?', 'question'))).callBrain).toBe(false);
    p.dispatch({ kind: 'start', at: 0 });
    expect(p.brief(request(5, turnOf('um uh', 'smallTalk')))).toMatchObject({ callBrain: false, mustReply: false, maySpeak: false });
    expect(p.brief(request(5, turnOf('what is k?', 'question'))).callBrain).toBe(true);
    p.dispatch({ kind: 'endPressed', at: 10 });
    p.dispatch({ kind: 'endPressed', at: 11 });
    expect(p.brief(request(12, turnOf('what is k?', 'question'))).callBrain).toBe(false);
  });

  it('a done going to the judge: callBrain false, the fallback carries no words', () => {
    const p = begin();
    p.dispatch(said(30, 'approach', { approach: { id: 'window-last-seen', quality: 'optimal' }, time: 'O(n)', space: 'O(k)' }));
    p.dispatch(typed(60));
    const b = p.brief(request(100, turnOf("I'm done.", 'done')));
    expect(b).toMatchObject({ callBrain: false, addressed: true, mustReply: true, fallback: { move: 'silent', say: null } });
  });

  it('phase, strictness and seconds left', () => {
    const p = begin(initWith({ strictness: 'collaborative' }));
    expect(p.brief(request(600, turnOf('hmm so', 'thinking')))).toMatchObject({ phase: 'discussing', strictness: 'collaborative', secLeft: 2100 });
    const practice = begin(initWith({ format: 'practice' }, { totalSec: null }));
    expect(practice.brief(request(600, turnOf('so', 'thinking'))).secLeft).toBeNull();
  });

  it('pending: the exact spoken line and seconds since its playback ended; lastLine verbatim', () => {
    const r = replayEvidence({ track: 'R', until: 395 });
    const asked = r.spoken.filter((s) => s.move === 'askFailingInput').at(-1);
    const b = r.policy.brief({ at: 401.5, heardAt: 399, turn: evidenceTurn(33, 'R', 401.5), facts: evidenceFacts(null, null) });
    expect(b.pending).toEqual({ ask: 'failingInput', line: asked?.line, secAgo: 401.5 - (asked?.at ?? 0) });
    expect(b.lastLine).toBe(asked?.line);
    expect(b.failing).toEqual({ input: 'coins = [2], amount = 3', expected: '-1', crashed: true });
    expect(b.answersPending).toBe(true);
    expect(b.mustReply).toBe(true);
  });

  it('facts: the judge result, the first failure with its crash, the line now and the syntax check, as plain sentences', () => {
    const r = replayEvidence({ track: 'R', until: 400 });
    const facts = evidenceFacts('a = 1\nreturn dp[amount]\n', null, [2, 40]);
    const b = r.policy.brief({ at: 401, heardAt: 400, turn: evidenceTurn(34, 'R', 401), facts });
    expect(b.facts).toEqual([
      'Hidden tests: 0 of 15 pass (code version 1).',
      'On coins = [2], amount = 3 (expected -1) line 10 `dp[i] = min(dp[i] , dp[i - value] + 1)` raises IndexError: list index out of range.',
      'The code in the editor changed since version 1 was judged.',
      'Line 2 of the editor now: `return dp[amount]`.',
      'The editor has 2 lines; there is no line 40.',
      'Python parses the code without a syntax error.',
      // What the interviewer already answered (the replay's stand-in answers to the two questions).
      'Already told the candidate: "(answer 37.2)"',
      'Already told the candidate: "(answer 68.2)"',
    ]);
    expect(SUMMARY_V1.passed).toBe(0);
  });

  it('addressed: questions, code questions, the Ask button and typed questions; mustReply follows', () => {
    const p = begin();
    expect(p.brief(request(30, turnOf('is k ever 0', 'question'))).addressed).toBe(true);
    expect(p.brief(request(30, turnOf('line 3?', 'codeQuestion'))).addressed).toBe(true);
    expect(p.brief(request(30, turnOf('so then', 'thinking', {}, { closedBy: 'ask' })))).toMatchObject({ addressed: true, mustReply: true });
    expect(p.brief(request(30, turnOf('can it be empty?', 'thinking', {}, { typed: true, closedBy: 'typed' }))).addressed).toBe(true);
    expect(p.brief(request(30, turnOf('so I loop over it', 'thinking')))).toMatchObject({ addressed: false, mustReply: false, maySpeak: false });
  });

  it('maySpeak: an idea before coding may get a reaction; thinking aloud while coding may not', () => {
    const p = begin();
    const idea = turnOf('I would keep a window', 'approach', { approach: { id: 'window-last-seen', quality: 'optimal' } });
    expect(p.brief(request(30, idea))).toMatchObject({ maySpeak: true, mustReply: false });
    p.dispatch(said(30, 'approach', { approach: { id: 'window-last-seen', quality: 'optimal' }, time: 'O(n)', space: 'O(k)' }));
    p.dispatch(typed(60));
    expect(p.brief(request(90, turnOf('now the loop', 'thinking'))).maySpeak).toBe(false);
  });

  it('covered, missing and the next goal', () => {
    const p = begin();
    p.dispatch(said(30, 'approach', { approach: { id: 'window-last-seen', quality: 'optimal' } }));
    const b = p.brief(request(40, turnOf('so then', 'thinking')));
    expect(b.covered).toEqual(['approach']);
    expect(b.missing).toEqual(['clarify', 'complexity', 'edgeCases', 'verify', 'hiddenTests', 'followUp']);
    expect(b.nextGoal).toBe('Ask for the time and space complexity.');
  });

  it('hint: the next rung only when they are stuck (or answer a check-in), else null', () => {
    const p = begin();
    expect(p.brief(request(30, turnOf('so then', 'thinking'))).hint).toBeNull();
    const b = p.brief(request(30, turnOf("I'm stuck", 'stuck')));
    expect(b.hint?.level).toBe(2);
    expect(b.hint?.rung).toBe(b.fallback.say);
  });

  it('mandatory: only when the turn itself triggers a fixed move (the self-assessment answered → last questions)', () => {
    const p = begin();
    p.dispatch({ kind: 'endPressed', at: 100 });
    p.dispatch({ kind: 'spoken', at: 104, move: 'selfAssess', line: "Okay, let's stop here. How do you think it went?", outcome: 'played' });
    const b = p.brief(request(112, turnOf('I think it went fine overall', 'answer'), NO_FACTS, 110));
    expect(b).toMatchObject({ mandatory: true, mustReply: true, fallback: { move: 'wrapUp' } });
    expect(p.brief(request(112, turnOf('can I ask something?', 'question'))).mandatory).toBe(false);
  });

  it('a dropped reply is still owed: the next turn has mustReply true until a reply is played', () => {
    const p = begin();
    const d = p.dispatch({ kind: 'turn', at: 30, heardAt: 29, turn: turnOf('how long is s?', 'codeQuestion'), facts: NO_FACTS, brain: null });
    expect(d.say).not.toBeNull();
    p.dispatch({ kind: 'spoken', at: 33, move: d.move, line: d.say ?? '', outcome: 'dropped' });
    expect(p.brief(request(40, turnOf('so I loop over it', 'thinking'))).mustReply).toBe(true);
    const reply = p.dispatch({ kind: 'turn', at: 40, heardAt: 39, turn: turnOf('so I loop over it', 'thinking'), facts: NO_FACTS, brain: null });
    expect(reply.move).not.toBe('silent');
    p.dispatch({ kind: 'spoken', at: 42, move: reply.move, line: reply.say ?? '', outcome: 'played' });
    expect(p.brief(request(50, turnOf('so I loop over it', 'thinking'))).mustReply).toBe(false);
  });
});
