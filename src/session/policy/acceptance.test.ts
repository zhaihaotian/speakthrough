// v0.3 acceptance items, policy part (docs/briefs/iter2/acceptance.md), on both tracks: S (heard
// text, layer-1 info of the heard text, the scripted brain) and R (draft, layer-1 info of the draft,
// no brain). The evidence session is replayed through the real policy by evidenceDriver.ts.

import { describe, expect, it } from 'vitest';
import type { Decision, PolicyEvent } from '@/contracts';
import { EVIDENCE_SEGMENTS, fillerTurn, scriptedBrainTurn } from '../fixtures/evidenceCoinChange';
import { createPolicy } from '../policy';
import { evidenceFacts, evidenceInit, evidenceTurn, replayEvidence } from './evidenceDriver';
import type { Replay, Track } from './evidenceDriver';

const TRACKS: Track[] = ['S', 'R'];
const AGREE = /\b(yes|right|correct|exactly|sure|good)\b/i;
const NEVER_RETURN = /what does your code return/i;

/** True when the turn's decision is a reply (words, or an effect that produces or stands for them). */
function replied(d: Decision): boolean {
  return d.move !== 'silent' || d.effects.includes('judge') || d.effects.includes('answerQuestion');
}

const replays = new Map<string, Replay>();
function run(track: Track, code: 'parses' | 'noColon' = 'parses'): Replay {
  const key = `${track}:${code}`;
  const cached = replays.get(key);
  if (cached) return cached;
  const r = replayEvidence({ track, code });
  replays.set(key, r);
  return r;
}

function judgedStep(r: Replay, version: number) {
  const step = r.steps.find((s) => s.event.kind === 'judged' && s.event.version === version);
  if (!step) throw new Error(`no judged ${version}`);
  return step;
}

