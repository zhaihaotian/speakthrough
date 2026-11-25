// v0.3 layer-1 lines: what the interviewer says back to a turn when no brain words are used.
// Variant sets are picked by count (v3state.variant), never by chance. House rules as in lines.ts:
// never "wrong", never the fix, never a technique the candidate has not named, no "Good question.",
// no "up to you", no "Assume", no "What do you think".

import type { PendingAsk } from '@/contracts';
import { withArticle } from '../lines';

export const RUN_IT = [
  'Sure, go ahead and run it.', 'Okay, go ahead and run it first.', 'Okay, run it and see what you get.',
] as const;

/** "Let me run it" while the hidden tests run (N8: "go ahead and run it" would be stale). */
export const TESTS_RUNNING = 'Okay, no need to run it. The tests are running now.';

/** "Let me run it" when the tests already ran on the code as it is now. */
export function testsRanLine(passed: number, total: number): string {
  const result = passed === total ? `all ${total} pass` : `${passed} of ${total} pass`;
  return `Okay. The tests already ran on this code, and ${result}.`;
}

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

/** The follow-up's lead-in when there is no time to code it: two sentences, the question follows. */
export function followUpLeadInV3(leadIn: string, verbalOnly: boolean): string {
  const lead = /[.?!]$/.test(leadIn.trim()) ? leadIn.trim() : `${leadIn.trim()}.`;
  return verbalOnly ? `${lead} We're short on time, so just talk it through, no need to code it.` : lead;
}

/** "I don't know" after the pass (decision 7): what the question means, asked once more. Two sentences. */
export const AFTER_PASS_EXPLAIN: Partial<Record<PendingAsk, string>> = {
  complexity: 'No problem. I mean: how do the running time and the extra memory grow as the input gets bigger?',
  timeComplexity: 'No problem. I mean: how does the running time grow as the input gets bigger?',
  spaceComplexity: 'No problem. I mean: how much extra memory does it use as the input grows?',
};

/** After the pass, past the second ask: the question is let go, with no promise that it comes back. */
export const LET_GO_COMPLEXITY = "That's okay. Let's leave complexity there.";

/** The same, as the lead-in of the next question (one sentence: the next question follows it). */
export const LET_GO_LEAD_IN = "That's okay, let's leave complexity there.";

/**
 * The wrap-up's one complexity question when the code never passed (decision 7). Two sentences:
 * why we stop, then the question; the self-assessment follows the answer.
 */
export function wrapComplexityLine(reason: 'endPressed' | 'timeUp' | 'finished', part: 'time' | 'space' | 'both'): string {
  const what = part === 'both' ? 'the time and space complexity' : `the ${part} complexity`;
  const stop = reason === 'timeUp' ? "We're out of time, so let's stop here." : reason === 'endPressed' ? "Okay, let's stop here." : '';
  return `${stop} One last thing: what would ${what} of your solution be?`.trim();
}

export const SELF_ASSESS_AFTER_COMPLEXITY = 'Thanks. How do you think it went?';

/** Added to a rephrased complexity question that may not be asked again before the code. */
export const PARK_AFTER_REPHRASE = 'We can come back to that after the code.';

export const KEEP_GOING = ['That sounds fine. Keep going.', 'Okay, that works. Carry on.'] as const;

export const ASK_STEPS = ['Tell me how it would work, step by step.', 'Which steps do you have in mind? Take me through them.'] as const;

export const ENCOURAGE = ["No worries, you're close. Take a breath.", "That's okay. Take a breath, you're close."] as const;

export const GO_ON = ['Okay, go on.', 'Mm-hm. Keep going.', 'Okay. Take your time.'] as const;

/** To "can I explain how I would solve it?" (wave 6, decision 5): the approach question then waits. */
export const OFFER_REPLY = 'Sure, go ahead.';

/** To "okay, I'll fix it" while the failing input is discussed: they go to the code. */
export const GO_AHEAD_FIX = ['Okay, go ahead.', 'Okay, take a look at the code.'] as const;

/** To "let me think about it later" (m3): the question is let go, with no "go on". */
export const DEFER_LINE = 'Sure, we can come back to it.';

/** To a turn cut off mid-sentence: only an invitation to finish it, no reaction (ACC-M1). */
export const GO_ON_SHORT = ['Go on.', 'Mm-hm, go on.'] as const;

export const THANKS_TRACE = ['Okay, thanks for taking me through it.', 'Okay, that helps.'] as const;

