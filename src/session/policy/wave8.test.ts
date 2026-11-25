// Wave 8, policy package, decision 1: a verdict that does not give usable words gives nothing. For
// every turn of the evidence replay and of the verifier's scenario f and f3-coding scripts, each
// silent or refused cell of the lead's matrix decides exactly as no brain at all (line, pending
// ask, phase, checklist, after every event). Each test failed on the wave-8 baseline (a043fb6)
// unless it is marked as a guard.

import { describe, expect, it } from 'vitest';
import { EVIDENCE_TURNS, scriptedBrainTurn } from '../fixtures/evidenceCoinChange';
import { replayEvidence } from './evidenceDriver';
import type { Replay, Track } from './evidenceDriver';
import { GOOD_WORDS, REFUSED, WRONG_KIND, f3Coding, scenarioF } from './wave8-kit';
import type { Cell, Conversation, Row } from './wave8-kit';
import { THANKS_TRACE } from './talkLines';

const rowsOf = (r: Replay): Row[] => r.steps.map((s) => ({
  at: s.at, kind: s.event.kind, decision: s.decision, view: s.view ?? { pending: null, phase: 'discussing', checklist: { hintsUsed: 0, stuckSec: 0 } },
}));
const replay = (track: Track, brain: (seg: number, brief: Parameters<Cell>[0]) => ReturnType<Cell> | undefined) =>
  rowsOf(replayEvidence({ track, trace: true, brain }));
const firstDiff = (a: Row[], b: Row[]): string => {
  const i = a.findIndex((x, k) => JSON.stringify(x) !== JSON.stringify(b[k]));
  return i < 0 ? (a.length === b.length ? 'none' : `lengths ${a.length} / ${b.length}`) : `${JSON.stringify(a[i])}\n  vs no brain: ${JSON.stringify(b[i])}`;
};
const LAST_SEGS = EVIDENCE_TURNS.map((t) => t[t.length - 1] ?? 0);

describe('decision 1: the evidence replay, each silent or refused cell on every turn, equals no brain at all', () => {
  for (const track of ['S', 'R'] as const) {
    const none = replay(track, () => null);
    for (const [name, cell] of REFUSED) {
      it(`track ${track}, ${name} on every turn`, () => {
        const got = replay(track, (_seg, brief) => cell(brief));
        expect(firstDiff(got, none)).toBe('none');
      });
    }
  }
});

describe('decision 1: the evidence replay (track S, the fixture brain elsewhere), one cell on one turn at a time', () => {
  for (const [name, cell] of REFUSED) {
    it(`${name}, on each turn in turn`, () => {
      const diffs: string[] = [];
      for (const seg of LAST_SEGS) {
        const none = replay('S', (s) => (s === seg ? null : undefined));
        const got = replay('S', (s, brief) => (s === seg ? cell(brief) : undefined));
        const d = firstDiff(got, none);
        if (d !== 'none') diffs.push(`turn ${seg}: ${d}`);
      }
      expect(diffs).toEqual([]);
    });
  }
});

describe('decision 1: the verifier\'s scenario f and f3-coding scripts, each silent or refused cell, equal no brain', () => {
  const scripts: [string, (cell: Cell | null) => Conversation][] = [['scenario f', scenarioF], ['f3-coding', f3Coding]];
  for (const [label, run] of scripts) {
    const none = run(null);
    for (const [name, cell] of REFUSED) {
      it(`${label}, ${name}`, () => {
        expect(firstDiff(run(cell).rows, none.rows)).toBe('none');
      });
    }
  }

  it('M1 (f3-coding): an unasked approach and complexity get "Sounds good. Go ahead and code it." under every silent or refused cell', () => {
    for (const [name, cell] of [['no brain', null] as const, ...REFUSED]) {
      const c = f3Coding(cell);
      expect(c.lines.map((l) => l.say), name).toContain('Sounds good. Go ahead and code it.');
    }
  });

  it('scenario f, no brain and every silent or refused cell: every turn layer 1 owes a reply gets one', () => {
    for (const [name, cell] of [['no brain', null] as const, ...REFUSED]) {
      const c = scenarioF(cell);
      const owed = c.turns.filter((t) => t.owed);
      const missed = owed.filter((t) => t.d.say === null && t.d.move !== 'repeat' && !t.d.effects.some((e) => e === 'judge' || e === 'answerQuestion'));
      expect(owed.length, name).toBeGreaterThan(10);
      expect(missed.map((t) => `${t.at.toFixed(1)} ${t.text}`), name).toEqual([]);
    }
  });
});

describe('decision 1: B1 of the wave-7 check, a silent `approach` verdict on the cut-off turn before the hold', () => {
  // The policy driver closes that turn ("… so assume that we have a um") at 111.5 s (segment 10);
  // the app's replay closes it at 128.2 s. The defect is the same: thanks at 163 for a garbled fragment.
  const run = (brain: (seg: number) => ReturnType<Cell> | undefined) => replayEvidence({ track: 'S', brain });
  const silentApproach = REFUSED.find(([n]) => n === 'silent approach')?.[1] as Cell;

  it('B1: no "Okay, thanks for taking me through it." for the halting turn, and the explanation 189-247 gets its reply', () => {
    const r = run((seg) => (seg === 10 ? silentApproach({} as never) : undefined));
    const thanks = r.spoken.filter((s) => (THANKS_TRACE as readonly string[]).includes(s.line));
    expect(thanks).toEqual([]);
    const explanation = r.turnStep(25);
    expect(explanation.decision.say).not.toBeNull();
    expect(r.spoken.some((s) => s.at >= 249.5 && s.at <= 249.5 + 8 && s.outcome !== 'dropped')).toBe(true);
  });

  it('B1: the replay with that one verdict equals the replay with no brain on that turn', () => {
    const none = rowsOf(replayEvidence({ track: 'S', trace: true, brain: (seg) => (seg === 10 ? null : undefined) }));
    const got = rowsOf(replayEvidence({ track: 'S', trace: true, brain: (seg, b) => (seg === 10 ? silentApproach(b) : undefined) }));
    expect(firstDiff(got, none)).toBe('none');
  });
});

describe('decision 1, guards: accepted words are still used, with their classification', () => {
  for (const [name, cell] of WRONG_KIND) {
    it(`guard: ${name} on the explanation turn (25) is said`, () => {
      const r = replayEvidence({ track: 'S', brain: (seg, b) => (seg === 25 ? cell(b) : undefined) });
      expect(r.turnStep(25).decision).toMatchObject({ say: GOOD_WORDS, words: 'brain' });
    });
  }

  it('guard: the fixture brain\'s accepted words are used as before', () => {
    const r = replayEvidence({ track: 'S' });
    const said = r.turnStep(25).decision;
    expect(said.words).toBe('brain');
    expect(said.say).toBe(scriptedBrainTurn(25)?.verdict.say);
  });
});