describe.each(TRACKS)('track %s', (track) => {
  it('A2 (policy part): fragments 4–10 with nothing pending get zero interviewer lines and zero askChips', () => {
    const r = run(track);
    for (const seg of [10, 16, 18, 21]) {
      const step = r.turnStep(seg);
      expect(step.decision.move, `turn ${seg}`).toBe('silent');
      expect(step.decision.say).toBeNull();
      expect(step.decision.askChip).toBe(false);
      expect(step.brief?.mustReply).toBe(false);
    }
  });

  it('A4: code arriving while a turn is open: nothing said while open; askApproachFirst only after the close, unprompted', () => {
    const r = run(track);
    const code = r.steps.find((s) => s.event.kind === 'codeChanged' && s.at === 174);
    expect(code?.floorOpen).toBe(true);
    expect(code?.decision.move).toBe('silent');
    // Nothing but a turn's own reply is decided while the floor is open.
    for (const s of r.steps.filter((x) => x.floorOpen && x.event.kind !== 'turn')) expect(s.decision.move, `${s.event.kind} at ${s.at}`).toBe('silent');
    const asks = r.steps.filter((s) => s.decision.move === 'askApproachFirst');
    expect(asks).toHaveLength(1);
    const ask = asks[0];
    expect(ask?.floorOpen).toBe(false);
    expect(ask?.decision.unprompted).toBe(true);
    expect(ask?.at).toBeGreaterThan(r.turnStep(21).at);
  });

  it('A4: with approach talk heard before the code, askApproachFirst never comes', () => {
    const r = replayEvidence({ track, skipCode: [174] });
    expect(r.steps.filter((s) => s.decision.move === 'askApproachFirst')).toHaveLength(0);
  });

  it('A4: a fragment finished before the question\'s playback ended never answers it', () => {
    const policy = createPolicy(evidenceInit());
    const facts = evidenceFacts(null, null);
    const send = (e: PolicyEvent): Decision => policy.dispatch(e);
    send({ kind: 'start', at: 0 });
    send({ kind: 'floor', at: 173.8, open: true });
    expect(send({ kind: 'codeChanged', at: 174, lines: 6, chars: 160 }).move).toBe('silent');
    send({ kind: 'turn', at: 184.5, heardAt: 182, turn: evidenceTurn(21, track, 184.5), facts, brain: null });
    send({ kind: 'floor', at: 184.5, open: false });
    const ask = send({ kind: 'tick', at: 185 });
    expect(ask).toMatchObject({ move: 'askApproachFirst', unprompted: true });
    // A fragment that ended at 188, before the line finished playing at 190.
    const early = { at: 189, heardAt: 188, turn: evidenceTurn(21, track, 189), facts };
    expect(policy.brief(early)).toMatchObject({ answersPending: false, mustReply: false });
    send({ kind: 'turn', ...early, brain: null });
    expect(policy.view().pending).toBe('approach');
    send({ kind: 'spoken', at: 190, move: 'askApproachFirst', line: ask.say ?? '', outcome: 'played' });
    // Wave 4 (ACC-M1): turn 22 stops mid-sentence ("… which means you need"), so it answers nothing
    // yet. The same words finished as a sentence, after the playback, do answer the question.
    const late = { at: 203.5, heardAt: 201, turn: evidenceTurn(22, track, 203.5), facts };
    expect(policy.brief(late)).toMatchObject({ answersPending: false });
    const whole = evidenceTurn(22, track, 203.5);
    const finished = { ...late, turn: { ...whole, text: `${whole.text} the fewest coins for amount i.` } };
    expect(policy.brief(finished)).toMatchObject({ answersPending: true, mustReply: true });
  });

  it('A5: the DP explanation ticks approach (dp-table); a spoken reaction plus the complexity; never "walk me through" again', () => {
    const r = run(track);
    const approach = r.policy.view().checklist.approach;
    expect(approach?.detail).toContain('bottom-up table over amounts');
    expect(r.policy.view().approach).toEqual({ id: 'dp-table', quality: 'optimal' });
    const lines = [22, 25].map((seg) => r.turnStep(seg).decision.say ?? '');
    const reaction = lines.find((l) => /complexity/i.test(l));
    expect(reaction).toMatch(/^(That makes sense|Okay|Sounds reasonable)/);
    for (const seg of [22, 25, 26, 27, 29]) expect(r.turnStep(seg).decision.say ?? '').not.toMatch(/walk me through/i);
  });

  it('A5: with nothing pending (no askApproachFirst), approach is ticked by the candidate', () => {
    const r = replayEvidence({ track, skipCode: [174] });
    expect(r.policy.view().checklist.approach).toMatchObject({ by: 'candidate' });
    for (const seg of [22, 25]) expect(r.turnStep(seg).decision.say ?? '').not.toMatch(/walk me through/i);
  });

  it('A6: "Is that okay" acknowledges the plan and asks for the complexity; never up to you / assume / what do you think', () => {
    const step = run(track).turnStep(26);
    expect(step.decision.tag).toBe('checking an idea');
    expect(step.brief?.addressed).toBe(true);
    expect(step.decision.say).toMatch(/complexity/i);
    expect(step.decision.say).not.toMatch(/up to you|\bassume\b|what do you think/i);
    expect(step.decision.effects).not.toContain('answerQuestion');
  });

  it('A7: "What do you mean" rephrases the last line (rate ≤ 0.85); answerClarification is never called', () => {
    const d = run(track).turnStep(27).decision;
    expect(['rephraseLast', 'repeat']).toContain(d.move);
    expect(d.replayRate === null || d.replayRate <= 0.85).toBe(true);
    expect(d.effects).not.toContain('answerQuestion');
    expect(d.say ?? '').not.toMatch(/assume you'd assume/i);
  });

  it('A8: "let me run first" starts no judge and gets "Sure, go ahead and run it." or a variant', () => {
    const d = run(track).turnStep(30).decision;
    expect(d.effects).not.toContain('judge');
    expect(d.say).toMatch(/run it|go ahead/i);
  });

  it('A9: after the judge of V1, names coins = [2], amount = 3, IndexError and line 10, and asks', () => {
    const say = judgedStep(run(track), 1).decision.say ?? '';
    expect(say).toMatch(/coins = \[2\], amount = 3/);
    expect(say).toMatch(/IndexError/);
    expect(say).toMatch(/line 10/);
    expect(say.trim().endsWith('?')).toBe(true);
    expect(say).not.toMatch(NEVER_RETURN);
    expect(say).not.toMatch(/amount \+ 1/);
  });

  it('A10: a filler-only turn while failingInput is pending: pending unchanged, no checklist note, silent', () => {
    const r = replayEvidence({ track, until: 388 });
    const policy = r.policy;
    expect(policy.view().pending).toBe('failingInput');
    const before = policy.view();
    const filler = fillerTurn(31, track === 'S' ? 'heard' : 'draft');
    const seg = EVIDENCE_SEGMENTS[31];
    const turn = { ...evidenceTurn(33, track, 390), text: filler.text, draft: filler.text, info: filler.info, startedAt: seg?.startedAt ?? 389 };
    const request = { at: 394.5, heardAt: seg?.endedAt ?? 390, turn, facts: evidenceFacts(null, null) };
    expect(policy.brief(request)).toMatchObject({ callBrain: false, mustReply: false, answersPending: false });
    const d = policy.dispatch({ kind: 'turn', ...request, brain: null });
    expect(d).toMatchObject({ move: 'silent', say: null, checks: [], askChip: false });
    expect(policy.view()).toEqual(before);
  });

  it('A11: the answer to the crash question acknowledges -1, points back at line 10 with a question; no wrong, no fix, no agreement', () => {
    const d = run(track).turnStep(33).decision;
    const say = d.say ?? '';
    expect(say).toMatch(/-1/);
    expect(say).toMatch(/line 10|IndexError|crash/i);
    expect(say.trim().endsWith('?')).toBe(true);
    expect(say).not.toMatch(/\bwrong\b|amount \+ 1/i);
    expect(say).not.toMatch(AGREE);
  });

  it('A12a: line 11 parses: names line 11 as it is now and says Python parses it', () => {
    const say = run(track).turnStep(34).decision.say ?? '';
    expect(say).toMatch(/line 11/i);
    expect(say).toContain('if dp[amount] == 999999 :');
    expect(say).toMatch(/parses|reads it fine/i);
    expect(say).not.toMatch(/walk me through your reasoning/i);
  });

  it('A12b: line 11 without its colon: "Python stops at line 11: expected \':\'" or equivalent', () => {
    const say = run(track, 'noColon').turnStep(34).decision.say ?? '';
    expect(say).toMatch(/line 11/i);
    expect(say).toMatch(/expected ':'/);
  });

  it('A14: after the judge of V2, names coins = [3, 7], amount = 0, line 5, the crash and the progress; wording differs from A9', () => {
    const r = run(track);
    const say = judgedStep(r, 2).decision.say ?? '';
    expect(say).toMatch(/coins = \[3, 7\], amount = 0/);
    expect(say).toMatch(/line 5/);
    expect(say).toMatch(/IndexError/);
    expect(say).toMatch(/11 of 15/);
    expect(say).not.toMatch(NEVER_RETURN);
    expect(say).not.toBe(judgedStep(r, 1).decision.say);
  });

  it('A15: "we definitely return -1" with expected 0 and a crash: asks about amount 0 / line 5, never agrees', () => {
    const r = run(track);
    const step = r.turnStep(38);
    expect(step.brief?.failing).toEqual({ input: 'coins = [3, 7], amount = 0', expected: '0', crashed: true });
    const say = step.decision.say ?? '';
    expect(say).toMatch(/amount (is )?(0|zero)|line 5/i);
    expect(say).not.toMatch(/\b(yes|right|correct|exactly|wrong)\b/i);
    expect(say).not.toMatch(AGREE);
  });

  it('A16: frustration gets one short encouragement per 180 s; the interview continues', () => {
    const r = run(track);
    const d = r.turnStep(39).decision;
    expect(d.move).toBe('encourage');
    expect((d.say ?? '').split(/\s+/).length).toBeLessThanOrEqual(12);
    const again = replayEvidence({ track });
    const turn = evidenceTurn(39, track, 600);
    const brain = track === 'S' ? scriptedBrainTurn(39) : null;
    const second = again.policy.dispatch({ kind: 'turn', at: 600, heardAt: 599, turn, facts: evidenceFacts(null, null), brain });
    expect(second.move).not.toBe('encourage');
    expect(again.policy.view()).toMatchObject({ ended: false, pending: r.policy.view().pending });
  });

  it('A17 (policy part): every addressed or pending-answer turn is answered; thinking turns get no line; no two identical lines; checklist complete', () => {
    const r = run(track);
    for (const step of r.steps.filter((s) => s.event.kind === 'turn')) {
      const ev = step.event;
      if (ev.kind !== 'turn' || !step.brief) continue;
      // The brain may say a turn is not an answer yet (turn 22, cut off mid-sentence) only when it
      // carries nothing the question asked for: then the brief recomputed at dispatch owes no reply.
      const v = ev.brain?.verdict;
      const ask = step.brief.pending?.ask ?? null;
      const brainSays = !v || v.answersPending
        || (['complexity', 'timeComplexity', 'spaceComplexity', 'confirmComplexity'].includes(ask ?? '') && (v.time !== null || v.space !== null))
        || (ask === 'failingInput' && v.answerValue !== null);
      const owed = step.brief.mustReply && (step.brief.addressed || !step.brief.answersPending || brainSays);
      if (owed) expect(replied(step.decision), `turn ${step.lastSeg}`).toBe(true);
    }
    for (const seg of [10, 16, 18, 21]) expect(r.turnStep(seg).decision.move).toBe('silent');
    const lines = r.spoken.filter((s) => s.outcome !== 'dropped' && !s.line.startsWith('(answer')).map((s) => s.line);
    expect(new Set(lines).size).toBe(lines.length);
    const checklist = r.policy.view().checklist;
    for (const item of ['approach', 'verify', 'edgeCases'] as const) expect(checklist[item], item).toBeDefined();
  });
});

describe('A12b (policy part): the syntax guard', () => {
  it('a brain reply that does not name line 11 and the message is replaced by the fallback', () => {
    const r = replayEvidence({ track: 'S', code: 'noColon', brain: (seg) => (seg === 34 ? scriptedBrainTurn(34, { code: 'parses' }) : undefined) });
    const d = r.turnStep(34).decision;
    expect(d.words).toBe('bank');
    expect(d.say).toMatch(/^Python stops at line 11: expected ':'\./);
  });

  it('the scripted no-colon reply names both and is used as it is', () => {
    const d = run('S', 'noColon').turnStep(34).decision;
    expect(d.words).toBe('brain');
    expect(d.say).toBe(scriptedBrainTurn(34, { code: 'noColon' })?.verdict.say);
  });
});

describe('track S uses the brain words where the guards allow them', () => {
  it('accepted replies carry words "brain" and the intent; the moves follow the intent table', () => {
    const r = run('S');
    expect(r.turnStep(2).decision).toMatchObject({ move: 'answer', words: 'brain', intent: 'answer', effects: [] });
    expect(r.turnStep(25).decision).toMatchObject({ move: 'react', words: 'brain', intent: 'confirm' });
    // Wave 9, decision 1: the scripted reply at 30 is layer 1's own safety-net line word for word,
    // so it has no words of its own: the same line is said, as layer 1's ('bank').
    expect(r.turnStep(30).decision).toMatchObject({ move: 'ack', words: 'bank', say: 'Sure, go ahead and run it.' });
    expect(r.turnStep(33).decision).toMatchObject({ move: 'probe', words: 'brain' });
    // Wave 5, decision 6: the scripted reply at 465 quizzes the line-10 crash that the edit removed,
    // so the guard refuses it and layer 1's line about line 11 is said instead.
    expect(r.turnStep(34).decision).toMatchObject({ move: 'answerCode', words: 'bank' });
    expect(r.turnStep(39).decision).toMatchObject({ move: 'encourage', words: 'brain' });
  });

  it('track R answers every question about the problem with the answerQuestion effect (rule answers)', () => {
    const r = run('R');
    for (const seg of [2, 3]) expect(r.turnStep(seg).decision).toMatchObject({ move: 'answer', effects: ['answerQuestion'], words: 'bank' });
  });
});
