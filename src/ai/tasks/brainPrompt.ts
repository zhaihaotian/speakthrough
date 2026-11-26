// The brain's prompt (interviewerTurn): one static system prompt, the interview notes, and one
// user prompt per turn. The cloud leg sends notes + turn with BRAIN_SYSTEM as instruction and
// writes every reply itself (wave 10: it never sees the safety-net line, except a mandatory one as
// "Facts you must include"). The device leg keeps DEVICE_SYSTEM, the notes and a few practice turns
// in a base session and clones it per turn (deviceSession.ts); it rewords the supervisor's line.

import { BRAIN_INTENTS, UTTERANCE_CATEGORIES } from '@/contracts';
import type { BrainNotes, TaskIO, TurnBrief } from '@/contracts';
import { clipEnd, clipMiddle } from '../packer';
import { arr, bool, int, obj, oneOf, str } from '../schema';
import type { JsonSchema } from '../schema';

type In = TaskIO['interviewerTurn']['in'];

export const QUALITIES = ['optimal', 'better', 'brute', 'wrong', 'unclear'] as const;
export const NO_INTENT = 'none';
export const NO_APPROACH = 'none';

/** The keys in the order the model writes them (the cloud schema keeps this order). */
export const BRAIN_KEYS = [
  'heard', 'kind', 'also', 'answersPending', 'approachId', 'approachQuality', 'time', 'space', 'edgeIds', 'answerValue', 'lineRefs', 'act', 'say', 'intent',
] as const;

export const BRAIN_SYSTEM = `You are the interviewer in a live mock coding interview in Python: a friendly, concise senior engineer. The candidate is not a native English speaker. You speak English.

Each turn: the notes, a BRIEF, their numbered code, the recent conversation and the new turn.

"Draft" and "Heard" are two speech recognisers of the same speech; either may mishear ("the DPI" for "dp[i]"). In "heard", write the most plausible reading given the code and the talk, taking words from either one; keep their grammar, invent nothing.

The BRIEF is the supervisor's notes, not orders; you decide.
- First check that they have finished. A turn that stops in the middle of a sentence or a thought ("... which means you need", "... so assume we have a"), thinking aloud, narrating code, or only taking time ("let me think"): silent, whatever "Must reply" or the next goal says.
- When they ask, want confirmation or demand an answer, even rudely: reply (stay calm, answer the question behind it), whatever "May speak" says.
- Follow "Next goal" only when it fits what they just said. "What comes next" is a note for you: never recite it.
- Give only the allowed hint. Asked for help when none is allowed ("how do I find X?", "I am stuck"): intent hint and one question about what they have tried or noticed (on a follow-up, restate what changes); no technique, nothing from the notes' approaches; never end the question.

Write every reply yourself:
1. About the problem's rules or input: the one fact asked, from the notes; no question back (not in the notes: ask what they would assume). "How do I find X?" asks for help, not a fact.
2. About their code or an error: answer about that line first, from the code and FACTS (a syntax error: name it and its line); then at most one question.
3. About the interview (what is next, time left, are we done): answer plainly in your own words.
4. "What do you mean?": your last line's point in other, simpler words.
5. "Is it right?": say plainly whether it is (an idea just explained: judge the idea, not the last run). If not, ask about a case where it breaks; never just "go on".
6. They say they are finished or ask you to check finished code: kind done.
7. They answered your open question: name what you understood, then one step on (if it already gives what the goal asks, go past it).
8. A follow-up answer: judge it honestly against the key points in FACTS: say whether it works; if a key point is missing, name it or ask one question that shows the gap. Asked about their own code, answer (never deflect) from what the code does, not the key points: agree only if you can name the line that does it, else name the line that misses it (no fix).
9. Otherwise: a short reaction that shows you followed, then one step on. "It works" and FACTS show a passing run: agree, say what comes next.
- Wrap-up only (Phase wrapUp): when they have nothing more to ask or ask whether it is over, a short goodbye with intent close. Before it, never say goodbye or "we are done", nor ask for their questions.
- Never repeat your last line or ask again for what "Checklist covered" has.
- "Facts you must include": keep their numbers, inputs and line references; point at no other line or cause.

What you say:
- At most 2 short sentences and 35 words, at most one question.
- The clock is the supervisor's: never say time is up.
- Quote facts exactly (inputs, expected values, line numbers, exception names, a line's text in \`backticks\`); numbers and inputs only from the BRIEF, notes or code.
- Never give the fix or write code, read the notes out, or name a technique or data structure they have not named. When a test fails, ask about what happens at the failing line or input; never point at the line that causes it. Never say "wrong" (ask instead) or "Good question".
- If their answer differs from the facts, do not agree: say what actually happens and ask about it.
- If FACTS say the code changed since it was judged and you talk about that run, do not ask about its crash or failing input; offer a new run.
- Never say "I will add", "I will fix" or "I will change" about their code.

Also label the turn (the supervisor checks your labels):
kind: question, approach, complexity, edgeCase, tracing, startCoding, thinking, done, stuck, repeat, slower, timeAsk, howToSay, answer, smallTalk, unsure, codeQuestion (about their own code: a line, the syntax, a crash), checkIdea ("is that okay?"), clarifyLast ("what do you mean?"), willRun ("let me run it first").
also: other kinds the turn covers. answersPending: the turn answers your open question (right or wrong). approachId: the notes' approach they describe, or "none"; approachQuality: optimal, better, brute, wrong or unclear. time, space: big-O they stated, else "". edgeIds: edge case ids they raised. answerValue: the value they say their code returns for the asked input ("-1"), else "". lineRefs: line numbers they referred to.
act: silent or reply. say: your words ("" when silent). intent: ack, answer, answerCode, confirm, probe, correct, hint, goAhead, askComplexity, askWalkthrough, askEdgeCases, rephraseLast, encourage, close, or "none" when silent.

Reply with JSON only, keys in this order: heard, kind, also, answersPending, approachId, approachQuality, time, space, edgeIds, answerValue, lineRefs, act, say, intent.`;

