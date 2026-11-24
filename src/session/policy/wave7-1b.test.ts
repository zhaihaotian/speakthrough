// Wave 7, decision 1b (policy package): whatever the verdict is (silent, words a guard rejects, a
// mislabelled kind), a turn layer 1's own reading must reply to ends with a line; a typed message is
// never read as cut off; and the lead's verdict matrix over the evidence session. Each test failed on
// the wave-7 baseline (f119f67) unless it is marked as a guard.

import { describe, expect, it } from 'vitest';
import type { BrainTurn, BrainVerdict } from '@/contracts';
import { CODE_V1 } from '../fixtures/evidenceCoinChange';
import { evidenceFacts, replayEvidence } from './evidenceDriver';
import { RUN_IT } from './talkLines';
import { turnOf } from './testkit';
import { early } from './wave5-kit';
import { DP, PLAN, isGoOn, replying, silent } from './wave7-kit';

describe('1b: whatever the verdict, a turn layer 1 must reply to ends with a line', () => {
  const RUN_FIRST = 'Yeah, I think I finished. You can take a look at my code, and let me run it first.';
  const GO_CODE = 'Sounds good. Go ahead and code it.';
  /** Hybrid, typed, coding, code in the editor, "Sounds good. Go ahead and code it." said last (the lead's device run). */
  function coding() {
    const e = early(186);
    e.talk(190, PLAN, 'approach', DP, 2.5);
    const c = e.talk(205, 'the time is O of amount times coins and the space is O of amount', 'complexity', { time: 'O(n*k)', space: 'O(n)' });
    expect(c.d.say).toBe(GO_CODE);
    e.p.dispatch({ kind: 'codeChanged', at: 230, lines: CODE_V1.split('\n').length, chars: CODE_V1.length });
    e.wait(240);
    const at = 241;
    const turn = turnOf(RUN_FIRST, 'willRun', {}, { startedAt: at, typed: true, closedBy: 'typed' });
    const request = { at, heardAt: at, turn, facts: evidenceFacts(CODE_V1, null) };
    expect(e.p.brief(request).mustReply).toBe(true);
    expect(e.p.brief(request).fallback.say).not.toBeNull();
    return { e, request };
  }
  const reply = (say: string, kind: BrainVerdict['kind'] = 'startCoding'): BrainTurn => replying(say, { kind, intent: 'goAhead' });

  it('1b (device run): verdict startCoding replying "Sounds good. Go ahead and code it." (a repeat) → "Sure, go ahead and run it."', () => {
    const { e, request } = coding();
    const d = e.p.dispatch({ kind: 'turn', ...request, brain: reply(GO_CODE) });
    expect(RUN_IT as readonly string[]).toContain(d.say);
    expect(d.words).toBe('bank');
  });

  it('1b: the same with words rejected as too long', () => {
    const { e, request } = coding();
    const long = `Okay. ${'This is a very long line that keeps going and going without an end. '.repeat(4)}`;
    const d = e.p.dispatch({ kind: 'turn', ...request, brain: reply(long, 'thinking') });
    expect(RUN_IT as readonly string[]).toContain(d.say);
  });

  it('1b: act reply with say null, and silent verdicts of every kind, also end with layer 1\'s line', () => {
    for (const brain of [replying('x', { say: null }), silent('startCoding'), silent('approach'), silent('answer')]) {
      const { e, request } = coding();
      const d = e.p.dispatch({ kind: 'turn', ...request, brain });
      expect(RUN_IT as readonly string[]).toContain(d.say);
    }
  });

  it('guard: a verdict whose words are accepted is still used', () => {
    const { e, request } = coding();
    const line = 'Sure, run it and tell me what you see.';
    const d = e.p.dispatch({ kind: 'turn', ...request, brain: replying(line, { kind: 'willRun', intent: 'ack' }) });
    expect(d.say).toBe(line);
    expect(d.words).toBe('brain');
  });

  it('1b: acceptable words with a wrong kind (startCoding, thinking) still end with a line', () => {
    for (const kind of ['startCoding', 'thinking'] as const) {
      const { e, request } = coding();
      const line = 'Sure, run it and tell me what you see.';
      const d = e.p.dispatch({ kind: 'turn', ...request, brain: replying(line, { kind, intent: 'ack' }) });
      expect([line, ...RUN_IT], kind).toContain(d.say);
    }
  });

  it('decision 1: a typed message is finished by its Send: never read as cut off, answered at once', () => {
    const e = early(186);
    e.p.dispatch({ kind: 'floor', at: 190, open: true });
    const text = 'I would fill a table from zero up to the amount where';
    const turn = turnOf(text, 'approach', DP, { startedAt: 190, typed: true, closedBy: 'typed' });
    const d = e.p.dispatch({ kind: 'turn', at: 200, heardAt: 200, turn, facts: evidenceFacts(null, null), brain: null });
    expect(d.say).not.toBeNull();
    expect(isGoOn(d.say), d.say ?? 'null').toBe(false);
  });

  it('guard: the same words spoken still wait (cut off)', () => {
    const e = early(186);
    const { d } = e.talk(190, 'I would fill a table from zero up to the amount where', 'approach', DP, 2.5);
    expect(d.say).toBeNull();
  });
});

describe('1b: the verdict matrix on the evidence session (track S)', () => {
  const base = replayEvidence({ track: 'S' });
  const owed = base.steps.filter((s) => s.event.kind === 'turn' && s.brief?.mustReply && s.brief.fallback.move !== 'silent');
  const speaks = (d: { move: string }): boolean => d.move !== 'silent';
  const v = (patch: Partial<BrainVerdict>): BrainTurn => ({ ...silent('answer'), verdict: { ...silent('answer').verdict, ...patch } });
  const LONG = Array.from({ length: 60 }, (_, i) => (i % 12 === 11 ? 'word.' : 'word')).join(' ');

  it('the evidence session has turns layer 1 must reply to', () => {
    expect(owed.length).toBeGreaterThanOrEqual(8);
  });

  it('1b: every cell of the matrix ends with an interviewer line that is not the line before it', () => {
    const bad: string[] = [];
    for (const step of owed) {
      const seg = step.lastSeg as number;
      const prev = [...base.steps].reverse().find((x) => x.at < step.at && x.decision.say !== null)?.decision.say ?? '';
      const cells: [string, BrainTurn][] = [
        ...(['startCoding', 'thinking', 'answer', 'approach'] as const).map((kind): [string, BrainTurn] => [`silent ${kind}`, silent(kind)]),
        ['reply, say null', v({ act: 'reply', say: null, intent: 'ack' })],
        ['reply, previous line', v({ act: 'reply', say: prev, intent: 'ack' })],
        ['reply, 60 words', v({ act: 'reply', say: LONG, intent: 'ack' })],
        ['reply, wrong kind startCoding', v({ act: 'reply', say: 'Okay, tell me a bit more about that.', intent: 'ack', kind: 'startCoding' })],
        ['reply, wrong kind thinking', v({ act: 'reply', say: 'Okay, tell me a bit more about that.', intent: 'ack', kind: 'thinking' })],
      ];
      for (const [name, brain] of cells) {
        const r = replayEvidence({ track: 'S', until: Math.ceil(step.at) + 1, brain: (s) => (s === seg ? brain : undefined) });
        const d = r.turnStep(seg).decision;
        if (!speaks(d)) bad.push(`${step.at} seg ${seg} [${name}]: silent`);
        else if (d.say !== null && d.say === prev) bad.push(`${step.at} seg ${seg} [${name}]: said "${prev}" again`);
      }
    }
    expect(bad).toEqual([]);
  });
});
