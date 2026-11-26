// The brain's CONTENT guards (docs/briefs/iter2/ai.md): what the interviewer's words may never do,
// whatever the policy decides afterwards. A guard that fires removes `say` and leaves a short
// `guardNote`; the policy then has no usable model words for the turn. Wave 12: only a HARD finding
// does that on the session's last attempt (`final`); a soft one leaves the words and the note. The policy's own guards
// (mustReply, maySpeak, hint cap, repeats, cooldowns) are not here.
//
// What the model may repeat is what it was shown. Wave 10: the cloud leg sees the safety-net line
// only when it is mandatory ("Facts you must include"), so a number or a technique that only that
// line holds is the cloud model's own invention otherwise; the device leg still sees it (YOUR LINE).

import type { TaskIO } from '@/contracts';
import { flat, TECHNIQUE_NAMES, techniqueAliases, termsNamed, words } from '../text';
import { comesNextOf, timeLeft } from './brainPrompt';
import { timeClaimProblem } from './timeClaim';
import type { BrainLeg } from './brainPrompt';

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
  /** The function's parameter names (the entry and their code): `heights = [1, 1]` names an input. */
  params: Set<string>;
}

function squashSpaces(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** The safety-net line, when this leg was shown it; else ''. */
export function shownNet(input: In, leg: BrainLeg): string {
  const say = input.brief.fallback.say ?? '';
  return leg === 'cloud' && !input.brief.mandatory ? '' : say;
}

/** BRIEF rows with values the model may repeat that are not facts: the clock, and (cloud) what comes next. */
function briefWords(input: In, leg: BrainLeg): string[] {
  return [timeLeft(input.brief.secLeft), leg === 'cloud' ? comesNextOf(input.brief) : ''];
}

function allowedOf(input: In, leg: BrainLeg): Allowed {
  const { brief, notes, turn, recent, code } = input;
  const candidate = [turn.heard, turn.draft, ...recent.filter((t) => t.who === 'you').map((t) => t.text)].join(' \n ');
  const parts = [
    ...brief.facts, shownNet(input, leg), ...briefWords(input, leg), brief.hint?.rung ?? '', brief.nextGoal ?? '', brief.lastLine ?? '', brief.pending?.line ?? '',
    brief.failing ? `${brief.failing.input} ${brief.failing.expected}` : '',
    notes.statement, ...notes.examples, ...notes.facts, ...notes.edgeCases.map((e) => e.label), notes.entry,
    code, candidate, ...recent.map((t) => t.text),
  ];
  const text = squashSpaces(parts.join(' \n '));
  const codeLines = code.replace(/\s+$/, '').split('\n').length;
  return { text, numbers: new Set(numbers(text)), codeLines, candidate, params: paramsOf(`${notes.entry}\n${code}`) };
}

function paramsOf(source: string): Set<string> {
  const out = new Set<string>();
  for (const m of source.matchAll(/\bdef\s+\w+\s*\(([^)]*)\)/g)) {
    for (const part of (m[1] ?? '').split(',')) {
      const name = /^\s*([A-Za-z_]\w*)/.exec(part)?.[1];
      if (name && name !== 'self') out.add(name);
    }
  }
  return out;
}

/** A Python literal: a number, a string, or a list or tuple of them (nested), True, False, None. */
function isLiteral(value: string): boolean {
  const json = value.trim().replace(/'/g, '"').replace(/\(/g, '[').replace(/\)/g, ']')
    .replace(/\bTrue\b/g, 'true').replace(/\bFalse\b/g, 'false').replace(/\bNone\b/g, 'null').replace(/,\s*\]/g, ']');
  try {
    const plain = (v: unknown): boolean => v === null || ['number', 'string', 'boolean'].includes(typeof v) || (Array.isArray(v) && v.every(plain));
    return plain(JSON.parse(json));
  } catch {
    return false;
  }
}

/**
 * A test input, not code (lead, retest 2 replay: "give me a test case" was answered twice with
 * `heights = [...]` and refused as writing code): literals, or `param = literal` for the function's
 * own parameters, separated by commas.
 */
function isInput(text: string, allowed: Allowed): boolean {
  const parts = text.trim().replace(/[.;]+$/, '').split(/,\s*(?=[A-Za-z_]\w*\s*=(?!=))/);
  return parts.every((part) => {
    const named = /^\s*([A-Za-z_]\w*)\s*=(?!=)\s*([\s\S]+)$/.exec(part);
    return named ? allowed.params.has(named[1] ?? '') && isLiteral(named[2] ?? '') : isLiteral(part);
  });
}

