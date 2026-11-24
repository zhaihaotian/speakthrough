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
  'That makes sense. What would the time and space complexity be?',
  'Okay, that works. What time and space complexity do you get?',
  'Sounds reasonable. How about the time and space complexity?',
] as const;

export const GO_AHEAD_REACT = [
  'That sounds good. Go ahead and code it.', 'Okay, that plan works. Go ahead.', 'Sounds reasonable. Go ahead and write it.',
] as const;

/**
 * The complexity question was asked twice and is still open: let them code without agreeing to a
 * complexity nobody stated (lead decision 4). It comes back after the code passes.
 */
export const PARK_COMPLEXITY = "Okay, let's see it in code. We'll come back to complexity.";

export const PARK_LINES = [PARK_COMPLEXITY, "The plan is clear. Let's see it in code, and talk about complexity later."] as const;

/** Added to a rephrased complexity question that may not be asked again before the code. */
export const PARK_AFTER_REPHRASE = 'We can come back to that after the code.';

export const KEEP_GOING = ['That sounds fine. Keep going.', 'Okay, that works. Carry on.'] as const;

export const ASK_STEPS = ['Tell me how it would work, step by step.', 'Which steps do you have in mind? Take me through them.'] as const;

export const ENCOURAGE = ["No worries, you're close. Take a breath.", "That's okay. Take a breath, you're close."] as const;

export const GO_ON = ['Okay, go on.', 'Mm-hm. Keep going.', 'Okay. Take your time.'] as const;

export const THANKS_TRACE = ['Okay, thanks for taking me through it.', 'Okay, that helps.'] as const;

/** Asked again after a reply that did not answer it. */
export const REASK: Partial<Record<PendingAsk, readonly string[]>> = {
  complexity: ['Okay. And what about the time and space complexity?', 'Okay. And the complexity, roughly: how does the work grow with the input?'],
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

/** "Line 11 is `if dp[amount] == 999999 :`, and Python reads it fine." One sentence. */
export function lineIsLine(line: number, text: string, parses: boolean | null): string {
  if (text.trim() === '') return `Line ${line} is empty.`;
  const said = `Line ${line} is \`${text.trim()}\``;
  return parses === true ? `${said}, and Python reads it fine.` : `${said}.`;
}

/** Said of a crash the tests found in code that has been edited since (lead decision 6). */
export const BEFORE_EDIT = 'in the last run, before your edit';

/**
 * One question about a crash the tests found on another line than the one asked about:
 * "What could cause the IndexError on line 10?" `stale`: the code changed since that run.
 */
export function crashElsewhere(line: number | null, type: string, stale = false): string {
  const where = line === null ? '' : ` on line ${line}`;
  const when = stale ? ` ${BEFORE_EDIT}` : '';
  if (type === 'Timeout') return `What could keep it running${where}${when}?`;
  return `What could cause the ${type}${where}${when}?`;
}

/** "The last test run crashed on line 10 with an IndexError. What could be out of range there?" */
export function lastCrashLine(line: number | null, type: string, stale: boolean): string {
  const where = line === null ? '' : ` on line ${line}`;
  const run = stale ? 'The last run, before your edit,' : 'The last test run';
  if (type === 'Timeout') return `${run} didn't finish${where}. What could keep it running?`;
  const ask = type === 'IndexError' ? 'What could be out of range there?' : 'What could cause that there?';
  return `${run} crashed${where} with ${withArticle(type)}. ${ask}`;
}

export function missingLine(codeLines: number): string {
  return `Your code has only ${codeLines} lines. Which line do you mean?`;
}

export const WHICH_PART = 'Which part are you unsure about?';

export const WHICH_PART_AGAIN = 'Which part of it should we look at?';

// ---- Replies to an answer about the failing input ----

interface Subscripts {
  /** Names subscripted at the top level of the line, in order ("dp" in `dp[coins[j]]`). */
  outer: string[];
  /** A subscript follows another one (`grid[i][j]`): a grid, not one list. */
  chained: boolean;
  /** A `[` inside another one (`dp[coins[j]]`): the outer index is itself read from a list. */
  nested: boolean;
}

function readSubscripts(line: string): Subscripts {
  const out: Subscripts = { outer: [], chained: false, nested: false };
  let depth = 0;
  for (let i = 0; i < line.length; i += 1) {
    const c = line[i];
    if (c === '[') {
      if (depth > 0) out.nested = true;
      const before = line.slice(0, i).trimEnd();
      const name = /([A-Za-z_]\w*)$/.exec(before);
      if (depth === 0 && name && name[1]) out.outer.push(name[1]);
      else if (depth === 0 && /[\])]$/.test(before)) out.chained = true;
      depth += 1;
    } else if (c === ']') {
      depth = Math.max(0, depth - 1);
    }
  }
  return out;
}

