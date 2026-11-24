// Iteration 2, wave 5, policy package: NM1 (lead decision 1: the cut-off safety net and the
// narrowed detector), m7 / the rest of N5 (decision 6: a stale crash is not quizzed) and m3 (a
// deferral lets the question go). Each test failed before the change.

import { describe, expect, it } from 'vitest';
import type { BrainTurn, Decision } from '@/contracts';
import { CODE_V1, scriptedBrainTurn } from '../fixtures/evidenceCoinChange';
import { defers, dangling, questionSentence } from './cues';
import { CUT_OFF_REPLY_SEC } from './cutOff';
import { evidenceFacts, replayEvidence } from './evidenceDriver';
import { DEFER_LINE, GO_ON, GO_ON_SHORT } from './talkLines';
import { turnOf } from './testkit';
import { passed } from './wave4-path';
import { early } from './wave5-kit';

const APPROACH = "I would use dynamic programming, a dp array of size amount plus one, that's the approach I'm going with";
const CUT = 'I would use dynamic programming with a dp array, which means you need';
const isGoOn = (line: string | null): boolean => [...GO_ON, ...GO_ON_SHORT].includes(line as never);

describe('NM1 (decision 1): the narrowed detector', () => {
  it('the probe phrases are finished answers', () => {
    for (const text of [
      'yeah I agree with that', "that's the approach I'm going with", "that's what I was thinking of",
      'the dp array is what we are looking for', 'I think we can do better than that', "I'm done with that",
      "I'll go with dynamic programming then", 'it should be', "I'm not sure about that", 'I think it could be',
    ]) expect(dangling(text), text).toBe(false);
  });

  it('clear cut-offs still are: a conjunction, an article, "which means", "you need", "to", a preposition after a noun', () => {
    for (const text of [
      'we iterate over each amount and', 'so we keep a', 'which means', 'so I will use dynamic programming which means you need',
      'and then we need to', 'we start with the size of', "I'm not sure about", 'one of', 'the time should be', 'the space is',
    ]) expect(dangling(text), text).toBe(true);
  });
});

