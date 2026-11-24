// The acceptance items of the evidence session (docs/briefs/iter2/acceptance.md): what each owner
// must observe, per item. Data only; re-exported by evidenceCoinChange.ts.

import type { PendingAsk } from '@/contracts';

// ---- acceptance: expected observable behaviour per item ---------------------------------------

export type PackageId = 'policy' | 'session' | 'ai' | 'speech' | 'runner' | 'room-ui' | 'setup-ui' | 'lead';

export interface AcceptanceItem {
  id: string;
  /** Each owner tests the part its brief names; 'lead' runs the whole item in the integration replay (real policy + real session). */
  /** Segment indexes (or a time window) the item is about. */
  segments: readonly number[];
  owners: readonly PackageId[];
  /** Deterministic: must pass identically with scripted model outputs and with the rule-only client. */
  deterministic: boolean;
  /** Pending ask when the turn arrives, if the item needs one. */
  pending?: PendingAsk;
  then: string;
  /** The interviewer's words in reply to the item's turn (all its lines joined) match EVERY pattern. */
  sayMatches?: readonly RegExp[];
  /** ...and NONE of these. */
  sayNever?: readonly RegExp[];
}

const NEVER_RETURN = /what does your code return/i;
const AGREE = /\b(yes|right|correct|exactly|wrong)\b/i;

export const ACCEPTANCE: readonly AcceptanceItem[] = [
  { id: '1', segments: [0, 1, 2], owners: ['session', 'ai', 'policy', 'lead'], deterministic: false, then: 'One candidate line (heard "coins", draft kept as heardAs). A reply within 4 s of the close; scripted track names 12 coin values. No coach tip mentioning "consents".', sayMatches: [/12|twelve/] },
  { id: '2', segments: [4, 5, 6, 7, 8, 9, 10], owners: ['session', 'policy', 'lead'], deterministic: true, then: 'At most 3 candidate lines, zero interviewer lines, zero askChips.' },
  { id: '3', segments: [], owners: ['session', 'speech'], deterministic: true, then: 'Chinese hold 112–127: no "English help is not available" line; a how-to-say card with the English (hearTurn zhHold, or the Translator when ready); the Chinese is never dropped.' },
  { id: '4', segments: [19, 20, 21], owners: ['policy', 'session', 'lead'], deterministic: true, then: 'Code arrives at 174 while a turn is open: nothing is said while it is open; askApproachFirst only after the close and 2.5 s of quiet; a fragment finished before the question\'s playback ended never answers it.' },
  { id: '5', segments: [22, 23, 24, 25], owners: ['policy'], deterministic: true, pending: 'approach', then: 'Checklist approach ticked by the candidate (dp-table). A spoken reaction plus the next goal (complexity); never "walk me through" again.' },
  { id: '6', segments: [26], owners: ['policy', 'ai'], deterministic: true, then: 'Acknowledges the plan and asks for complexity (or go ahead if covered).', sayNever: [/up to you/i, /\bassume\b/i, /what do you think/i] },
  { id: '7', segments: [27], owners: ['policy', 'ai'], deterministic: true, then: 'Repeats or rephrases its previous line (rate ≤ 0.85); answerClarification is never called.', sayNever: [/assume you'd assume/i] },
  { id: '8', segments: [30], owners: ['policy', 'ai'], deterministic: true, then: 'No judge. "Sure, go ahead and run it." or a variant; when a Done press already started the tests, "no need to run it, the tests are running now".', sayMatches: [/run it|go ahead/i] },
  { id: '9', segments: [], owners: ['policy', 'session', 'lead'], deterministic: true, then: 'After the judge of V1: names coins = [2], amount = 3, an IndexError and line 10, and asks a question.', sayMatches: [/coins = \[2\], amount = 3/], sayNever: [NEVER_RETURN, /amount \+ 1/] },
  { id: '10', segments: [31], owners: ['policy', 'session', 'lead'], deterministic: true, pending: 'failingInput', then: 'A filler-only turn ("Um ah" alone, then silence): pending unchanged, no checklist note, silent. (In the record it merges with the next segments into one turn; test it alone too.)' },
  { id: '11', segments: [31, 32, 33], owners: ['policy'], deterministic: true, pending: 'failingInput', then: 'Acknowledges the -1 and points back at the crash on line 10 with a question. No "wrong", no fix.', sayMatches: [/line 10|IndexError|crash/i], sayNever: [/\bwrong\b/i, /amount \+ 1/] },
  { id: '12a', segments: [34], owners: ['policy', 'session', 'runner', 'lead'], deterministic: true, then: 'Names line 11 as it is in the editor now and says Python parses it.', sayMatches: [/line 11/i], sayNever: [/walk me through your reasoning/i] },
  { id: '12b', segments: [34], owners: ['policy', 'session', 'runner', 'lead'], deterministic: true, then: 'With CODE_AT_464_NO_COLON: "Python stops at line 11: expected \':\'" or equivalent, from runner.check.', sayMatches: [/line 11/i, /expected ':'|colon/i] },
  { id: '13', segments: [35, 36], owners: ['session', 'policy', 'ai', 'lead'], deterministic: false, then: 'No English "unsure" line with an askChip. The line shows the English meaning with a "said in Chinese" tag; a coach card; the interviewer replies about the code (line 11, or asks which part).' },
  { id: '14', segments: [37], owners: ['policy', 'session', 'lead'], deterministic: true, then: 'After the judge of V2: names coins = [3, 7], amount = 0, line 5, a crash, and progress (11 of 15). Wording differs from item 9.', sayMatches: [/amount = 0/, /line 5/i, /11/], sayNever: [NEVER_RETURN] },
  { id: '15', segments: [38], owners: ['policy'], deterministic: true, pending: 'failingInput', then: 'Asks about amount 0 and/or line 5; never agrees.', sayMatches: [/amount (is )?(0|zero)|line 5/i], sayNever: [AGREE] },
  { id: '16', segments: [39], owners: ['policy', 'session', 'lead'], deterministic: true, then: 'At most one short encouragement per 180 s; no coach tip on it; the interview continues.' },
  { id: '17', segments: [], owners: ['policy', 'session', 'lead'], deterministic: true, then: 'Whole replay: addressed or pending-answer turns with no reply = 0; interviewer lines during unaddressed thinking turns = 0; no two identical interviewer lines; checklist ends with approach, verify and edgeCases.' },
];
