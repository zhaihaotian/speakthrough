// Helpers shared by the wave-7 policy tests: the verifier's silent verdict, a replying verdict, and
// the plan and diagnosis said in its scenarios.

import type { BrainTurn, BrainVerdict } from '@/contracts';
import { CODE_V1 } from '../fixtures/evidenceCoinChange';
import { evidenceFacts } from './evidenceDriver';
import { GO_ON, GO_ON_SHORT } from './talkLines';

export const JUDGED = evidenceFacts(CODE_V1, CODE_V1);
export const DP = { approach: { id: 'dp-bottom-up', quality: 'optimal' } } as const;
export const isGoOn = (line: string | null): boolean => [...GO_ON, ...GO_ON_SHORT].includes(line as never);

/** The verifier's silent verdict (wave-6 check, scenario f): `act: 'silent'`, no words, answersPending false. */
export function silent(kind: BrainVerdict['kind'] = 'startCoding', patch: Partial<BrainVerdict> = {}): BrainTurn {
  return {
    engine: 'cloud', latencyMs: 900,
    verdict: {
      heard: '', kind, also: [], answersPending: false, approach: null, time: null, space: null, edgeIds: [],
      answerValue: null, lineRefs: [], act: 'silent', say: null, intent: null, guardNote: null, ...patch,
    },
  };
}

export function replying(say: string | null, patch: Partial<BrainVerdict> = {}): BrainTurn {
  const base = silent('answer');
  return { ...base, verdict: { ...base.verdict, act: 'reply', say, intent: 'probe', ...patch } };
}

export const PLAN = 'I would use dynamic programming with a table of the fewest coins for each amount from zero up';
export const DIAGNOSIS = 'the array is one too short so the last index is out of range';
