// Every canonical interviewer line, as a function of its inputs. The policy picks the line; an
// on-device model may reword it afterwards (Decision.rephrase), but these are the words the tests
// and the walkthrough agree on. Wording comes from docs/walkthrough.html and the phrase library in
// docs/interview-research.md.
//
// House rules for anything added here (CLAUDE.md rule 10): a line never says the candidate is
// "wrong" and never asks them to write the brute force. It asks a question instead.

import { aboutMinutes, lengthSpoken } from './clock';

export type ComplexityPart = 'time' | 'space' | 'both';

function sentence(text: string): string {
  const trimmed = text.trim();
  if (trimmed === '') return '';
  return /[.?!]["')\]]?$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

/** 'O(n^2)' → 'O(n²)', for the checklist card. Spoken lines never contain a big-O. */
export function prettyBigO(canonical: string): string {
  return canonical.replace(/\^2/g, '²').replace(/\^3/g, '³');
}

// ---- Opening ----

export function openingLine(problemSpoken: string, totalSec: number | null): string {
  const length = totalSec === null ? '' : ` We have ${lengthSpoken(totalSec)}.`;
  const spoken = sentence(problemSpoken);
  // A pasted problem may come without a spoken version; the statement is on screen either way.
  const problem = spoken === '' ? 'The problem is on your screen.' : `Here's the problem: ${spoken}`;
  return `Hi, thanks for joining.${length} ${problem} Feel free to ask questions, and think out loud as you go.`;
}

// ---- Approach and complexity, before coding ----

export function goAheadLine(): string {
  return 'Sounds good. Go ahead and code it.';
}

/** When the candidate asked to start coding. Permission, not a request. */
export function goAheadSureLine(): string {
  return 'Sure, go ahead.';
}

export function askApproachFirstLine(): string {
  return 'Before you code, can you walk me through your approach?';
}

export function askComplexityLine(part: ComplexityPart, afterTestsPass: boolean): string {
  if (afterTestsPass) {
    if (part === 'both') return "Good. What's the time and space complexity?";
    return `Good. And the ${part} complexity?`;
  }
  if (part === 'both') return 'What would be the time and space complexity?';
  return `And the ${part} complexity?`;
}

export function challengeComplexityLine(part: 'time' | 'space'): string {
  return `Are you sure about the ${part} complexity? Walk me through how you got that.`;
}

export function pushOptimizeLine(): string {
  return 'That works. Can you do better?';
}

/** A second push before coding, for a different approach: name the wasted resource if we know it. */
export function pushAgainLine(nudge: string | null): string {
  return `That works too. ${nudge ? sentence(nudge) : 'Is there a way to do less work?'}`;
}

/** After a push the candidate answered without a new idea. */
export function takeYourTimeLine(): string {
  return 'Okay, take your time.';
}

export function askWalkthroughIdeaLine(): string {
  return 'Can you walk me through that with the example?';
}

// ---- Stuck ----

export function checkInLine(): string {
  return "Want to talk me through where you're stuck?";
}

/** Rung 1 of the hint ladder; rungs 2–5 come from the problem's hidden notes. */
export function hintOnTrackLine(): string {
  return "You're on the right track.";
}

export function noMoreHintsLine(): string {
  return "That's all the hints I can give. Take your time, and try it on the example.";
}

// ---- After "I'm done" ----

/** "I'm done" pressed before anything was written: nothing to run yet. */
export function noCodeYetLine(): string {
  return "I don't see any code yet. Take your time.";
}

/** System line for the transcript. True in every mode: hidden tests always run in the browser. */
export function doneNote(): string {
  return "I'm done · hidden tests ran silently in your browser";
}

export function askWalkthroughCodeLine(): string {
  return 'Can you walk me through it with an example?';
}

/** `input` is the test's display label and already carries its own quotes: "abba". */
export function askFailingInputLine(input: string): string {
  return `Let's try one input. What does your code return for ${input}?`;
}

export function pointAtBugLine(input: string, expected: string): string {
  return `Take a look at ${input}. I'd expect ${expected} there. What does your code do?`;
}

/** The same input failed again: say what the code returns, still as something to trace. */
export function pointAtBugAgainLine(input: string, expected: string, got: string | null): string {
  const returns = got ? `your code returns ${got} and I'd expect ${expected}` : `I'd still expect ${expected}`;
  return `For ${input}, ${returns}. Can you trace that input line by line?`;
}

export function stillFailingLine(input: string): string {
  return `Let's stay on ${input}. Where does your code stop doing what you expect?`;
}

/** A failing test we cannot name (no input label came back). */
export function someInputFailsLine(again: boolean): string {
  return again
    ? "There's still an input that doesn't give what I'd expect. Which cases have you not tried yet?"
    : "I don't think it handles every input yet. Can you walk me through a tricky case?";
}

export function doesNotRunLine(error: string | null): string {
  if (error) return `I don't think this runs as written. Here's the error: ${sentence(error)}`;
  return "I don't think this runs as written. Can you check it?";
}

export function stillDoesNotRunLine(error: string | null, variant: 0 | 1): string {
  if (variant === 0) {
    return error
      ? `It still doesn't run. The error says: ${sentence(error)}`
      : "It still doesn't run. Can you read it through from the top?";
  }
  return error
    ? `Still not running. Look at the line this error points to: ${sentence(error)}`
    : 'Still not running. Is every name defined and every block indented?';
}

// ---- v0.3: a crash is never phrased "what does your code return" ----

/** What a crashed test says about itself; the line text is from the JUDGED code. */
export interface CrashFacts {
  input: string;
  expected: string;
  type: string;
  line: number | null;
  lineText: string | null;
}

/** "an IndexError", "a KeyError", "a Timeout" is said as "doesn't finish" by the callers. */
export function withArticle(word: string): string {
  return /^[aeiou]/i.test(word) ? `an ${word}` : `a ${word}`;
}

function raises(c: CrashFacts): string {
  if (c.type === 'Timeout') return "doesn't finish";
  return c.line === null ? `raises ${withArticle(c.type)}` : `raises ${withArticle(c.type)} on line ${c.line}`;
}

/**
 * The crash ladder after the judge. Rung 1 names the input, the exception and the line; rung 2
 * adds the line's text; rung 3 stays on it. `withExpected` (collaborative, or little time left)
 * names the expected value too. Never the fix.
 */
export function crashLine(c: CrashFacts, rung: 1 | 2 | 3, withExpected: boolean): string {
  const expected = withExpected && c.expected ? ` I'd expect ${c.expected}, but your code ${raises(c)} there.` : null;
  if (rung === 1) return `Let's try ${c.input}.${expected ?? ` Your code ${raises(c)} there.`} Can you see why?`;
  if (rung === 2) {
    const where = c.line !== null && c.lineText ? `line ${c.line}, \`${c.lineText}\`,` : 'your code';
    const what = c.type === 'Timeout' ? "doesn't finish" : `raises ${withArticle(c.type)}`;
    return `On ${c.input}, ${where} ${what}.${expected === null ? '' : ` I'd expect ${c.expected}.`} What do the values look like there?`;
  }
  const where = c.line === null ? 'your code' : `line ${c.line}`;
  return `Let's stay on ${c.input}. Where does ${where} stop doing what you expect?`;
}

/** A different failure after a fix opens with the progress: "Most tests pass now, 11 of 15." */
export function progressLine(passed: number, total: number): string {
  if (passed * 2 > total) return `Most tests pass now, ${passed} of ${total}.`;
  return `More tests pass now, ${passed} of ${total}.`;
}

/** Correct, but the large hidden test was far slower than the reference solution. */
export function pushSlowLine(largeInputSpoken: string): string {
  const size = largeInputSpoken.trim();
  const howLong = size
    ? `With up to ${size}, how long would this take?`
    : 'How long would this take on a very large input?';
  return `It's correct. ${howLong} Can you do better?`;
}

export function pushStillSlowLine(nudge: string | null): string {
  return `It's still slow on a large input. ${nudge ? sentence(nudge) : 'Which part of your code repeats work?'}`;
}

/** Correct and fast enough, but the review says it is not optimal. Names time or space. */
export function pushNotOptimalLine(resource: 'time' | 'space' | null, nudge: string | null): string {
  if (resource === 'space') return 'It works. How much extra space are you using? Can you do better?';
  if (nudge) return `It works. ${sentence(nudge)}`;
  if (resource === 'time') return 'It works. Can you do better on the running time?';
  return 'It works. Can you do better?';
}

export function pushNotOptimalAgainLine(resource: 'time' | 'space' | null): string {
  if (resource === 'space') return "It works, and I think it can use less memory. What are you storing that you don't need?";
  return "It works, and I think it can still be faster. What's the most expensive step now?";
}

export function askOtherCasesLine(): string {
  return "Any other cases you'd test?";
}

// ---- Follow-ups ----

/**
 * How the interviewer opens a follow-up when the review's own praise is not used: 'confirmed' after
 * a complexity answer the review agrees with, 'neutral' after any other answer, 'pleased' otherwise.
 */
export function followUpOpener(kind: 'confirmed' | 'neutral' | 'pleased'): string {
  if (kind === 'confirmed') return 'Right.';
  if (kind === 'neutral') return 'Okay.';
  return 'Good.';
}

export function verbalOnlyClause(): string {
  return "We're short on time, so just talk me through this one. No need to code it.";
}

/** The lead-in the controller speaks right before the follow-up's own question. */
export function followUpLeadIn(leadIn: string, verbalOnly: boolean): string {
  return verbalOnly ? `${sentence(leadIn)} ${verbalOnlyClause()}` : sentence(leadIn);
}

export function oneMoreFollowUpLine(): string {
  return "Let's try one more.";
}

export function ackFollowUpLine(): string {
  return "Good. That's enough, you don't have to code it.";
}

export function leaveFollowUpLine(): string {
  return "That's fine. Let's leave that one there.";
}

// ---- Time ----

export function scopeCutLine(): string {
  return "Let's get something working first, maybe the simpler approach.";
}

export function timeWarningLine(secLeft: number): string {
  return `We have ${aboutMinutes(secLeft)} left.`;
}

/** Answer to "how much time do we have?"; null = practice mode. */
export function timeAnswerLine(secLeft: number | null): string {
  if (secLeft === null) return "There's no time limit in practice mode. Take your time.";
  if (secLeft <= 0) return "We're out of time.";
  return timeWarningLine(secLeft);
}

// ---- Wrap-up ----

export type SelfAssessReason = 'finished' | 'endPressed' | 'timeUp';

export function selfAssessLine(reason: SelfAssessReason): string {
  if (reason === 'endPressed') return "Okay, let's stop here. How do you think it went?";
  if (reason === 'timeUp') return "We're out of time, so let's stop here. How do you think it went?";
  return "That's all I had. How do you think it went?";
}

export function wrapUpLine(): string {
  return 'Thanks. Do you have any questions for me before we wrap up?';
}

export function closingLine(): string {
  return 'Thanks for your time. Your report is next.';
}

// ---- Text that comes from outside (problem notes, the cloud review, the runner) ----

/**
 * Hints, nudges, praise, error messages and test labels are written elsewhere, and some by a model.
 * Before the interviewer says one, make sure it cannot break the house rules: returns the trimmed
 * text, or null when it is empty, too long to say, says "wrong", or asks for the brute force to be
 * written.
 */
export function speakable(text: string | null | undefined, maxChars = 240): string | null {
  if (typeof text !== 'string') return null;
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean === '' || clean.length > maxChars) return null;
  if (/wrong/i.test(clean)) return null;
  if (/\b(code|write|implement|type)\b[^.?!]{0,40}\bbrute[\s-]?force\b/i.test(clean)) return null;
  return clean;
}