/**
 * What to ask about a crashed line. The facts never say which subscript overflowed (lead decision
 * 5), so one index is named only when the line has a single plain subscript (`dp[i]`); with nested
 * (`dp[coins[j]]`) or chained (`grid[i][j]`) ones the question is about every index on the line.
 * `stale`: the code changed since that run, so the question is about the run, not the line as it
 * is now. Read from the judged line's text; never a fix.
 */
export function crashQuestion(lineText: string | null, type: string, stale = false): string {
  const [howLong, where] = stale ? ['How long was', 'in that run'] : ['How long is', 'there'];
  if (type === 'IndexError' && lineText) {
    const sub = readSubscripts(lineText);
    const plain = [...lineText.matchAll(/([A-Za-z_]\w*)\s*\[([^\][]+)\]/g)]
      .map((m) => ({ list: m[1] ?? '', index: (m[2] ?? '').trim() }));
    const distinct = [...new Map(plain.map((x) => [`${x.list}[${x.index}]`, x])).values()];
    const lists = [...new Set(sub.outer)];
    const only = distinct[0];
    if (!sub.nested && !sub.chained && distinct.length === 1 && only) return `${howLong} \`${only.list}\` ${where}, and what is \`${only.index}\`?`;
    if (lists.length === 1 && sub.chained) return `How big ${stale ? 'was' : 'is'} \`${lists[0] ?? ''}\` ${where}, and which index on that line reaches past its end?`;
    if (lists.length === 1) return `${howLong} \`${lists[0] ?? ''}\` ${where}, and which index on that line reaches past its end?`;
    if (lists.length > 1) return `${howLong} each list on that line ${where}, and which index reaches past its end?`;
  }
  if (type === 'Timeout') return stale ? 'What kept it running in that run?' : 'What keeps it running there?';
  return stale ? 'What did the values look like on that line in that run?' : 'What do the values look like on that line?';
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
  /** The code changed since the judged run: the crash belongs to the last run, before the edit. */
  stale?: boolean;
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
    const code = r.rung >= 2 && r.crash.lineText ? `, \`${r.crash.lineText}\`,` : '';
    let intro: string;
    if (r.stale) {
      // The editor holds newer code: the crash is a fact about the last run only (lead decision 6).
      const what = type === 'Timeout' ? "didn't finish" : `raised ${withArticle(type)}`;
      intro = r.valueMatches || r.value === null
        ? `But ${BEFORE_EDIT}, ${where}${code} ${what} on ${r.input}.`
        : `For ${r.input} I'd expect ${r.expected}, and ${BEFORE_EDIT}, ${where}${code} ${what}.`;
    } else {
      const what = type === 'Timeout' ? "doesn't finish" : `raises ${withArticle(type)} first`;
      intro = r.valueMatches || r.value === null
        ? `But on ${r.input}, ${where}${code} ${what}.`
        : `For ${r.input} I'd expect ${r.expected}, and ${where}${code} ${what}.`;
    }
    return `${ack} ${intro} ${crashQuestion(r.crash.lineText, type, r.stale === true)}`;
  }
  if (r.valueMatches) return `${ack} Can you follow ${r.input} through your code and see where it goes a different way?`;
  return `${ack} For ${r.input} I'd expect ${r.expected}, though. Where does your code go a different way?`;
}

/**
 * The first question about a later, different crash (after a fix): its own wording, so the two
 * crash questions of a session do not sound like one template (ACC-m6). The caller puts the
 * progress first.
 */
export function nextCrashLine(c: { input: string; expected: string; type: string; line: number | null }, withExpected: boolean): string {
  const where = c.line === null ? 'your code' : `line ${c.line}`;
  const what = c.type === 'Timeout' ? "doesn't finish" : `raises ${withArticle(c.type)}`;
  const expected = withExpected && c.expected ? ` I'd expect ${c.expected} there.` : '';
  const ask = c.line === null ? 'What does your code do with this input?' : 'What does that line do with this input?';
  return `Now ${c.input} fails: ${where} ${what}.${expected} ${ask}`;
}
