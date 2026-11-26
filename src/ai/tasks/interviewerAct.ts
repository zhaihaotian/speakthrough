// interviewerAct (lead mode): the model IS the interviewer. It reads the notes, the facts the app
// computed, the code, the recent transcript and the new turn (or a session moment), and decides:
// what to say and which action the session should carry out. Cloud only (config.ts); no rule, so a
// miss rejects and the session retries once, then says a short neutral line.
// The system prompt is static and the notes come first in the prompt: both form a prefix that stays
// the same for the whole interview, which the cloud caches implicitly.

import { LEAD_ACTIONS, LEAD_COVERABLE } from '@/contracts';
import type { ApproachQuality, CheckItem, LeadNotes, TaskIO } from '@/contracts';
import { extractObject, list, looseText } from '../json';
import { sections } from '../packer';
import { arr, bool, int, obj, oneOf, str } from '../schema';
import type { TaskSpec } from './types';

const QUALITIES: readonly ApproachQuality[] = ['optimal', 'better', 'brute', 'wrong', 'unclear'];

const SYSTEM = `You are the interviewer in a 45-minute mock coding interview in Python: a friendly, concise senior engineer. The candidate is a non-native English speaker practising out loud. Their words come from speech recognition and may hold mishearings: read them for what they most likely meant.

Each message has the interview notes (hidden from the candidate), facts the app computed, the candidate's code with line numbers, the recent transcript, and the candidate's new turn or a note about what just happened. Decide what to do now. Answer with JSON only.

How you behave:
- Always answer what the candidate asks, plainly and correctly, even a blunt or rude demand. Never dodge.
- At most 2 short sentences of plain spoken English. No markdown, no code, no TeX, no lists.
- Judge their code only from what its lines actually do, and name the line ("Line 7 ..."). Never judge it from the expected answer or from the notes.
- Never write the solution or the fix, not even one line of it. Never say "wrong": ask a question that lets them find it.
- Never name a technique, a data structure or a step of the solution that they have not named themselves, unless you are giving a hint.
- Give a hint only when they ask for help ("how do I", "hint", "I'm stuck"): the next hint given in the facts, in your own words (action give_hint, hintLevel = its level). Thinking aloud or checking an idea is not asking for help.
- If their idea is a brute force, ask whether it can be faster at most twice in the whole interview. After that, let them go on with their own plan; do not bring it up again.
- A question about the problem's rules or input (can it be empty, can values repeat): answer it directly from the notes in a few words.
- Ask about what is still missing (clarifying the problem, the approach, complexity, edge cases, testing) naturally, one thing at a time. Never ask again for something they already covered.
- When they say they are done, or ask you to check their finished code: action run_hidden_tests, with a short line such as "Okay, let me run the hidden tests."
- If the hidden tests fail, ask about the failing input so they can find the problem themselves.
- The hidden tests check the original problem only: never run them again during the follow-ups; discuss follow-up code by reading it.
- After the hidden tests pass: ask follow-up questions from the notes, up to two (action ask_follow_up, followUpId, the question in your reply). Then action wrap_up: ask how they think it went. Then ask whether they have any questions for you. When they have none: action end with a short goodbye.
- Never repeat a line you already said in the transcript. If they ask the same thing again, answer it in other words or add what is new.
- reply "" (stay silent) only when the candidate is clearly mid-thought and not talking to you. When they talk to you, always reply.

Fields:
- addressed: true when the candidate expects a reply from you.
- askedForHelp: true only when they ask you for help, a hint or the answer. Thinking aloud, asking themselves "how can I…", or checking an idea is not asking for help. When it is false, your reply suggests no technique and no step of the solution.
- covered: what the candidate has shown so far, from: clarify, approach, complexity, edgeCases, verify.
- approachId and approachQuality (optimal, better, brute, wrong, unclear): the notes' approach their idea matches, and how good it is. "" and unclear when none.
- time and space: the complexity the candidate stated, like "O(n)"; "" when they did not.`;

