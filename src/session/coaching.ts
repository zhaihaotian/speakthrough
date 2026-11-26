// Wave 12, S5: the report's per-turn English coaching (`coachTurns`). Pure parts: which candidate
// turns are sent (at least COACH_MIN_WORDS words, at most COACH_MAX_TURNS, each clipped, with the
// interviewer line before it), and how the model's answer becomes the report's CoachedTurn list.
// The call itself (consent, the COACHING_WAIT_MS wait) is in reportFlow.ts.

import type { CoachedTurn, TaskIO, TranscriptLine } from '@/contracts';
import { wordsOf } from './turnText';

/** The report waits this long for the coaching; a later answer is dropped. */
export const COACHING_WAIT_MS = 25_000;
/** A candidate turn with fewer words has nothing to coach ("Okay.", "Go ahead"). */
export const COACH_MIN_WORDS = 4;
/** Most turns sent in one interview. */
export const COACH_MAX_TURNS = 60;
/** Each turn's text is clipped to this many characters. */
export const COACH_TEXT_CHARS = 400;
/** The interviewer line before a turn is clipped to this many characters. */
export const COACH_BEFORE_CHARS = 200;

export type CoachTurnsInput = TaskIO['coachTurns']['in'];
/** The parts of a transcript line the coaching reads. */
export type CoachLine = Pick<TranscriptLine, 'id' | 't' | 'who' | 'text'>;

/** The coaching as the report carries it: the turns and who wrote them (null: nobody could). */
export interface Coaching {
  items: CoachedTurn[];
  source: 'cloud' | 'on_device' | null;
}

export const NO_COACHING: Coaching = { items: [], source: null };

function clip(text: string, max: number): string {
  const t = text.trim();
  return t.length <= max ? t : t.slice(0, max).trimEnd();
}

/** The `coachTurns` input for a transcript: candidate turns in order, private help requests left out. */
export function coachingInput(args: {
  problemTitle: string;
  lines: readonly CoachLine[];
  privateLineIds: ReadonlySet<string>;
}): CoachTurnsInput {
  const turns: CoachTurnsInput['turns'] = [];
  let before: string | null = null;
  for (const line of args.lines) {
    if (line.who === 'interviewer') {
      before = line.text.trim() === '' ? before : clip(line.text, COACH_BEFORE_CHARS);
      continue;
    }
    if (line.who !== 'you' || args.privateLineIds.has(line.id)) continue;
    if (wordsOf(line.text).length < COACH_MIN_WORDS) continue;
    if (turns.length >= COACH_MAX_TURNS) break;
    turns.push({ id: line.id, text: clip(line.text, COACH_TEXT_CHARS), before });
  }
  return { problemTitle: args.problemTitle, turns };
}

function str(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * The model's items as the report's list: only turns that were sent, each once, with `meant` and
 * `better` given, in the order said, with the words as said and the time.
 */
export function coachedTurns(items: unknown, input: CoachTurnsInput, lines: readonly CoachLine[]): CoachedTurn[] {
  const sent = new Set(input.turns.map((t) => t.id));
  const byId = new Map<string, { meant: string; better: string; why: string | null }>();
  for (const raw of Array.isArray(items) ? items : []) {
    if (typeof raw !== 'object' || raw === null) continue;
    const item = raw as Record<string, unknown>;
    const id = str(item.id);
    const meant = str(item.meant);
    const better = str(item.better);
    if (!sent.has(id) || byId.has(id) || meant === '' || better === '') continue;
    byId.set(id, { meant, better, why: str(item.why) || null });
  }
  const out: CoachedTurn[] = [];
  for (const line of lines) {
    const found = byId.get(line.id);
    if (found) out.push({ id: line.id, ...found, said: line.text, atSec: line.t });
  }
  return out;
}