describe('NM1 (decision 1): a turn read as cut off is answered when nothing follows', () => {
  it('scenario E: the approach answer gets a reply within 6 s of its close, at either close time', () => {
    for (const gap of [1.2, 4.6]) {
      const e = early(186);
      expect(e.p.view().pending).toBe('approach');
      const { closedAt } = e.talk(190, APPROACH, 'approach', { approach: { id: 'dp-bottom-up', quality: 'optimal' } }, gap);
      e.wait(Math.ceil(closedAt + 6));
      const reply = e.said.find((x) => x.at >= closedAt && x.at <= closedAt + 6 && x.d.say !== null && !isGoOn(x.d.say));
      expect(reply?.d.say ?? null, `gap ${gap}`).not.toBeNull();
    }
  });

  it('a real cut-off: silent at first, then the reply on the tick 5 s after the close', () => {
    const e = early(186);
    const { d, closedAt } = e.talk(190, CUT, 'approach', { approach: { id: 'dp-bottom-up', quality: 'optimal' } });
    expect(d.say).toBeNull();
    e.wait(Math.ceil(closedAt + CUT_OFF_REPLY_SEC) - 1);
    expect(e.said.filter((x) => x.at > closedAt && x.d.say !== null)).toEqual([]);
    e.wait(Math.ceil(closedAt + 6));
    const reply = e.said.find((x) => x.at > closedAt && x.d.say !== null);
    expect(reply?.at ?? Infinity).toBeLessThanOrEqual(closedAt + 6);
    expect(reply?.d.say ?? '').not.toMatch(/go on/i);
    expect(reply?.d.move).not.toBe('checkIn');
  });

  it('after the dangling wait the "Go on." comes first, and the reply still follows when nothing more is said', () => {
    const e = early(186);
    const { d, closedAt } = e.talk(190, CUT, 'approach', { approach: { id: 'dp-bottom-up', quality: 'optimal' } }, 4.6);
    expect(isGoOn(d.say)).toBe(true);
    e.wait(Math.ceil(closedAt + 6));
    const reply = e.said.find((x) => x.at > closedAt && x.d.say !== null);
    expect(reply?.d.say ?? null).not.toBeNull();
    expect(isGoOn(reply?.d.say ?? null)).toBe(false);
  });

  it('the rest of the sentence that follows within 5 s is what gets the reply; the half one is not answered on its own', () => {
    const e = early(186);
    const { closedAt } = e.talk(190, CUT, 'approach', { approach: { id: 'dp-bottom-up', quality: 'optimal' } });
    e.wait(Math.floor(closedAt + 2));
    e.p.dispatch({ kind: 'floor', at: closedAt + 3, open: true });
    // The candidate holds the floor past the 5 s: the half sentence is not answered over them.
    for (let at = Math.ceil(closedAt + 3); at <= closedAt + 9; at += 1) expect(e.p.dispatch({ kind: 'tick', at }).say).toBeNull();
    const d = e.p.dispatch({
      kind: 'turn', at: closedAt + 11, heardAt: closedAt + 10,
      turn: turnOf('an array of size amount plus one', 'approach', {}, { startedAt: closedAt + 3 }), facts: evidenceFacts(CODE_V1, null), brain: null,
    });
    e.p.dispatch({ kind: 'floor', at: closedAt + 11, open: false });
    const later = [] as (string | null)[];
    for (let at = Math.ceil(closedAt + 12); at <= closedAt + 30; at += 1) later.push(e.p.dispatch({ kind: 'tick', at }).say);
    expect(d.say ?? later.find((l) => l !== null) ?? null).not.toBeNull();
    expect(later.filter((l) => l !== null && /dynamic programming/i.test(l))).toEqual([]);
  });

  it('a half sentence the interviewer has moved on from (a new question) is not answered late', () => {
    const e = early(186);
    const { closedAt } = e.talk(190, CUT, 'approach', { approach: { id: 'dp-bottom-up', quality: 'optimal' } });
    e.p.dispatch({ kind: 'endPressed', at: closedAt + 1 });
    const ticks = [] as Decision[];
    for (let at = Math.ceil(closedAt + 2); at <= closedAt + 8; at += 1) ticks.push(e.p.dispatch({ kind: 'tick', at }));
    expect(ticks.filter((d) => d.say !== null && /dynamic programming|that makes sense|complexity/i.test(d.say))).toEqual([]);
  });

  it('scenario F (after the pass): "I think it is amount times coins, I am fairly sure about that" is answered within 6 s', () => {
    const path = passed('R');
    const d = path.talk(615, 'I think it is amount times coins, I am fairly sure about that', 'answer');
    const close = 615 + Math.max(1, 13 * 0.4) + 1.2;
    path.wait(Math.ceil(close + 6));
    const reply = d.say !== null ? d : path.said.find((x) => x.at > close && x.at <= close + 6 && x.d.say !== null)?.d;
    expect(reply?.say ?? null).not.toBeNull();
  });
});

