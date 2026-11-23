// The on-device short report's scores: fixed, explainable rules over the checklist, the saved
// versions and the transcript. No model is involved, so every number can be traced to a rule here.
//
// Shared ideas: doing something unprompted counts more than doing it after being asked (SPEC 4.2);
// each hint lowers Solve a little (SPEC 4.5); 2 is the pass mark.

import type { Checklist, CheckState, Dimension, DimensionScore, SolutionVersion, TranscriptLine } from '@/contracts';

export interface ScoreFacts {
  checklist: Checklist;
  versions: SolutionVersion[];
  /** Candidate lines only matter; pass the whole transcript. */
  lines: TranscriptLine[];
  durationSec: number;
}

/** Average speaking pace used to turn words into talk time (about 150 words a minute). */
const WORDS_PER_SEC = 2.5;
/** Talk-time share of the whole session needed for each Communicate level. */
const SHARE_FOR_4 = 0.25;
const SHARE_FOR_3 = 0.12;
const SHARE_FOR_2 = 0.05;
/** Stuck silence (seconds) from which Communicate drops a level. */
const LONG_SILENCE_SEC = 60;

type Score = DimensionScore['score'];

// Halves round down, so a single hint is visible in the score instead of rounding away.
function clampScore(raw: number): Score {
  const rounded = Math.ceil(raw - 0.5);
  if (rounded <= 1) return 1;
  if (rounded >= 4) return 4;
  return rounded === 2 ? 2 : 3;
}

function unprompted(state: CheckState | undefined): boolean {
  return state?.by === 'candidate';
}

function failed(v: SolutionVersion): boolean {
  return v.passed < v.total;
}

/**
 * Versions the hidden tests really ran on. A version saved while the runner itself was broken
 * (total 0) says nothing about the candidate's code, so no rule may count it for or against them.
 */