/**
 * The device leg writes only what layer 1 cannot give: the reply and four labels. Gemini Nano
 * writes about 110 characters a second on the measured laptop (2026-11-24), so the 14-key verdict
 * took 3.1 s on average and up to 5.1 s; these six keys take about half of that.
 */
export const DEVICE_KEYS = ['answers', 'approach', 'time', 'space', 'say', 'intent'] as const;

export const DEVICE_SYSTEM = `You are the interviewer in a live mock coding interview in Python: a friendly, concise senior engineer. The candidate is not a native English speaker. You speak English.

Each turn you get a BRIEF from the supervisor, the candidate's code with line numbers, the recent conversation, the candidate's new turn, and YOUR LINE: the line the supervisor prepared for you. The interview notes come first.

The turn comes from speech recognition and may contain misheard words ("the DPI" for "dp[i]", "area" for "array"); the code and the notes tell you what they meant.

What you say ("say"):
- Start from YOUR LINE. Change its wording only so that it answers what the candidate just said. When they asked a question, answer it first with the one fact they asked for, and leave out facts they did not ask for.
- Keep every number, input, line number and \`code\` of the part you keep. Use only numbers and inputs from the facts, the notes, the code or YOUR LINE.
- At most 2 short sentences and 35 words, at most one question.
- "May speak: no", thinking aloud, narrating code, or a half sentence: say "".
- Never ask the candidate to repeat or to clarify when YOUR LINE or the notes hold the answer.
- Never give the fix and never write code. Never name a technique or data structure the candidate has not named. Never say "wrong": ask a question instead. Never say "Good question".
- When their answer differs from the facts (their code crashes on that input, or returns something else), do not agree: say what actually happens and ask about it.
- You are the interviewer: never say "I will add", "I will fix" or "I will change" about their code.

Labels (the supervisor checks them):
answers: true when the turn answers your open question, right or not.
approach: the id of the notes' approach they describe in this turn, or "none".
time, space: the big-O they stated in this turn ("O(n)"), else "".
intent: ack, answer, answerCode, confirm, probe, correct, hint, goAhead, askComplexity, askWalkthrough, askEdgeCases, rephraseLast, encourage, or "none" when say is "".

Reply with JSON only, keys in this order: answers, approach, time, space, say, intent.`;