function notesText(notes: LeadNotes): string {
  return [
    `Problem: ${notes.title}`,
    notes.statement,
    notes.examples.length > 0 ? `Examples:\n${notes.examples.map((e) => `- ${e}`).join('\n')}` : '',
    `Function: ${notes.entry}`,
    notes.constraints.length > 0 ? `Constraints:\n${notes.constraints.map((c) => `- ${c}`).join('\n')}` : '',
    // Names and costs only: the steps of a solution are not in the notes, so they cannot be read out.
    `Approaches:\n${notes.approaches.map((a) => `- ${a.id} (${a.tier}): ${a.name}. Time ${a.time}, space ${a.space}.`).join('\n')}`,
    `Follow-ups:\n${notes.followUps.map((f) => `- ${f.id} (${f.kind}): ${f.ask} Good answer: ${f.goodAnswer}`).join('\n')}`,
    notes.edgeCases.length > 0 ? `Edge cases: ${notes.edgeCases.join('; ')}` : '',
  ].filter(Boolean).join('\n');
}

function numbered(code: string): string {
  const lines = code.replace(/\s+$/, '').split('\n');
  return lines.map((line, i) => `${String(i + 1).padStart(3)}| ${line}`).join('\n');
}

function nullable(value: unknown): string | null {
  const text = looseText(value);
  return text === '' ? null : text;
}

export const interviewerAct: TaskSpec<'interviewerAct'> = {
  name: 'interviewerAct',
  system: SYSTEM,
  // Written before the reply, in this order (the cloud keeps it): the model first decides whether
  // it is being spoken to and whether they asked for help, and then writes the reply under that.
  schema: obj({
    addressed: bool(),
    askedForHelp: bool(),
    reply: str(),
    action: oneOf(LEAD_ACTIONS),
    hintLevel: int(),
    followUpId: str(),
    covered: arr(oneOf(LEAD_COVERABLE)),
    approachId: str(),
    approachQuality: oneOf(QUALITIES),
    time: str(),
    space: str(),
  }, ['hintLevel', 'followUpId', 'approachId', 'time', 'space']),

  buildPrompt(input) {
    const transcript = input.transcript.map((t) => `${t.who === 'you' ? 'Candidate' : 'Interviewer'}: ${t.text}`).join('\n');
    return sections(
      `Interview notes (never read them out):\n${notesText(input.notes)}`,
      `Facts:\n${input.facts.map((f) => `- ${f}`).join('\n')}`,
      input.code.trim() ? `Code (line numbers added):\n${numbered(input.code)}` : 'Code: (empty)',
      `Transcript${input.earlier > 0 ? ` (${input.earlier} earlier lines not shown)` : ''}:\n${transcript || '(nothing yet)'}`,
      input.note && `Note: ${input.note}`,
      input.turn !== null ? `The candidate's new turn, as heard: "${input.turn}"` : 'There is no new candidate turn.',
    );
  },

  parse(raw) {
    const out = extractObject(raw);
    const action = LEAD_ACTIONS.find((a) => a === out.action) ?? 'none';
    const level = typeof out.hintLevel === 'number' && Number.isFinite(out.hintLevel) ? Math.round(out.hintLevel) : null;
    const covered = list(out.covered).filter((c): c is CheckItem => LEAD_COVERABLE.includes(c as CheckItem));
    return {
      reply: looseText(out.reply),
      addressed: out.addressed === true,
      action,
      hintLevel: level,
      followUpId: nullable(out.followUpId),
      covered: [...new Set(covered)],
      approachId: nullable(out.approachId),
      approachQuality: QUALITIES.find((q) => q === out.approachQuality) ?? 'unclear',
      time: nullable(out.time),
      space: nullable(out.space),
    };
  },
};

export type InterviewerActInput = TaskIO['interviewerAct']['in'];
