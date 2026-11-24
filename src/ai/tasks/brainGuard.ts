// The brain's CONTENT guards (docs/briefs/iter2/ai.md): what the interviewer's words may never do,
// whatever the policy decides afterwards. A guard that fires removes `say` and leaves a short
// `guardNote`; the policy then answers from layer 1. The policy's own guards (mustReply, maySpeak,
// hint cap, repeats, cooldowns) are not here.

import type { TaskIO } from '@/contracts';
import { TECHNIQUE_NAMES, flat, termsNamed, words } from '../text';

type In = TaskIO['interviewerTurn']['in'];

export const MAX_SAY_WORDS = 35;
export const MAX_SAY_SENTENCES = 2;

// Agreement opens a clause ("Right, …", "Yes.") or calls the answer right; "the right side of line 10" is a direction.
const AGREEMENT_START = /^[\W_]*(?:yes|yeah|yep|right|correct|exactly|sure|good|great|perfect)\b/i;
const AGREEMENT_ANYWHERE = /\b(?:that'?s|that is|it'?s|it is|this is|is|looks|sounds|seems|you'?re|you are) (?:exactly |absolutely |totally )?(?:right|correct|good)\b/i;
const BIG_O = /\bO\s*\([^)]*\)/g;

function agrees(say: string): boolean {
  const text = say.replace(BACKTICKS, ' ');
  if (AGREEMENT_ANYWHERE.test(text)) return true;
  return text.split(/[.!?;,]|\s(?:and|but|so)\s/i).some((clause) => AGREEMENT_START.test(clause));
}
const WRONG = /\bwrong\b/i;
const ROLE_CONFUSION = /\bI(?:'ll| will| am going to|'m going to| shall) (?:add|fix|change|write|update|modify|implement)\b/i;
const CODE_FENCE = /```/;
// A Python statement written out ("for value in coins:", "def helper(").
const CODE_STATEMENT = /\bdef [a-z_]\w*\s*\(|\bfor [a-z_]\w* in [^.?!]*:|\b(?:while|if|elif) [^.?!]*:\s*$/im;
// `x = …`, `dp[i] += …`: an assignment. Its text must be one the facts, the notes or the code have.
const OPERAND = String.raw`(?:-?[\w.]+|\[[^\]]*\]|\([^)]*\))`;
const ASSIGNMENT = new RegExp(String.raw`\b[a-zA-Z_][\w.]*(?:\[[^\]]*\])?\s*[+\-*/]?=(?!=)\s*${OPERAND}(?:\s*[+\-*/%]\s*${OPERAND})*`, 'g');
const BACKTICKS = /`([^`]+)`/g;

/** Numbers the way they appear in text: "20,000" → "20000", "-1" → "-1". */
function numbers(text: string): string[] {
  return (text.match(/-?\d[\d,]*(?:\.\d+)?/g) ?? []).map((n) => n.replace(/,/g, ''));
}

/** Everything the brain was shown that it may repeat: facts, notes, code, the candidate's words. */
interface Allowed {
  /** Whitespace-normalised text for literal checks. */
  text: string;
  numbers: Set<string>;
  codeLines: number;
  candidate: string;
}

function squashSpaces(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function allowedOf(input: In): Allowed {
  const { brief, notes, turn, recent, code } = input;
  const candidate = [turn.heard, turn.draft, ...recent.filter((t) => t.who === 'you').map((t) => t.text)].join(' \n ');
  const parts = [
    ...brief.facts, brief.fallback.say ?? '', brief.hint?.rung ?? '', brief.nextGoal ?? '', brief.lastLine ?? '', brief.pending?.line ?? '',
    brief.failing ? `${brief.failing.input} ${brief.failing.expected}` : '',
    notes.statement, ...notes.examples, ...notes.facts, ...notes.edgeCases.map((e) => e.label), notes.entry,
    code, candidate, ...recent.map((t) => t.text),
  ];
  const text = squashSpaces(parts.join(' \n '));
  const codeLines = code.replace(/\s+$/, '').split('\n').length;
  return { text, numbers: new Set(numbers(text)), codeLines, candidate };
}

/** Backticked text that is a line of their code or a fact, quoted exactly: allowed, and set aside. */
function withoutQuotes(say: string, allowed: Allowed): { rest: string; badQuote: boolean } {
  let badQuote = false;
  const rest = say.replace(BACKTICKS, (_whole, inner: string) => {
    const quoted = squashSpaces(inner);
    if (!allowed.text.includes(quoted) && /[=()[\]:+]/.test(quoted)) badQuote = true;
    return ' ';
  });
  return { rest, badQuote };
}

function writesCode(say: string, allowed: Allowed): boolean {
  if (CODE_FENCE.test(say)) return true;
  const { rest, badQuote } = withoutQuotes(say, allowed);
  if (badQuote) return true;
  if (CODE_STATEMENT.test(rest)) return true;
  for (const m of rest.matchAll(ASSIGNMENT)) {
    // "coins = [2], amount = 3" names an input the facts give: that is quoting, not writing code.
    const piece = squashSpaces(m[0]).replace(/[.\s]+$/, '');
    if (!allowed.text.includes(piece)) return true;
  }
  return false;
}

/** Technique names the candidate has not used (and no fact, hint or fallback line uses either). */
function newTechnique(say: string, input: In, allowed: Allowed): string | null {
  const { notes } = input;
  const names = [...TECHNIQUE_NAMES, ...notes.approaches.map((a) => a.name.toLowerCase())];
  const sayText = say.replace(BACKTICKS, ' ');
  const allowedSource = [allowed.candidate, input.code, ...input.brief.facts, input.brief.fallback.say ?? '', input.brief.hint?.rung ?? '', input.brief.nextGoal ?? ''].join(' ');
  const named = termsNamed(sayText, names, allowedSource);
  return named[0] ?? null;
}

function inventsNumber(say: string, allowed: Allowed): string | null {
  // Digits in a big-O ("O(n^2)") are notation, not a value.
  const rest = say.replace(BACKTICKS, ' ').replace(BIG_O, ' ');
  for (const n of numbers(rest)) {
    if (allowed.numbers.has(n) || allowed.numbers.has(n.replace(/^-/, ''))) continue;
    // A line of their code may be named even when no fact names it.
    const line = Number(n);
    if (Number.isInteger(line) && line >= 1 && line <= allowed.codeLines && new RegExp(String.raw`\blines? ${n}\b`, 'i').test(rest)) continue;
    return n;
  }
  return null;
}

function sentencesOf(say: string): string[] {
  // Quoted code and inputs ("coins = [2], amount = 3.") may hold dots; count outside them.
  const rest = say.replace(BACKTICKS, 'CODE').replace(/(\d)\.(\d)/g, '$1$2');
  return rest.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
}

/** The words a turn's answer to "what does your code return" means, normalised ("minus one" → "-1"). */
export function normaliseValue(value: string): string | null {
  const v = value.trim().replace(/^["'`]+|["'`.!]+$/g, '').trim();
  if (!v || /^(?:none|null|n\/a|unknown)$/i.test(v)) return null;
  const f = flat(v);
  const map: Record<string, string> = {
    'minus one': '-1', 'negative one': '-1', zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10',
  };
  return map[f] ?? v;
}

/** Quotes a long run of the hidden notes (an approach summary): that is reading the notes out. */
function readsNotes(say: string, input: In): boolean {
  const said = words(say);
  if (said.length < 8) return false;
  const grams = new Set<string>();
  for (let i = 0; i + 8 <= said.length; i += 1) grams.add(said.slice(i, i + 8).join(' '));
  return input.notes.approaches.some((a) => {
    const w = words(a.summary);
    for (let i = 0; i + 8 <= w.length; i += 1) if (grams.has(w.slice(i, i + 8).join(' '))) return true;
    return false;
  });
}

/**
 * Why `say` must not be spoken, or null. `answerValue` is the brain's own reading of the turn,
 * already normalised. The checks are ordered from the worst to the mildest.
 */
export function contentProblem(say: string, input: In, answerValue: string | null): string | null {
  const allowed = allowedOf(input);
  if (WRONG.test(say)) return 'says wrong';
  if (ROLE_CONFUSION.test(say)) return 'speaks as the candidate (I will add…)';
  if (writesCode(say, allowed)) return 'writes code';
  const technique = newTechnique(say, input, allowed);
  if (technique) return `names a technique first (${technique})`;
  if (readsNotes(say, input)) return 'reads the notes out';
  const failing = input.brief.failing;
  if (failing && (failing.crashed || answerValue !== normaliseValue(failing.expected)) && agrees(say)) {
    return 'agrees with an answer the facts contradict';
  }
  const invented = inventsNumber(say, allowed);
  if (invented !== null) return `uses a number that is not in the facts (${invented})`;
  if ((say.replace(BACKTICKS, ' ').match(/\?/g) ?? []).length > 1) return 'more than one question';
  if (sentencesOf(say).length > MAX_SAY_SENTENCES) return `more than ${MAX_SAY_SENTENCES} sentences`;
  if (words(say.replace(BACKTICKS, ' code ')).length > MAX_SAY_WORDS) return `more than ${MAX_SAY_WORDS} words`;
  return null;
}