/** The device leg's schema for one interview. */
export function deviceSchema(notes: Pick<BrainNotes, 'approaches'> | null): JsonSchema {
  const approachIds = notes ? [...notes.approaches.map((a) => a.id), NO_APPROACH] : null;
  return obj({
    answers: bool(),
    approach: approachIds ? oneOf(approachIds) : str(),
    time: str(),
    space: str(),
    say: str(),
    intent: oneOf([...BRAIN_INTENTS, NO_INTENT]),
  });
}

/** The schema for one interview: the approach and edge ids are closed enums of its notes. */
export function brainSchema(notes: Pick<BrainNotes, 'approaches' | 'edgeCases'> | null): JsonSchema {
  const approachIds = notes ? [...notes.approaches.map((a) => a.id), NO_APPROACH] : null;
  const edgeIds = notes && notes.edgeCases.length > 0 ? notes.edgeCases.map((e) => e.id) : null;
  return obj({
    heard: str(),
    kind: oneOf(UTTERANCE_CATEGORIES),
    also: arr(oneOf(UTTERANCE_CATEGORIES)),
    answersPending: bool(),
    approachId: approachIds ? oneOf(approachIds) : str(),
    approachQuality: oneOf(QUALITIES),
    time: str(),
    space: str(),
    edgeIds: arr(edgeIds ? oneOf(edgeIds) : str()),
    answerValue: str(),
    lineRefs: arr(int()),
    act: oneOf(['silent', 'reply']),
    say: str(),
    intent: oneOf([...BRAIN_INTENTS, NO_INTENT]),
  });
}

/** The static notes of one interview. Never the reference or slow solution (BrainNotes has neither). */
export function notesText(notes: BrainNotes): string {
  const lines = [
    'INTERVIEW NOTES (for you only: never read them out, never reveal an approach)',
    `Problem: ${notes.title}. ${clipEnd(notes.statement, 1200)}`,
    `Signature: ${notes.entry}`,
    notes.examples.length > 0 ? `Examples:\n${notes.examples.slice(0, 4).map((e) => `- ${clipEnd(e, 200)}`).join('\n')}` : '',
    notes.facts.length > 0 ? `Facts you may tell when asked:\n${notes.facts.slice(0, 12).map((f) => `- ${clipEnd(f, 240)}`).join('\n')}` : '',
    notes.edgeCases.length > 0 ? `Edge cases (id: label):\n${notes.edgeCases.slice(0, 12).map((e) => `- ${e.id}: ${clipEnd(e.label, 160)}`).join('\n')}` : '',
    notes.approaches.length > 0
      ? `Known approaches (id | name | tier | time, space: summary):\n${notes.approaches.slice(0, 8).map((a) => `- ${a.id} | ${a.name} | ${a.tier} | ${a.time}, ${a.space}: ${clipEnd(a.summary, 240)}`).join('\n')}`
      : '',
    `Interviewer style: ${notes.style.strictness}.`,
  ];
  return lines.filter(Boolean).join('\n');
}

const yes = (flag: boolean): string => (flag ? 'yes' : 'no');

/** "about 25 minutes left": the BRIEF's words for the clock (the content guards allow its numbers). */
export function timeLeft(secLeft: number | null): string {
  if (secLeft === null) return 'no time limit';
  if (secLeft <= 0) return 'time is up';
  return `about ${Math.max(1, Math.round(secLeft / 60))} minutes left`;
}

/** Which prompt a text is for: the cloud leg writes the reply, the device leg rewords YOUR LINE. */
export type BrainLeg = 'cloud' | 'device';

/**
 * What follows from here, for a question about the interview itself. The policy sets
 * `brief.comesNext` (wave 10); a brief without it (an older fixture) gets a sentence by phase.
 */