/**
 * The complexity question again, short, for a turn that goes on with the explanation while it is
 * open (wave 7, decision 3): the question may have been talked into, so it is asked, not "go on".
 */
export const COMPLEXITY_SHORT = [
  'Okay. And the time and space complexity?', 'Okay. And the time complexity?', 'Okay. And the space complexity?',
] as const;

export function complexityShort(pending: PendingAsk): string {
  if (pending === 'timeComplexity') return COMPLEXITY_SHORT[1];
  if (pending === 'spaceComplexity') return COMPLEXITY_SHORT[2];
  return COMPLEXITY_SHORT[0];
}

/**
 * To a stated fix while the failing input is discussed (wave 7, item 4): they go and change it.
 * No agreement word ("Sounds right"): nobody has checked the fix yet, and the failing-input rule
 * bans agreement while that question is open.
 */
export const FIX_GO_AHEAD = 'Okay, go ahead and change it.';

/** After the answer to a hint's question (wave 8, decision 2): the next step, never the same hint again. */
export const HINT_USE_CODE = 'Okay. How would you use that in your code?';
export const HINT_USE_PLAN = 'Okay. How would you use that in your solution?';
/** To "yes" after the check-in, with no code written yet (m4): no verdict, a question about their thinking. */
export const CHECK_IN_WHAT = 'Okay. What are you thinking about right now?';
/** Another bare "yes" to that, still no code (review m1): something concrete, then a go-ahead with nothing pending. */
export const CHECK_IN_STEP = 'Okay. Tell me the first step you would write.';
export const CHECK_IN_START = 'Okay. Start with that first step, and talk me through it as you write it.';