/** Backticked text that is a line of their code or a fact, quoted exactly: allowed, and set aside. */
function withoutQuotes(say: string, allowed: Allowed): { rest: string; badQuote: boolean } {
  let badQuote = false;
  const rest = say.replace(BACKTICKS, (_whole, inner: string) => {
    const quoted = squashSpaces(inner);
    if (!allowed.text.includes(quoted) && !isInput(quoted, allowed) && /[=()[\]:+]/.test(quoted)) badQuote = true;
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
    if (!allowed.text.includes(piece) && !isInput(piece, allowed)) return true;
  }
  return false;
}

/** Technique names the candidate has not used (and no fact, hint or shown safety-net line uses either). */
function newTechnique(say: string, input: In, allowed: Allowed, leg: BrainLeg): string | null {
  const { notes } = input;
  const names = [...TECHNIQUE_NAMES, ...notes.approaches.map((a) => a.name.toLowerCase())];
  const sayText = say.replace(BACKTICKS, ' ');
  const theirs = techniqueAliases(allowed.candidate, input.code);
  // Lead (retest 2 replay): a brute force they described ("go through the list twice", two loops in
  // their code) is the notes' brute-force approach by its name ("every pair of lines"); and a term
  // the interviewer already said in this conversation reveals nothing new when said again.
  const bruteNames = /\b(?:nested loop|brute force)\b/.test(theirs) ? notes.approaches.filter((a) => a.tier === 'brute').map((a) => a.name) : [];
  const saidBefore = input.recent.filter((t) => t.who === 'interviewer').map((t) => t.text);
  const allowedSource = [theirs, ...bruteNames, ...saidBefore, input.code, ...input.brief.facts, shownNet(input, leg), input.brief.hint?.rung ?? '', input.brief.nextGoal ?? ''].join(' ');
  // Stemming makes "tried" and "try" look like "trie": that name counts only when the word itself is there.
  const named = termsNamed(sayText, names, allowedSource).filter((term) => term !== 'trie' || /\btries?\b(?! to\b| every\b| each\b| all\b)/i.test(sayText.replace(/\b(?:it|that|this|which|code|loop|function|he|she|one)\s+tries\b/gi, ' ')));
  return named[0] ?? null;
}

function inventsNumber(say: string, allowed: Allowed): string | null {
  // Digits in a big-O ("O(n^2)") are notation, not a value.
  // A test input it offers ("try heights = [2, 3, 4]", "[1, 1]") is made up on purpose; what it
  // says the result is stays checked.
  const rest = say.replace(BACKTICKS, ' ').replace(BIG_O, ' ')
    .replace(/(?:\b[A-Za-z_]\w*\s*=\s*)?\[[-\d,.\s]*\]/g, (m) => (isInput(m, allowed) ? ' ' : m))
    .replace(/\b([A-Za-z_]\w*)\s*=\s*-?\d+\b/g, (m, name: string) => (allowed.params.has(name) ? ' ' : m));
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

// Seen on real models: the reply ran on into the JSON around it (`… parses.","intent":"answerCode"}`).
// Quoted code in backticks may hold any of these, so it is set aside first.
// Plain quoting ("fast", "slow" / Call it "memo": a table / coins = {1, 2, 5}) is speech, so only
// the reply's own keys, a tight `","`, a quoted value after a colon, or a brace that is unbalanced
// or touches a quote count as spill (wave 4 review m2).
const SCHEMA_KEY = String.raw`(?:intent|act|say|heard|answers|approach|time|space|edgeIds|answerValue|move)`;
const JSON_SPILL = new RegExp([
  '","',
  String.raw`"\s*:\s*["{[]`,
  String.raw`\b${SCHEMA_KEY}"\s*:\s*(?:["{[\d-]|true\b|false\b|null\b)`,
  String.raw`"\s*,\s*"${SCHEMA_KEY}\b`,
  String.raw`\{\s*"|"\s*\}`,
].join('|'));

function unbalancedBraces(text: string): boolean {
  let depth = 0;
  for (const ch of text) {
    if (ch === '{') depth += 1;
    else if (ch === '}' && --depth < 0) return true;
  }
  return depth !== 0;
}

/** True when `say` holds pieces of the JSON it was written in: bad output, not words to speak. */
export function swallowsJson(say: string): boolean {
  const rest = say.replace(BACKTICKS, ' ');
  return JSON_SPILL.test(rest) || unbalancedBraces(rest);
}

/** Sentences of `say`, split outside backticks and outside numbers ("2.5"); the text is kept as written. */
function splitSentences(say: string): string[] {
  const out: string[] = [];
  let start = 0;
  let inCode = false;
  for (let i = 0; i < say.length; i += 1) {
    const ch = say[i];
    if (ch === '`') inCode = !inCode;
    else if (!inCode && (ch === '.' || ch === '!' || ch === '?') && /\s/.test(say[i + 1] ?? '') && !(ch === '.' && /\d/.test(say[i - 1] ?? '') && /\d/.test(say[i + 1] ?? ''))) {
      out.push(say.slice(start, i + 1).trim());
      start = i + 1;
    }
  }
  const rest = say.slice(start).trim();
  if (rest) out.push(rest);
  return out;
}

/**
 * A plain answer ends where the fact ends: "The amount is at most 20,000. How would you approach
 * solving this?" keeps only the first sentence (the cloud model tacked a question on; the policy
 * decides what comes next). A `say` that is only a question is left as it is.
 */
export function dropTrailingQuestion(say: string): string {
  const sentences = splitSentences(say);
  if (sentences.length < 2 || !(sentences[sentences.length - 1] ?? '').endsWith('?')) return say;
  return sentences.slice(0, -1).join(' ');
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

const NOTE_GRAM = 8;

function grams(text: string): Set<string> {
  const w = words(text);
  const out = new Set<string>();
  for (let i = 0; i + NOTE_GRAM <= w.length; i += 1) out.add(w.slice(i, i + NOTE_GRAM).join(' '));
  return out;
}

/**
 * Quotes a long run of the hidden notes (an approach summary): that is reading the notes out. A run
 * that the allowed hint rung, the candidate's own words or a fact also holds is not (wave 12: a
 * hint that says what the allowed rung says, or names back the idea they described, is never
 * "reading the notes"; the key step rung and the optimal summary share whole phrases).
 */
function readsNotes(say: string, input: In): boolean {
  const said = grams(say);
  if (said.size === 0) return false;
  const shown = grams([input.brief.hint?.rung ?? '', input.turn.heard, input.turn.draft, ...input.recent.filter((t) => t.who === 'you').map((t) => t.text), ...input.brief.facts].join(' \n '));
  return input.notes.approaches.some((a) => [...grams(a.summary)].some((g) => said.has(g) && !shown.has(g)));
}

/**
 * A content finding. `hard`: the words are never spoken (writes code or the fix, reads the hidden
 * notes out or names a technique first, speaks as the candidate, agrees against the facts, swallowed
 * JSON). A soft finding removes the words too, except on the session's last attempt
 * (`input.final`): then the words stay and the finding is only written to `guardNote` (wave 12).
 */
export interface ContentFinding {
  note: string;
  hard: boolean;
}

export const JSON_NOTE = 'swallowed JSON (bad output)';

/**
 * What is wrong with `say`, or null. `answerValue` is the brain's own reading of the turn, already
 * normalised. `leg` is the prompt the words answer (what the model was shown). The hard checks come
 * first, then the soft ones from the worst to the mildest.
 */
export function contentFinding(say: string, input: In, answerValue: string | null, leg: BrainLeg = 'device'): ContentFinding | null {
  const hard = (note: string): ContentFinding => ({ note, hard: true });
  const soft = (note: string): ContentFinding => ({ note, hard: false });
  if (swallowsJson(say)) return hard(JSON_NOTE);
  const allowed = allowedOf(input, leg);
  if (ROLE_CONFUSION.test(say)) return hard('speaks as the candidate (I will add…)');
  if (writesCode(say, allowed)) return hard('writes code');
  const technique = newTechnique(say, input, allowed, leg);
  if (technique) return hard(`names a technique first (${technique})`);
  if (readsNotes(say, input)) return hard('reads the notes out');
  const failing = input.brief.failing;
  if (failing && (failing.crashed || answerValue !== normaliseValue(failing.expected)) && agrees(say)) {
    return hard('agrees with an answer the facts contradict');
  }
  if (WRONG.test(say)) return soft('says wrong');
  const clock = timeClaimProblem(say, input.brief.secLeft);
  if (clock) return soft(clock);
  const invented = inventsNumber(say, allowed);
  if (invented !== null) return soft(`uses a number that is not in the facts (${invented})`);
  if ((say.replace(BACKTICKS, ' ').match(/\?/g) ?? []).length > 1) return soft('more than one question');
  if (sentencesOf(say).length > MAX_SAY_SENTENCES) return soft(`more than ${MAX_SAY_SENTENCES} sentences`);
  if (words(say.replace(BACKTICKS, ' code ')).length > MAX_SAY_WORDS) return soft(`more than ${MAX_SAY_WORDS} words`);
  return null;
}

/** Why `say` must not be spoken (any finding, hard or soft), or null. */
export function contentProblem(say: string, input: In, answerValue: string | null, leg: BrainLeg = 'device'): string | null {
  return contentFinding(say, input, answerValue, leg)?.note ?? null;
}