export function testedVersions(versions: SolutionVersion[]): SolutionVersion[] {
  return versions.filter((v) => v.total > 0);
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

function clarify(c: Checklist): DimensionScore {
  const state = c.clarify;
  if (!state) {
    return { dimension: 'clarify', score: 1, evidence: 'No clarifying question was asked before solving.', atSec: null };
  }
  if (!unprompted(state)) {
    return {
      dimension: 'clarify', score: 2, atSec: state.at,
      evidence: 'The problem was only pinned down after the interviewer stepped in.',
    };
  }
  if (unprompted(c.edgeCases)) {
    return {
      dimension: 'clarify', score: 4, atSec: state.at,
      evidence: 'You asked clarifying questions on your own and raised edge cases yourself.',
    };
  }
  return {
    dimension: 'clarify', score: 3, atSec: state.at,
    evidence: 'You asked clarifying questions on your own; no edge case was raised without a prompt.',
  };
}

function solve(c: Checklist, saved: SolutionVersion[]): DimensionScore {
  const versions = testedVersions(saved);
  const approach = c.approach;
  if (!approach) {
    return { dimension: 'solve', score: 1, evidence: 'No approach was explained out loud.', atSec: null };
  }
  const last = versions[versions.length - 1];
  const slow = last !== undefined && last.tooSlow;
  // Start at the pass mark; half points so that one hint costs "a little", not a whole level.
  let raw = 2;
  const notes: string[] = [];
  if (unprompted(approach)) {
    raw += 1;
    notes.push('explained your approach without being asked');
  } else {
    notes.push('explained your approach after being asked');
  }
  if (!c.complexity) {
    notes.push('never stated the complexity');
  } else if (unprompted(c.complexity)) {
    raw += 1;
    notes.push('stated the complexity on your own');
  } else {
    raw += 0.5;
    notes.push('gave the complexity when asked');
  }
  raw -= 0.5 * c.hintsUsed;
  notes.push(c.hintsUsed === 0 ? 'used no hints' : `used ${plural(c.hintsUsed, 'hint')}`);
  if (slow) {
    raw -= 1;
    notes.push('the final version was too slow on the large input');
  }
  return {
    dimension: 'solve', score: clampScore(raw), atSec: approach.at,
    evidence: `You ${notes.join(', ')}.`,
  };
}

function code(saved: SolutionVersion[]): DimensionScore {
  const versions = testedVersions(saved);
  const last = versions[versions.length - 1];
  if (!last) {
    const untested = saved[saved.length - 1];
    if (untested) {
      // Not the candidate's fault and not evidence either way: the pass mark, with the reason.
      return {
        dimension: 'code', score: 2, atSec: untested.atSec,
        evidence: 'The hidden tests could not run in this browser, so your code was saved but not tested.',
      };
    }
    return {
      dimension: 'code', score: 1, atSec: null,
      evidence: 'You never said the solution was finished, so no version was tested.',
    };
  }
  const failedBefore = versions.slice(0, -1).filter(failed).length;
  if (failed(last)) {
    const half = last.total > 0 && last.passed * 2 >= last.total;
    const tail = last.firstFail ? ` (${last.firstFail})` : '';
    return {
      dimension: 'code', score: half ? 2 : 1, atSec: last.atSec,
      evidence: `The last version, v${last.version}, passed ${last.passed} of ${last.total} hidden tests${tail}.`,
    };
  }
  if (failedBefore === 0) {
    return {
      dimension: 'code', score: 4, atSec: last.atSec,
      evidence: versions.length === 1
        ? `v1 passed all ${last.total} hidden tests on the first try.`
        : `v${last.version} passed all ${last.total} hidden tests, and no earlier version failed any.`,
    };
  }
  return {
    dimension: 'code', score: failedBefore === 1 ? 3 : 2, atSec: last.atSec,
    evidence: `v${last.version} passed all ${last.total} hidden tests after ${plural(failedBefore, 'version')} that failed.`,
  };
}

function verify(c: Checklist, saved: SolutionVersion[]): DimensionScore {
  const versions = testedVersions(saved);
  const state = c.verify;
  const anyFailed = versions.some(failed);
  const last = versions[versions.length - 1];
  const fixed = anyFailed && last !== undefined && !failed(last);
  if (!state) {
    return {
      dimension: 'verify', score: 1, atSec: null,
      evidence: 'You did not trace an example or run the code before calling it done.',
    };
  }
  if (unprompted(state)) {
    if (unprompted(c.edgeCases) && !anyFailed) {
      return {
        dimension: 'verify', score: 4, atSec: state.at,
        evidence: 'You checked your code on your own, covered edge cases yourself, and no version failed a hidden test.',
      };
    }
    return {
      dimension: 'verify', score: 3, atSec: state.at,
      evidence: anyFailed
        ? 'You checked your code on your own, but a hidden test still caught a case you had not tried.'
        : 'You checked your code on your own; edge cases were not raised without a prompt.',
    };
  }
  return {
    dimension: 'verify', score: fixed ? 3 : 2, atSec: state.at,
    evidence: fixed
      ? 'You traced the code when asked, found the bug and fixed it yourself.'
      : 'You traced or ran the code only after the interviewer asked.',
  };
}

function words(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

/** Start (seconds) of the longest gap between two candidate lines, or null with fewer than two. */
function longestGapStart(mine: TranscriptLine[]): number | null {
  let start: number | null = null;
  let longest = 0;
  for (let i = 1; i < mine.length; i += 1) {
    const prev = mine[i - 1];
    const next = mine[i];
    if (!prev || !next) continue;
    if (next.t - prev.t > longest) {
      longest = next.t - prev.t;
      start = prev.t;
    }
  }
  return start;
}

function communicate(c: Checklist, lines: TranscriptLine[], durationSec: number): DimensionScore {
  const mine = lines.filter((l) => l.who === 'you');
  const talkSec = mine.reduce((sum, l) => sum + words(l.text), 0) / WORDS_PER_SEC;
  const share = durationSec > 0 ? Math.min(1, talkSec / durationSec) : 0;
  let raw = share >= SHARE_FOR_4 ? 4 : share >= SHARE_FOR_3 ? 3 : share >= SHARE_FOR_2 ? 2 : 1;
  const wentQuiet = c.stuckSec >= LONG_SILENCE_SEC;
  if (wentQuiet) raw -= 1;
  const percent = Math.round(share * 100);
  if (mine.length === 0) {
    return { dimension: 'communicate', score: 1, atSec: null, evidence: 'You did not say or type anything.' };
  }
  return {
    dimension: 'communicate', score: clampScore(raw), atSec: wentQuiet ? longestGapStart(mine) : null,
    evidence: wentQuiet
      ? `You were talking for about ${percent}% of the session, and went quiet for about ${c.stuckSec} seconds while stuck.`
      : `You were talking for about ${percent}% of the session and never went quiet for long.`,
  };
}

/** One score per dimension, in the order of DIMENSIONS. */
export function scoreLocally(facts: ScoreFacts): DimensionScore[] {
  return [
    clarify(facts.checklist),
    solve(facts.checklist, facts.versions),
    code(facts.versions),
    verify(facts.checklist, facts.versions),
    communicate(facts.checklist, facts.lines, facts.durationSec),
  ];
}

const NEXT_TIME: Record<Dimension, string> = {
  clarify: 'Before solving, ask about the input: can it be empty, how large can it get, and which values are allowed?',
  solve: 'Explain your approach and its time and space complexity before you start typing.',
  code: 'Before you say you are done, re-read the code once for boundary mistakes.',
  verify: "Before saying “I'm done”, trace one tricky input out loud, line by line.",
  communicate: 'Keep narrating while you code: say what the next few lines will do before you type them.',
};

/** One concrete thing to do next time: advice for the weakest dimension. */
export function nextTimeFor(scores: DimensionScore[]): string {
  let weakest: DimensionScore | null = null;
  for (const s of scores) if (weakest === null || s.score < weakest.score) weakest = s;
  if (weakest === null || weakest.score >= 4) return 'Try a harder problem next, or the stricter interviewer style.';
  return NEXT_TIME[weakest.dimension];
}