/** Asked again after a reply that did not answer it. */
export const REASK: Partial<Record<PendingAsk, readonly string[]>> = {
  complexity: ['Okay. And what about the time and space complexity?', 'Okay. And the complexity, roughly: how does the work grow with the input?'],
  timeComplexity: ['Okay. And the time complexity?', 'Okay. How does the running time grow with the input?'],
  spaceComplexity: ['Okay. And the space complexity?', 'Okay. How much extra memory does it use?'],
  approach: ['Okay. How would you solve it, step by step?', 'Okay. What steps would your solution take?'],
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

/**
 * The first sentence of Python's message, without its closing mark: "invalid syntax. Perhaps you
 * forgot a comma?" would make the line three sentences (review m5).
 */
export function syntaxHead(message: string): string {
  const first = message.trim().split(/(?<=[.?!])\s+/)[0] ?? '';
  return first.replace(/[.?!:;,\s]+$/, '');
}

export function syntaxLine(line: number | null, message: string, tail: string): string {
  const where = line === null ? 'Python stops' : `Python stops at line ${line}`;
  return `${where}: ${syntaxHead(message)}. ${tail}`;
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

/**
 * A crash of code edited since (lead decision 6, wave 5): said as the last run's, before the edit,
 * with an offer to run the tests again and no question about the crash. One sentence.
 */
export function staleCrashLine(line: number | null, type: string, again = false): string {
  const what = type === 'Timeout' ? "didn't finish" : 'crashed';
  // A line does not "finish": a timeout is the code's (review m6).
  const where = line === null || type === 'Timeout' ? 'Your code' : `Line ${line}`;
  return `${where} ${what} in the last run, before your edit, ${STALE_RERUN[again ? 1 : 0]}`;
}

/** Short: after "Line 11 is …, and Python reads it fine." the whole reply must still be brief to hear. */
const STALE_RERUN = ['so shall we run it again?', 'so what do you get if you run it now?'] as const;

/** The line offered a new run of code edited since (decision 6): a "yes" to it means "run it". */
export function offersRerun(line: string | null): boolean {
  return line !== null && STALE_RERUN.some((tail) => line.endsWith(tail));
}

/** "The last test run crashed on line 10 with an IndexError. What could be out of range there?" */
export function lastCrashLine(line: number | null, type: string, stale: boolean): string {
  const where = line === null ? '' : ` on line ${line}`;
  if (stale) return staleCrashLine(line, type);
  const run = 'The last test run';
  if (type === 'Timeout') return `${run} didn't finish${where}. What could keep it running?`;
  const ask = type === 'IndexError' ? 'What could be out of range there?' : 'What could cause that there?';
  return `${run} crashed${where} with ${withArticle(type)}. ${ask}`;
}

export function missingLine(codeLines: number): string {
  return `Your code has only ${codeLines} lines. Which line do you mean?`;
}

export const WHICH_PART = 'Which part are you unsure about?';

export const WHICH_PART_AGAIN = 'Which part of it should we look at?';

/** Both "which part" questions were said lately: a concrete step, and no question again (decision 6). */
export const BY_HAND = 'Try that input by hand, one line at a time, and tell me what you see.';

/** They named the crash themselves ("the array is one too short"): the next step, never the fix. */
export const DIAGNOSED = [
  'Okay, so an index goes past the end of the list there. What would you change?',
  'Okay, so the list is too short for that index. How would you change your code?',
] as const;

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
  /** The other wording of the "run it again" question (the first one was just said). */
  again?: boolean;
}

/** After an edit the old crash is not quizzed (N5): the question is whether the new code still does it. */
export const RERUN = ['so do you want to run it again?', 'so what do you get if you run it now?'] as const;

/**
 * Acknowledge the value, say what actually happens (the crash: input + line + exception), ask a
 * question. Two sentences at most (ACC-m5). No agreement words: the code crashed, or their value
 * differs from the expected one. A crash of code that has been edited since is not read out again
 * with its code: it was the last run, before the edit, and the question is to run it again.
 */
export function failReplyLine(r: FailReply): string {
  return failReplyForms(r)[0] ?? '';
}

/**
 * The same reply, fullest first, then shorter forms with the same facts (wave 6, decision 6 and
 * m9): the line's code left out, then the input named as "that input" (it was just said), then a
 * shorter question.
 */
export function failReplyForms(r: FailReply): string[] {
  const full = failReplyFull(r);
  if (!r.crash || r.stale) return [full];
  const out = [full, failReplyFull({ ...r, rung: 1 })];
  const type = r.crash.type;
  const where = r.crash.line === null ? 'your code' : `line ${r.crash.line}`;
  const what = type === 'Timeout' ? "doesn't finish" : `raises ${withArticle(type)} first`;
  const ack = r.value === null ? 'Okay' : r.valueMatches ? `Okay, ${r.value} is what I'd expect there` : `Okay, you'd return ${r.value}`;
  const quick = type === 'IndexError' ? 'Which index there goes past the end?' : crashQuestion(null, type);
  out.push(`${firstSentence(failReplyFull({ ...r, rung: 1 }))} ${quick}`);
  // "That input" only where the caller knows the input was just said.
  const short = `${ack}, but on ${THAT_INPUT} ${where} ${what}.`;
  out.push(`${short} ${crashQuestion(r.crash.lineText, type)}`, `${short} ${quick}`);
  // The crash itself was said in the last two lines: the acknowledgement and a question about its
  // line are enough.
  const differs = r.value !== null && !r.valueMatches ? `, but I'd expect ${r.expected} there` : '';
  const atLine = type === 'IndexError' && r.crash.line !== null
    ? `On line ${r.crash.line}, which index goes past the end?`
    : crashElsewhere(r.crash.line, type);
  out.push(`${ack}${differs}. ${atLine}`);
  return [...new Set(out)];
}

/** How a short failing-input reply names an input said in the last lines. */
export const THAT_INPUT = 'that input';

function firstSentence(line: string): string {
  return line.slice(0, line.search(/[.?!](?:\s|$)/) + 1) || line;
}

function failReplyFull(r: FailReply): string {
  const ack = r.value === null
    ? 'Okay'
    : r.valueMatches ? `Okay, ${r.value} is what I'd expect there` : `Okay, you'd return ${r.value}`;
  if (r.crash && r.stale) return `${ack}. The last run was before your edit, ${RERUN[r.again ? 1 : 0]}`;
  if (r.crash) {
    const type = r.crash.type;
    const where = r.crash.line === null ? 'your code' : `line ${r.crash.line}`;
    const code = r.rung >= 2 && r.crash.lineText ? `, \`${r.crash.lineText}\`,` : '';
    const what = type === 'Timeout' ? "doesn't finish" : `raises ${withArticle(type)} first`;
    const intro = r.valueMatches || r.value === null
      ? `but on ${r.input}, ${where}${code} ${what}`
      : `but for ${r.input} I'd expect ${r.expected}, and ${where}${code} ${what}`;
    const lead = r.value === null ? `${intro.charAt(4).toUpperCase()}${intro.slice(5)}` : `${ack}, ${intro}`;
    return `${lead}. ${crashQuestion(r.crash.lineText, type)}`;
  }
  if (r.valueMatches) return `${ack}. Can you follow ${r.input} through your code and see where it goes a different way?`;
  return `${ack}, but for ${r.input} I'd expect ${r.expected}. Where does your code go a different way?`;
}
