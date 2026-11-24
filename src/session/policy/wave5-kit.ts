// Test helper for wave 5: the evidence session (track R) up to a moment, then the candidate talks
// with ticks every second and every decided line played 3 s after it, as the controller does.

import type { BrainTurn, CodeFacts, Decision, UtteranceCategory, UtteranceInfo } from '@/contracts';
import { CODE_V1 } from '../fixtures/evidenceCoinChange';
import { evidenceFacts, replayEvidence } from './evidenceDriver';
import { turnOf } from './testkit';

/** Track R up to `until`, then the candidate talks; ticks every second, every line played 3 s after. */
export function early(until: number) {
  const r = replayEvidence({ track: 'R', until });
  const p = r.policy;
  let now = until;
  const said: { at: number; d: Decision }[] = [];
  const play = (at: number, d: Decision): Decision => {
    said.push({ at, d });
    if (d.say !== null) p.dispatch({ kind: 'spoken', at: at + 3, move: d.move, line: d.say, outcome: 'played' });
    now = Math.max(now, at + 3);
    return d;
  };
  const wait = (to: number): void => {
    for (let at = Math.floor(now) + 1; at <= to; at += 1) {
      const d = p.dispatch({ kind: 'tick', at });
      if (d.move !== 'silent') play(at, d);
    }
    now = Math.max(now, to);
  };
  /** A turn from `at`; it closes `gap` seconds after its last word. Returns the close time too. */
  const talk = (
    at: number, text: string, cat: UtteranceCategory, extra: Partial<UtteranceInfo> = {}, gap = 1.2,
    facts: CodeFacts = evidenceFacts(CODE_V1, null), brain: BrainTurn | null = null,
  ) => {
    wait(at - 1);
    p.dispatch({ kind: 'floor', at, open: true });
    const end = at + Math.max(1, text.split(/\s+/).length * 0.4);
    const turn = turnOf(text, cat, extra, { startedAt: at });
    const d = p.dispatch({ kind: 'turn', at: end + gap, heardAt: end, turn, facts, brain });
    p.dispatch({ kind: 'floor', at: end + gap, open: false });
    return { d: play(end + gap, d), closedAt: end + gap };
  };
  return { p, said, wait, talk };
}

