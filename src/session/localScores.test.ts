import { describe, expect, it } from 'vitest';
import type { Checklist, CheckState, DimensionScore, SolutionVersion, TranscriptLine } from '@/contracts';
import { nextTimeFor, scoreLocally } from './localScores';

const own = (at: number, detail = ''): CheckState => ({ at, by: 'candidate', detail });
const asked = (at: number, detail = ''): CheckState => ({ at, by: 'interviewer', detail });

function version(n: number, passed: number, total = 12, extra: Partial<SolutionVersion> = {}): SolutionVersion {
  return { version: n, atSec: n * 100, code: '', passed, total, tooSlow: false, firstFail: null, label: null, ...extra };
}

/** Candidate lines spread over the session, `words` words in total. */
function talk(words: number, count = 10, durationSec = 600): TranscriptLine[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `l${i}`, t: Math.floor((i * durationSec) / count), who: 'you' as const,
    text: Array(Math.ceil(words / count)).fill('word').join(' '),
    tag: null, source: null, latencyMs: null, hintLevel: null, askChip: false, typed: false,
  }));
}

function scores(checklist: Checklist, versions: SolutionVersion[], lines = talk(450)): Record<string, DimensionScore> {
  const out: Record<string, DimensionScore> = {};
  for (const s of scoreLocally({ checklist, versions, lines, durationSec: 600 })) out[s.dimension] = s;
  return out;
}

