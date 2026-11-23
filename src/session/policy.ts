// The interviewer's brain (SPEC section 4): a deterministic engine that, on every event, re-reads
// the checklist and the clock and decides whether the interviewer speaks and what it says. No AI in
// here: AI only classifies what the candidate said and rewords the lines this returns.
//
// The rules live in ./policy/: approach.ts (before coding), done.ts and pipeline.ts ("I'm done"),
// hints.ts (stuck + hint ladder), tick.ts (time), wrap.ts (follow-ups and the ending), checks.ts
// (checklist), utterance.ts (what a line of the candidate's is taken as).

import type { CreatePolicy } from '@/contracts';
import { createEngine } from './policy/engine';

export const createPolicy: CreatePolicy = (init) => createEngine(init);
