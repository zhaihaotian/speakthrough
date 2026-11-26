// coachTurns (wave 12): English coaching for every substantive candidate turn, for the report. The
// owner asked for every turn: what I meant, and a better way to say it. One cloud call for the
// whole interview when the user approved the report upload (RunOpts.consented); otherwise Gemini
// Nano, a few turns per call (client.ts runCoach). Never about accent or speed, never about the
// technical content. Turns with nothing to improve are simply left out.

import type { TaskIO, TurnCoaching } from '@/contracts';
import { BadOutputError, extractObject, list, looseText, record } from '../json';
import { clipEnd } from '../packer';
import { arr, obj, str } from '../schema';
import { mentionsAccent, squash } from '../text';
import type { TaskSpec } from './types';

type In = TaskIO['coachTurns']['in'];
type Out = TaskIO['coachTurns']['out'];

/** The session clips too (S5); these keep a single call bounded whatever it is given. */
export const COACH_TEXT_CHARS = 400;
export const COACH_BEFORE_CHARS = 200;
const MAX_OUT_CHARS = 300;

const SYSTEM = `You coach a non-native English speaker after a mock coding interview. You get their spoken turns (from speech recognition, so a word may be misheard), each with the interviewer line it answered.

Coach EVERY turn that has something to improve; the long explanations of their approach matter most (never skip them). For each write:
- "id": the turn's id.
- "meant": what they were trying to say, plainly, keeping every idea of the turn (one sentence for a short turn, up to three for a long explanation).
- "better": how a fluent engineer would say exactly that out loud: natural spoken English at their level, the same ideas in the same order, nothing added, shorter than theirs. Up to three short sentences for a long explanation. Not an essay sentence.
- "why": the main change in a few words ("article", "word order", "verb tense", "fewer fillers", "clearer structure"), or "".
Leave out only turns that are already fine or too short to matter ("Okay.", "Go ahead."). Ignore misheard words when the meaning is clear. Never comment on accent, pronunciation or speed. Never correct or judge the technical content: keep their idea, even a wrong one.

Reply with JSON only: {"items": [{"id": "...", "meant": "...", "better": "...", "why": "..."}]}

Example:
[t4] Interviewer before: "How would you approach it?"
[t4] Candidate: "so I think we can uh use the loop for go through all the element and check"
-> {"items":[{"id":"t4","meant":"I would loop over all the elements and check each one.","better":"I'd loop through every element and check each one.","why":"verb form"}]}`;

function oneLine(text: string, max: number): string {
  return clipEnd(text.replace(/\s+/g, ' ').trim(), max);
}

function buildPrompt(input: In): string {
  const turns = input.turns.map((t) => [
    t.before ? `[${t.id}] Interviewer before: "${oneLine(t.before, COACH_BEFORE_CHARS)}"` : '',
    `[${t.id}] Candidate: "${oneLine(t.text, COACH_TEXT_CHARS)}"`,
  ].filter(Boolean).join('\n'));
  return `Problem: ${oneLine(input.problemTitle, 120)}\n\nTURNS\n${turns.join('\n\n')}`;
}

function parse(raw: string, input: In): Out {
  const out = extractObject(raw);
  if (!Array.isArray(out.items)) throw new BadOutputError('coachTurns: no "items" list');
  const said = new Map(input.turns.map((t) => [t.id, t.text]));
  const byId = new Map<string, TurnCoaching>();
  for (const item of list(out.items)) {
    let r: Record<string, unknown>;
    try { r = record(item, 'item'); } catch { continue; }
    const id = looseText(r.id).replace(/^\[|\]$/g, '');
    const text = said.get(id);
    if (text === undefined || byId.has(id)) continue;
    const meant = oneLine(looseText(r.meant), MAX_OUT_CHARS);
    const better = oneLine(looseText(r.better), MAX_OUT_CHARS);
    const why = oneLine(looseText(r.why), 80);
    // Nothing to coach: no suggestion, or the suggestion is what they said.
    if (!meant || !better || squash(better) === squash(text)) continue;
    // Never about accent or pronunciation (repository rule): such an item is dropped whole.
    if (mentionsAccent(better) || mentionsAccent(why) || mentionsAccent(meant)) continue;
    byId.set(id, { id, meant, better, why: why && !/^(?:none|null|n\/a)$/i.test(why) ? why : null });
  }
  // In the order the turns were said.
  return { items: input.turns.map((t) => byId.get(t.id)).filter((c): c is TurnCoaching => c !== undefined) };
}

export const coachTurns: TaskSpec<'coachTurns'> = {
  name: 'coachTurns',
  system: SYSTEM,
  schema: obj({ items: arr(obj({ id: str(), meant: str(), better: str(), why: str() })) }),
  buildPrompt,
  parse,
  // No model: no coaching (the report shows the old list).
  rule: () => ({ items: [] }),
  prefilter: (input) => (input.turns.length === 0 ? { items: [] } : null),
};