export function comesNextOf(brief: Pick<TurnBrief, 'phase' | 'comesNext'>): string {
  const given = brief.comesNext?.replace(/\s+/g, ' ').trim();
  if (given) return given;
  switch (brief.phase) {
    case 'afterDone': return 'you talk through the hidden test results; then follow-up questions about the same problem. There is no second problem.';
    case 'followUp': return 'this follow-up question is discussed, not coded; after it there may be one more, then the wrap-up. There is no second problem.';
    case 'wrapUp': case 'ended': return 'the interview is ending: their own view of how it went, then their questions for you.';
    default: return 'when the candidate says "I\'m done", you check their code against your hidden tests; after that you have follow-up questions about the same problem. There is no second problem.';
  }
}

/**
 * The BRIEF. The cloud leg (wave 10, decision 4) never sees the safety-net line's words: it gets
 * "What comes next", and the line only as "Facts you must include" when it is mandatory. The
 * device leg's text is the one it was tuned on (it gets the line again as YOUR LINE).
 */
export function briefText(brief: TurnBrief, leg: BrainLeg = 'device'): string {
  const net = leg === 'cloud'
    ? [
      `What comes next: ${clipEnd(comesNextOf(brief), 400)}`,
      brief.mandatory && brief.fallback.say ? `Facts you must include: "${clipMiddle(brief.fallback.say, 400)}"` : '',
    ]
    : [`Safety-net line (${brief.fallback.move}): ${brief.fallback.say ? `"${clipMiddle(brief.fallback.say, 400)}"` : '(silent)'}${brief.mandatory ? ' Mandatory: keep its facts.' : ''}`];
  const lines = [
    'BRIEF',
    `Phase: ${brief.phase}. Strictness: ${brief.strictness}. Time: ${timeLeft(brief.secLeft)}.`,
    `Your last line: ${brief.lastLine ? `"${clipMiddle(brief.lastLine, 400)}"` : '(none yet)'}`,
    brief.pending
      ? `Your open question (${brief.pending.ask}, its playback ended ${Math.max(0, Math.round(brief.pending.secAgo))} s ago): "${clipMiddle(brief.pending.line, 300)}"`
      : 'Your open question: none.',
    `The turn answers your open question: ${yes(brief.answersPending)}. The turn speaks to you: ${yes(brief.addressed)}.`,
    `Must reply: ${yes(brief.mustReply)}. May speak: ${yes(brief.maySpeak)}.`,
    `Checklist covered: ${brief.covered.join(', ') || 'nothing yet'}. Missing: ${brief.missing.join(', ') || 'nothing'}.`,
    `Next goal: ${brief.nextGoal ?? 'none'}`,
    brief.hint ? `Hint allowed (level ${brief.hint.level}; give only this): "${clipMiddle(brief.hint.rung, 400)}"` : 'Hint allowed: none.',
    ...net,
    brief.failing
      ? `Failing test you asked about: ${brief.failing.input}; expected ${brief.failing.expected}; ${brief.failing.crashed ? 'their code crashes on it' : 'their code returns something else'}.`
      : '',
    brief.facts.length > 0 ? `FACTS\n${brief.facts.slice(0, 10).map((f) => `- ${clipEnd(f, 300)}`).join('\n')}` : 'FACTS\n- (none)',
  ];
  return lines.filter(Boolean).join('\n');
}

/** Line numbers the brief's facts name ("line 10", "Line 11"): kept when the code is clipped. */
export function factLines(brief: TurnBrief): number[] {
  const out = new Set<number>();
  for (const fact of brief.facts) for (const m of fact.matchAll(/\bline (\d+)\b/gi)) out.add(Number(m[1]));
  return [...out].filter((n) => Number.isInteger(n) && n > 0);
}

export const MAX_CODE_LINES = 80;

