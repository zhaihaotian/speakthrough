// Test helper for wave 4: the evidence session (track R or S) carried past its end. The candidate
// fixes V2, presses "I'm done" and the tests pass (the pass path), or presses End with the code
// never passing (the wrap path). Spoken events follow every decided line, as the controller does.

import type { CodeFacts, Decision, JudgeSummary, Policy, UtteranceCategory, UtteranceInfo } from '@/contracts';
import { CODE_V2 } from '../fixtures/evidenceCoinChange';
import { codeLines, evidenceFacts, replayEvidence } from './evidenceDriver';
import type { Track } from './evidenceDriver';
import { turnOf } from './testkit';

export const CODE_V3 = CODE_V2.replace('        dp[value] = 1 \n', '        if value <= amount: dp[value] = 1\n');

export const PASS: JudgeSummary = { passed: 15, total: 15, allPassed: true, tooSlow: false, error: null, shortestFail: null };

export interface Path {
  p: Policy;
  /** The code of the last judged version (the facts' changedSinceJudge compares with it). */
  judged: string;
  /** Every decision from the start of the extension on, with its time. */
  said: { at: number; d: Decision }[];
  /** Says a turn; its line (if any) is played right after. */
  talk(at: number, text: string, category: UtteranceCategory, extra?: Partial<UtteranceInfo>, facts?: CodeFacts): Decision;
  /** Ticks every second up to `to`, playing whatever is said. */
  wait(to: number): void;
  lines(): string[];
}

export function extend(track: Track, until = 560): Path {
  const r = replayEvidence({ track, until });
  const p = r.policy;
  const said: { at: number; d: Decision }[] = [];
  let now = until;
  let code = CODE_V2;
  const play = (at: number, d: Decision): Decision => {
    said.push({ at, d });
    if (d.say !== null) p.dispatch({ kind: 'spoken', at: at + 3, move: d.move, line: d.say, outcome: 'played' });
    now = Math.max(now, at + 3);
    return d;
  };
  const path: Path = {
    p,
    judged: CODE_V2,
    said,
    talk(at, text, category, extra = {}, facts = evidenceFacts(code, path.judged)) {
      path.wait(at - 1);
      p.dispatch({ kind: 'floor', at, open: true });
      const end = at + Math.max(1, text.split(/\s+/).length * 0.4);
      const turn = turnOf(text, category, extra, { startedAt: at });
      const d = p.dispatch({ kind: 'turn', at: end + 1.2, heardAt: end, turn, facts, brain: null });
      p.dispatch({ kind: 'floor', at: end + 1.2, open: false });
      return play(end + 1.2, d);
    },
    wait(to) {
      for (let at = Math.floor(now) + 1; at <= to; at += 1) {
        const d = p.dispatch({ kind: 'tick', at });
        if (d.move !== 'silent') play(at, d);
      }
      now = Math.max(now, to);
    },
    lines: () => said.flatMap((x) => (x.d.say === null ? [] : [x.d.say])),
  };
  path.wait(579);
  code = CODE_V3;
  p.dispatch({ kind: 'codeChanged', at: 580, lines: codeLines(CODE_V3), chars: CODE_V3.length });
  return path;
}

/** The pass path up to the complexity question after the pass (played). */
export function passed(track: Track): Path {
  const path = extend(track);
  path.wait(599);
  const done = path.p.dispatch({ kind: 'doneButton', at: 600 });
  if (!done.effects.includes('judge')) throw new Error('the done button did not judge');
  path.judged = CODE_V3;
  const d = path.p.dispatch({ kind: 'judged', at: 601, version: 3, result: PASS });
  path.said.push({ at: 601, d });
  if (d.say !== null) path.p.dispatch({ kind: 'spoken', at: 604, move: d.move, line: d.say, outcome: 'played' });
  path.wait(604);
  return path;
}
