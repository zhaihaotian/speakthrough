// v0.3 layer-1 lines: what the interviewer says back to a turn when no brain words are used.
// Variant sets are picked by count (v3state.variant), never by chance. House rules as in lines.ts:
// never "wrong", never the fix, never a technique the candidate has not named, no "Good question.",
// no "up to you", no "Assume", no "What do you think".

import type { PendingAsk } from '@/contracts';
import { withArticle } from '../lines';

export const RUN_IT = [
  'Sure, go ahead and run it.', 'Okay, go ahead and run it first.', 'Okay, run it and see what you get.',
] as const;

export const ASK_COMPLEXITY_REACT = [
  'That makes sense. What are the time and space complexity?',
  'Okay, that works. What would the time and space complexity be?',
  'Sounds reasonable. How about the time and space complexity?',
] as const;

export const GO_AHEAD_REACT = [
  'That sounds good. Go ahead and code it.', 'Okay, that plan works. Go ahead.', 'Sounds reasonable. Go ahead and write it.',
] as const;

export const KEEP_GOING = ['That sounds fine. Keep going.', 'Okay, that works. Carry on.'] as const;

export const ASK_STEPS = ['Tell me how it would work, step by step.', 'Which steps do you have in mind? Take me through them.'] as const;

export const ENCOURAGE = ["No worries, you're close. Take a breath.", "That's okay. Take a breath, you're close."] as const;

export const GO_ON = ['Okay, go on.', 'Mm-hm. Keep going.', 'Okay. Take your time.'] as const;

export const THANKS_TRACE = ['Okay, thanks for taking me through it.', 'Okay, that helps.'] as const;

/** Asked again after a reply that did not answer it. */
export const REASK: Partial<Record<PendingAsk, readonly string[]>> = {
  complexity: ['Okay. So what would the time and space complexity be?', 'Okay. And the complexity, roughly: how does the work grow with the input?'],
  timeComplexity: ['Okay. And the time complexity?', 'Okay. How does the running time grow with the input?'],
  spaceComplexity: ['Okay. And the space complexity?', 'Okay. How much extra memory does it use?'],
  approach: ['Okay. How would you solve it? Tell me the steps.', 'Okay. What steps would your solution take?'],
  walkthrough: ['Okay. Pick a small input and tell me what your code does with it.'],
  otherCases: ['Okay. Which other inputs would you try?'],
  optimize: ['Okay, take your time.'],
};

/** Plainer wording of the pending question ("what do you mean?"). */
export function rephraseFor(pending: PendingAsk, failInput: string | null): string | null {
  switch (pending) {
    case 'complexity':
    case 'confirmComplexity':
      return 'I mean: how does the running time grow as the input gets bigger, and how much extra memory does it use?';
    case 'timeComplexity':
      return 'I mean: how does the running time grow as the input gets bigger?';
    case 'spaceComplexity':
      return 'I mean: how much extra memory does your solution use as the input grows?';
    case 'approach':
      return 'I mean: how would you solve it? Tell me the steps before you write them.';
    case 'walkthrough':
      return 'I mean: pick a small input and tell me what your code does with it, step by step.';
    case 'failingInput':
      return failInput
        ? `I mean: follow ${failInput} through your code in your head. Which line goes a different way?`
        : 'I mean: follow that input through your code in your head. Which line goes a different way?';
    case 'optimize':
      return 'I mean: is there a way to do less work than this?';
    case 'otherCases':
      return 'I mean: which other inputs would you test?';
    case 'checkIn':
      return "I mean: tell me what you're thinking right now, and where it gets hard.";
    case 'selfAssess':
      return 'I mean: how do you feel the interview went?';
    case 'questions':
      return "I mean: is there anything you'd like to ask me?";
    default:
      return null;
  }
}

// ---- About the code (answerCode) ----

export function syntaxLine(line: number | null, message: string, tail: string): string {
  const where = line === null ? 'Python stops' : `Python stops at line ${line}`;
  return `${where}: ${message.trim()}. ${tail}`;
}

export const SYNTAX_TAIL = ['Want to fix that first?', 'Can you fix that first?'] as const;

/** "Line 11 is `if dp[amount] == 999999 :`. Python reads it fine." */
export function lineIsLine(line: number, text: string, parses: boolean | null): string {
  const said = text.trim() === '' ? `Line ${line} is empty.` : `Line ${line} is \`${text.trim()}\`.`;
  return parses === true ? `${said} Python reads it fine.` : said;
}

/** "The tests crash on line 10 with an IndexError, though. What could be out of range there?" */
export function crashElsewhere(line: number | null, type: string): string {
  const where = line === null ? 'The tests crash' : `The tests crash on line ${line}`;
  const ask = type === 'IndexError' ? 'What could be out of range there?' : 'What could cause that there?';
  return type === 'Timeout'
    ? `${line === null ? 'The tests' : `On line ${line} the tests`} don't finish, though. What could keep it running?`
    : `${where} with ${withArticle(type)}, though. ${ask}`;
}

export function missingLine(codeLines: number): string {
  return `Your code has only ${codeLines} lines. Which line do you mean?`;
}

export const WHICH_PART = 'Which part are you unsure about?';

// ---- Replies to an answer about the failing input ----

/**
 * What to ask about a crashed line: the index expression of a subscript there ("i - value"), or the
 * list and its plain index. Read from the judged line's text; never a fix.
 */
export function crashQuestion(lineText: string | null, type: string): string {
  if (type === 'IndexError' && lineText) {
    const subscripts = [...lineText.matchAll(/([A-Za-z_]\w*)\s*\[([^\][]+)\]/g)];
    const withOp = subscripts.find((m) => /[-+*/%]/.test(m[2] ?? ''));
    if (withOp) return `What is \`${(withOp[2] ?? '').trim()}\` there?`;
    const plain = subscripts[0];
    if (plain) return `How long is \`${plain[1] ?? ''}\` there, and what is \`${(plain[2] ?? '').trim()}\`?`;
  }
  if (type === 'Timeout') return 'What keeps it running there?';
  return 'What do the values look like on that line?';
}

export interface FailReply {
  input: string;
  expected: string;
  /** What they said it returns, if they said a value. */
  value: string | null;
  valueMatches: boolean;
  crash: { type: string; line: number | null; lineText: string | null } | null;
  /** 1 = first answer; 2 = the line text joins in. */
  rung: number;
}

/**
 * Acknowledge the value, say what actually happens (the crash: input + line + exception), ask a
 * question. No agreement words: the code crashed, or their value differs from the expected one.
 */
export function failReplyLine(r: FailReply): string {
  const ack = r.value === null
    ? 'Okay.'
    : r.valueMatches ? `Okay, ${r.value} is what I'd expect there.` : `Okay, you'd return ${r.value}.`;
  if (r.crash) {
    const type = r.crash.type;
    const where = r.crash.line === null ? 'your code' : `line ${r.crash.line}`;
    const what = type === 'Timeout' ? "doesn't finish" : `raises ${withArticle(type)} first`;
    const code = r.rung >= 2 && r.crash.lineText ? `, \`${r.crash.lineText}\`,` : '';
    const intro = r.valueMatches || r.value === null
      ? `But on ${r.input}, ${where}${code} ${what}.`
      : `For ${r.input} I'd expect ${r.expected}, and ${where}${code} ${what}.`;
    return `${ack} ${intro} ${crashQuestion(r.crash.lineText, type)}`;
  }
  if (r.valueMatches) return `${ack} Can you follow ${r.input} through your code and see where it goes a different way?`;
  return `${ack} For ${r.input} I'd expect ${r.expected}, though. Where does your code go a different way?`;
}