describe('m7 / N5 rest (decision 6): a crash the edit removed is not quizzed', () => {
  it('track R at 465: line 11 as it is, the line-10 crash as the last run\'s, and an offer to run again; no question about the crash', () => {
    const say = replayEvidence({ track: 'R' }).turnStep(34).decision.say ?? '';
    expect(say).toMatch(/line 11/i);
    expect(say).toMatch(/in the last run, before your edit/);
    const asked = questionSentence(say) ?? '';
    expect(asked).toMatch(/run it again|run it now/);
    expect(asked).not.toMatch(/what could|cause|why|IndexError|how long/i);
    expect(say.split(/[.?!](?:\s|$)/).filter((x) => x.trim()).length).toBeLessThanOrEqual(2);
    // Short enough to end before the candidate's next turn closes (476.2 s in the app replay).
    expect(say.split(/\s+/).length).toBeLessThanOrEqual(30);
  });

  it('track S at 465: a brain reply that quizzes the old crash is refused; one that offers a new run is used', () => {
    const r = replayEvidence({ track: 'S' });
    const d = r.turnStep(34).decision;
    expect(d.words).toBe('bank');
    expect(questionSentence(d.say ?? '') ?? '').not.toMatch(/IndexError|cause/);
    const base = scriptedBrainTurn(34) as BrainTurn;
    const fine = 'Line 11 parses fine. Line 10 crashed in the last run, before your edit, so do you want to run the tests again?';
    const brain: BrainTurn = { ...base, verdict: { ...base.verdict, say: fine } };
    const ok = replayEvidence({ track: 'S', brain: (seg) => (seg === 34 ? brain : undefined) }).turnStep(34).decision;
    expect(ok).toMatchObject({ words: 'brain', say: fine });
  });

  it('with no line named, the stale crash is told as the last run\'s with the offer, never as the same question twice', () => {
    const r = replayEvidence({ track: 'R', until: 470 });
    const facts = evidenceFacts('x = 1\n', null);
    const a = r.policy.dispatch({ kind: 'turn', at: 500, heardAt: 499, turn: turnOf('what is wrong with my code', 'codeQuestion'), facts, brain: null });
    // 465 just said the first wording, so this is the other one.
    expect(a.say).toBe('Line 10 crashed in the last run, before your edit, so what do you get if you run it now?');
    const b = r.policy.dispatch({ kind: 'turn', at: 520, heardAt: 519, turn: turnOf('why does it crash', 'codeQuestion'), facts, brain: null });
    // Both offers were just made: the repeat guard asks which part they mean, still no crash quiz.
    expect(b.say).toBe('Which part are you unsure about?');
  });
});

describe('m3: a deferral lets the question go', () => {
  it('defers(): "later" and "come back to it", not an explanation that mentions later', () => {
    expect(defers('Let me think about it more later')).toBe(true);
    expect(defers('can we come back to that')).toBe(true);
    expect(defers("I'll do that later")).toBe(true);
    expect(defers('we fill the table first and later we read dp of amount at the end of the loop over every coin value')).toBe(false);
    expect(defers('I think it is O of n')).toBe(false);
  });

  it('scenario H (after the pass): "Let me think about it more later" gets "Sure, we can come back to it." and the interview goes on', () => {
    for (const track of ['R', 'S'] as const) {
      const path = passed(track);
      expect(path.p.view().pending).toBe('complexity');
      const d = path.talk(615, 'Let me think about it more later', 'thinking');
      expect(d.say, track).toBe(DEFER_LINE);
      expect(path.p.view().pending).toBeNull();
      path.wait(660);
      const next = path.said.filter((x) => x.at > 618 && x.d.say !== null).map((x) => x.d.say ?? '');
      expect(next.length, track).toBeGreaterThan(0);
      expect(next.filter((l) => /complexity/i.test(l) && l.includes('?')), track).toEqual([]);
      expect(next.filter((l) => isGoOn(l)), track).toEqual([]);
    }
  });

  it('before the pass: the complexity question is let go until the code passes', () => {
    const e = early(186);
    e.talk(190, 'I would use dynamic programming with a dp array of size amount plus one.', 'approach', { approach: { id: 'dp-bottom-up', quality: 'optimal' } });
    e.wait(200);
    expect(e.p.view().pending).toBe('complexity');
    const { d } = e.talk(201, 'can we come back to that later', 'thinking');
    expect(d.say).toBe(DEFER_LINE);
    expect(e.p.view().pending).toBeNull();
    e.wait(260);
    expect(e.said.filter((x) => x.at > 202 && /complexity/i.test(x.d.say ?? ''))).toEqual([]);
  });
});