describe('local scores', () => {
  it('scenario A: everything unprompted, first try, no hints → top marks', () => {
    const s = scores({
      clarify: own(65), approach: own(160), complexity: own(160), edgeCases: own(310), verify: own(420),
      hiddenTests: own(460), followUp: own(570), hintsUsed: 0, stuckSec: 0,
    }, [version(1, 12)]);
    expect([s.clarify?.score, s.solve?.score, s.code?.score, s.verify?.score, s.communicate?.score]).toEqual([4, 4, 4, 4, 4]);
    expect(s.clarify?.atSec).toBe(65);
    expect(s.code?.evidence).toBe('v1 passed all 12 hidden tests on the first try.');
    expect(s.solve?.evidence).toBe('You explained your approach without being asked, stated the complexity on your own, used no hints.');
  });

  it('scenario B: brute force first, one hint, a bug the tests caught and the candidate fixed', () => {
    const s = scores({
      clarify: own(65), approach: own(180), complexity: asked(1050), edgeCases: own(65), verify: asked(930),
      hiddenTests: own(1050), hintsUsed: 1, stuckSec: 90,
    }, [version(1, 12, 12, { tooSlow: true }), version(2, 11, 12, { firstFail: '"abba": expected 2, got 3' }), version(3, 12)]);
    expect([s.clarify?.score, s.solve?.score, s.code?.score, s.verify?.score, s.communicate?.score]).toEqual([4, 3, 3, 3, 3]);
    expect(s.verify?.evidence).toBe('You traced the code when asked, found the bug and fixed it yourself.');
    expect(s.code?.evidence).toBe('v3 passed all 12 hidden tests after 1 version that failed.');
    expect(s.communicate?.evidence).toContain('went quiet for about 90 seconds');
  });

  it('nothing done at all → the lowest mark everywhere, with plain reasons', () => {
    const s = scores({ hintsUsed: 0, stuckSec: 0 }, [], []);
    expect(Object.values(s).map((x) => x.score)).toEqual([1, 1, 1, 1, 1]);
    expect(Object.values(s).every((x) => x.atSec === null && x.evidence.length > 10)).toBe(true);
  });

  it('unprompted counts more than prompted', () => {
    const base = { hintsUsed: 0, stuckSec: 0 };
    expect(scores({ ...base, clarify: asked(10) }, []).clarify?.score).toBe(2);
    expect(scores({ ...base, clarify: own(10) }, []).clarify?.score).toBe(3);
    expect(scores({ ...base, approach: asked(10), complexity: asked(20) }, []).solve?.score).toBe(2);
    expect(scores({ ...base, approach: own(10), complexity: asked(20) }, []).solve?.score).toBe(3);
    expect(scores({ ...base, approach: own(10), complexity: own(20) }, []).solve?.score).toBe(4);
    expect(scores({ ...base, verify: asked(10) }, [version(1, 12)]).verify?.score).toBe(2);
    expect(scores({ ...base, verify: own(10) }, [version(1, 12)]).verify?.score).toBe(3);
  });

  it('every hint lowers Solve a little, and a too-slow final version lowers it more', () => {
    const full = { approach: own(10), complexity: own(20), stuckSec: 0 };
    const solve = (hintsUsed: number, versions: SolutionVersion[] = []) => scores({ ...full, hintsUsed }, versions).solve?.score;
    expect([0, 1, 2, 3, 4, 5].map((n) => solve(n))).toEqual([4, 3, 3, 2, 2, 1]);
    expect(solve(0, [version(1, 12, 12, { tooSlow: true })])).toBe(3);
  });

  it('failed versions lower Code; an unfinished one is judged by how much passes', () => {
    const code = (versions: SolutionVersion[]) => scores({ hintsUsed: 0, stuckSec: 0 }, versions).code;
    expect(code([version(1, 12)])?.score).toBe(4);
    expect(code([version(1, 12, 12, { tooSlow: true }), version(2, 12)])?.score).toBe(4);
    expect(code([version(1, 10), version(2, 12)])?.score).toBe(3);
    expect(code([version(1, 3), version(2, 10), version(3, 12)])?.score).toBe(2);
    expect(code([version(1, 8)])?.score).toBe(2);
    expect(code([version(1, 2)])?.score).toBe(1);
    expect(code([version(1, 0, 0)])?.score).toBe(1);
    expect(code([version(1, 8, 12, { firstFail: '"abba": expected 2, got 3' })])?.evidence)
      .toBe('The last version, v1, passed 8 of 12 hidden tests ("abba": expected 2, got 3).');
  });

  it('never tracing lowers Verify; a self-check that still missed a case does not get full marks', () => {
    const base = { hintsUsed: 0, stuckSec: 0 };
    expect(scores(base, [version(1, 12)]).verify?.score).toBe(1);
    expect(scores({ ...base, verify: own(5), edgeCases: own(3) }, [version(1, 12)]).verify?.score).toBe(4);
    expect(scores({ ...base, verify: own(5), edgeCases: own(3) }, [version(1, 11), version(2, 12)]).verify?.score).toBe(3);
    expect(scores({ ...base, verify: asked(5) }, [version(1, 11)]).verify?.score).toBe(2);
  });

  it('Communicate follows the share of time spent talking, and long stuck silences', () => {
    const base = { hintsUsed: 0, stuckSec: 0 };
    const comm = (words: number, stuckSec = 0) => scores({ ...base, stuckSec }, [], talk(words)).communicate;
    // 600-second session at 2.5 words per second: 375 words = 25%, 180 = 12%, 75 = 5%.
    expect([comm(400)?.score, comm(200)?.score, comm(80)?.score, comm(20)?.score]).toEqual([4, 3, 2, 1]);
    expect(comm(400, 59)?.score).toBe(4);
    expect(comm(400, 60)?.score).toBe(3);
    expect(comm(20, 300)?.score).toBe(1);
    expect(comm(400)?.atSec).toBeNull();
    expect(comm(400, 90)?.atSec).toBe(0);
    expect(comm(400)?.evidence).toBe('You were talking for about 27% of the session and never went quiet for long.');
  });

  it('next time: advice for the weakest dimension, or a harder problem when all is well', () => {
    const s = scoreLocally({
      checklist: { clarify: own(1), approach: own(2), complexity: own(3), edgeCases: own(4), hintsUsed: 0, stuckSec: 0 },
      versions: [version(1, 12)], lines: talk(450), durationSec: 600,
    });
    expect(nextTimeFor(s)).toMatch(/trace one tricky input/);
    const perfect = s.map((x) => ({ ...x, score: 4 as const }));
    expect(nextTimeFor(perfect)).toMatch(/harder problem/);
  });
});