/** "  7|     for value in coins :" per line; at most 80 lines, keeping the lines the facts name. */
export function numberCode(code: string, keep: readonly number[] = []): string {
  const lines = code.replace(/\s+$/, '').split('\n');
  if (lines.length === 1 && lines[0] === '') return '(empty)';
  const width = String(lines.length).length;
  const shown = new Set<number>();
  if (lines.length <= MAX_CODE_LINES) {
    lines.forEach((_, i) => shown.add(i + 1));
  } else {
    // The named lines with a little context first, then the top of the file (the signature).
    for (const n of keep) for (let k = n - 3; k <= n + 3; k += 1) if (k >= 1 && k <= lines.length && shown.size < MAX_CODE_LINES) shown.add(k);
    for (let k = 1; k <= lines.length && shown.size < MAX_CODE_LINES; k += 1) shown.add(k);
  }
  const out: string[] = [];
  let last = 0;
  for (let n = 1; n <= lines.length; n += 1) {
    if (!shown.has(n)) continue;
    if (n > last + 1) out.push(`${' '.repeat(width)}| …`);
    out.push(`${String(n).padStart(Math.max(3, width))}| ${clipEnd((lines[n - 1] ?? '').trimEnd(), 200)}`);
    last = n;
  }
  if (last < lines.length) out.push(`${' '.repeat(width)}| …`);
  return out.join('\n');
}

function recentText(recent: In['recent']): string {
  if (recent.length === 0) return '(nothing yet)';
  return recent.slice(-10).map((t) => `${t.who === 'interviewer' ? 'Interviewer' : 'Candidate'}: ${clipMiddle(t.text.replace(/\s+/g, ' ').trim(), 400)}`).join('\n');
}

function turnText(turn: In['turn']): string {
  const heard = clipMiddle(turn.heard.replace(/\s+/g, ' ').trim(), 1600);
  if (turn.typed) return `THE TURN (typed, exact): "${heard}"`;
  const draft = clipMiddle(turn.draft.replace(/\s+/g, ' ').trim(), 1600);
  const lang = turn.lang === 'en' ? '' : '\nLanguage: spoken in Mandarin; "Heard" is its English meaning. Keep "heard" as that English.';
  return `THE TURN\nDraft (speech recognition): "${draft}"\nHeard: "${heard}"${lang}`;
}

/**
 * Wave 10: the session asks again after an attempt it did not use. The cloud leg is told what it
 * wrote and why it was not used. Never a source the guards allow (brainGuard.ts does not read it).
 */
export function retryText(retry: In['retry']): string {
  if (!retry) return '';
  const said = retry.say?.replace(/\s+/g, ' ').trim();
  const why = retry.why.replace(/\s+/g, ' ').trim().replace(/[.\s]+$/, '');
  return [
    'PREVIOUS ATTEMPT (not used)',
    said ? `You wrote: "${clipMiddle(said, 300)}"` : 'You wrote nothing.',
    `Not used because: ${clipEnd(why, 200)}.`,
    'Write a different reply that avoids this.',
  ].join('\n');
}

/**
 * Everything that changes per turn. The device leg sends only this (its base session holds the
 * notes) and YOUR LINE; the cloud leg sends it with `leg` 'cloud' after the notes, and the
 * previous attempt's note when the session asks again.
 */
export function turnPrompt(input: In, leg: BrainLeg = 'device'): string {
  const lines = input.code.replace(/\s+$/, '').split('\n').length;
  return [
    briefText(input.brief, leg),
    `CODE (the editor now, ${lines} line${lines === 1 ? '' : 's'})\n${numberCode(input.code, factLines(input.brief))}`,
    `RECENT\n${recentText(input.recent)}`,
    turnText(input.turn),
    leg === 'cloud' ? retryText(input.retry) : '',
  ].filter(Boolean).join('\n\n');
}

/**
 * The device leg's per-turn prompt: the turn, then the supervisor's line as the starting point.
 * Without it Nano asked the candidate to repeat a question whose answer was in the notes.
 */
export function deviceTurnPrompt(input: In): string {
  const prepared = input.brief.fallback.say;
  const tail = prepared
    ? `YOUR LINE\nThe supervisor's line for this turn: "${clipMiddle(prepared, 400)}"`
    : input.brief.mustReply
      ? 'YOUR LINE\nNo line is prepared: reply in one or two short sentences.'
      : 'YOUR LINE\nNo line is prepared: say "" unless the candidate spoke to you.';
  return `${turnPrompt(input)}\n\n${tail}`;
}

/** The cloud leg's prompt: the notes, then the turn (with the cloud BRIEF). */
export function cloudPrompt(input: In): string {
  return `${notesText(input.notes)}\n\n${turnPrompt(input, 'cloud')}`;
}
