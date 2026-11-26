// interviewerTurn: the brain. One call per closed candidate turn, on the cloud (hybrid) or on the
// device (private, or after a switch), with the same prompt and schema. parse() reads the JSON,
// repairs what it safely can, and runs the content guards (brainGuard.ts). The policy supervises
// the result; this file never decides what the interview does next.

import { BRAIN_INTENTS, UTTERANCE_CATEGORIES } from '@/contracts';
import type { ApproachMatch, BrainIntent, BrainVerdict, PendingAsk, TaskIO, UtteranceCategory } from '@/contracts';
import { extractComplexity } from '../complexity';
import { BadOutputError, enumValue, extractObject, list, looseText, textList } from '../json';
import { words } from '../text';
import { brainFewShot } from './brainFewShot';
import { JSON_NOTE, contentFinding, dropTrailingQuestion, normaliseValue, swallowsJson } from './brainGuard';
import { BRAIN_SYSTEM, DEVICE_SYSTEM, NO_INTENT, brainSchema, cloudPrompt, deviceSchema, deviceTurnPrompt, notesText } from './brainPrompt';
import type { BrainLeg } from './brainPrompt';
import { classifyUtterance } from './classifyUtterance';
import { GOOD_QUESTION } from './answerClarification';

type In = TaskIO['interviewerTurn']['in'];

/** More than this share of the heard words changed: the model rewrote the turn, not repaired it. */
export const HEARD_MAX_CHANGE = 0.4;

/** Word-level edit distance (insertions, deletions, substitutions). */
function wordDistance(a: readonly string[], b: readonly string[]): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const cur = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur.push(Math.min((prev[j] ?? 0) + 1, (cur[j - 1] ?? 0) + 1, (prev[j - 1] ?? 0) + cost));
    }
    prev = cur;
  }
  return prev[b.length] ?? 0;
}

/** Share of the given turn's words the model changed (0 = same words). */
export function heardChange(modelHeard: string, given: string): number {
  const a = words(modelHeard);
  const b = words(given);
  if (b.length === 0) return a.length === 0 ? 0 : 1;
  return wordDistance(a, b) / b.length;
}

/** Pending asks the layer-1 classifier knows, for the fallback labels. */
function pendingOf(input: In): PendingAsk | null {
  return input.brief.pending?.ask ?? null;
}

/**
 * The model's labels, or layer 1's where it gave none it could stand on. The brain may return the
 * v0.3 categories; anything else unknown falls back to the rule (recorded outputs of the measured
 * prompt carried only heard/act/say).
 */
function labels(raw: Record<string, unknown>, input: In, heard: string): { kind: UtteranceCategory; also: UtteranceCategory[]; time: string | null; space: string | null } {
  const rule = classifyUtterance.rule?.({ utterance: heard, recent: input.recent.slice(-4), pending: pendingOf(input), coding: input.code.trim().length > 0, edgeCases: [] });
  let kind: UtteranceCategory;
  try {
    kind = enumValue(raw.kind, UTTERANCE_CATEGORIES, 'kind');
  } catch {
    kind = rule?.category ?? 'thinking';
  }
  const also = [...new Set(list(raw.also).filter((c): c is UtteranceCategory => UTTERANCE_CATEGORIES.includes(c as UtteranceCategory)))].filter((c) => c !== kind);
  return { kind, also, time: bigO(raw.time), space: bigO(raw.space) };
}

function bigO(value: unknown): string | null {
  const v = looseText(value);
  if (!v || /^(?:none|null|n\/a|unknown)$/i.test(v)) return null;
  // The same canonical form the layer-1 classifier writes ("O(n log n)").
  return extractComplexity(`time ${v}`).time ?? (/^O\(.+\)$/i.test(v) ? v : null);
}

function approachOf(raw: Record<string, unknown>, input: In, kind: UtteranceCategory, also: readonly UtteranceCategory[]): ApproachMatch | null {
  // The device leg's key is `approach` (brainPrompt.ts DEVICE_KEYS).
  const id = looseText(raw.approachId ?? raw.approach);
  const matched = input.notes.approaches.find((a) => a.id.toLowerCase() === id.toLowerCase());
  // The quality follows from the matched approach's tier, never from the model's word for it.
  if (matched) return { id: matched.id, quality: matched.tier };
  if (kind !== 'approach' && !also.includes('approach')) return null;
  const quality = looseText(raw.approachQuality).toLowerCase();
  return { id: null, quality: quality === 'wrong' ? 'wrong' : 'unclear' };
}

function lineRefsOf(value: unknown): number[] {
  const out: number[] = [];
  for (const item of list(value)) {
    const n = typeof item === 'string' ? Number(item.trim()) : item;
    if (typeof n === 'number' && Number.isInteger(n) && n > 0 && !out.includes(n)) out.push(n);
  }
  return out;
}

function intentOf(value: unknown): BrainIntent | null {
  const v = looseText(value);
  if (!v || v.toLowerCase() === NO_INTENT) return null;
  return BRAIN_INTENTS.find((i) => i.toLowerCase() === v.toLowerCase()) ?? null;
}

/** The repaired turn: the model's, unless it rewrote more than 40 % of the words it was given. */
function heardOf(raw: Record<string, unknown>, input: In): string {
  const given = input.turn.heard.trim();
  const model = looseText(raw.heard);
  if (!model || input.turn.typed) return given;
  // The draft of Mandarin speech is noise; its English meaning is what the model was given.
  if (input.turn.lang !== 'en') return model;
  return heardChange(model, given) > HEARD_MAX_CHANGE ? given : model;
}

function capitalised(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Kinds of turn whose plain answer gets no question back (prompt cases 1 and 3: a question about
 * the problem or about the interview itself).
 */
const PLAIN_ASKS: readonly UtteranceCategory[] = ['question', 'timeAsk', 'smallTalk'];

/**
 * The safety-net move is `answer` (layer 1 reads a question about the problem) and the model's own
 * labels agree: a question, not an answer to the open question, nothing else in the turn. Then a
 * trailing question is dropped (the prompt says "no question back"). Wave 10: the model does not
 * see the move any more, so when it read the turn as something else (an idea, a check of an idea,
 * an answer to the open question) its step toward the next goal stays.
 */
function plainAnswer(input: In, kind: UtteranceCategory, also: readonly UtteranceCategory[], answersPending: boolean): boolean {
  if (input.brief.fallback.move !== 'answer' || answersPending) return false;
  return PLAIN_ASKS.includes(kind) && also.every((c) => PLAIN_ASKS.includes(c));
}

/**
 * Lead (retest 2 replay, 2026-11-26): the cloud model wrote "$O(n^2)$". The line is a caption and
 * a voice line, never rendered math: the TeX delimiters go, the notation inside stays ("O(n^2)",
 * which the voice reads as "O of n squared").
 */
export function plainMath(text: string): string {
  return text
    .replace(/\$\$([^$\n]{1,60}?)\$\$/g, '$1')
    // Pandoc's rule, so prices stay: no space inside the dollars, no digit right after the closing one.
    .replace(/\$(?!\s)([^$\n]{1,60}?)(?<!\s)\$(?!\d)/g, '$1')
    .replace(/\\\(([^\n]{1,60}?)\\\)/g, '$1')
    .replace(/\^\{([^{}\n]{1,8})\}/g, '^$1')
    .replace(/\\(?:log|cdot|times)\b/g, (m) => ({ '\\log': 'log', '\\cdot': '*', '\\times': '*' })[m] ?? m);
}

/**
 * The sentences before the first one that writes code, when they are a reply of their own (at
 * least four words, no finding of their own); null otherwise, and the whole reply is refused. What
 * follows the fix ("Then run it.", "Does it still crash?") is about the fix, so it goes too.
 */
function withoutCodeSentences(say: string, input: In, answerValue: string | null, leg: BrainLeg): string | null {
  const sentences = say.match(/[^.!?]+(?:[.!?]+(?=\s|$)|$)/g)?.map((x) => x.trim()).filter(Boolean) ?? [];
  const first = sentences.findIndex((x) => contentFinding(x, input, answerValue, leg)?.note === 'writes code');
  if (first <= 0) return null;
  const text = sentences.slice(0, first).join(' ');
  if (words(text).length < 4 || contentFinding(text, input, answerValue, leg) !== null) return null;
  return text;
}

/** `leg`: which prompt the words answer ('cloud' never saw a non-mandatory safety-net line). */
export function parseBrain(rawText: string, input: In, leg: BrainLeg = 'device'): BrainVerdict {
  const raw = extractObject(rawText);
  // The device leg writes no `act`: a reply is a `say` with words in it.
  const act = raw.act === undefined && typeof raw.say === 'string'
    ? (raw.say.trim() ? 'reply' : 'silent')
    : enumValue(raw.act, ['silent', 'reply'] as const, 'act');
  const heard = heardOf(raw, input);
  const { kind, also, time, space } = labels(raw, input, heard);
  const edgeIds = textList(raw.edgeIds).filter((id, i, all) => input.notes.edgeCases.some((e) => e.id === id) && all.indexOf(id) === i);
  const answerValue = normaliseValue(looseText(raw.answerValue));
  // "Good question." is removed everywhere (decisions.md); what follows it is the reply.
  const written = capitalised(plainMath(looseText(raw.say)).replace(GOOD_QUESTION, '').trim());
  // JSON pieces are checked on the words as written, before anything is cut from them.
  const spilled = swallowsJson(written);
  const answersPending = input.brief.pending !== null && (raw.answersPending === true || raw.answers === true);
  const sayText = plainAnswer(input, kind, also, answersPending) && !spilled ? dropTrailingQuestion(written) : written;
  const replying = act === 'reply' && sayText.length > 0;
  const verdict: BrainVerdict = {
    heard,
    kind,
    also,
    answersPending,
    approach: approachOf(raw, input, kind, also),
    time,
    space,
    edgeIds,
    answerValue,
    lineRefs: lineRefsOf(raw.lineRefs),
    act: replying ? 'reply' : 'silent',
    say: replying ? sayText : null,
    intent: replying ? intentOf(raw.intent) : null,
    guardNote: null,
  };
  if (verdict.say !== null) {
    const finding = spilled ? { note: JSON_NOTE, hard: true } : contentFinding(verdict.say, input, answerValue, leg);
    // Wave 12: on the last attempt a soft finding keeps the words (the note says what it was).
    if (finding && !finding.hard && input.final === true) return { ...verdict, guardNote: finding.note };
    // Lead (retest 2 replay): "Line 6 … but lines 7 and 9 still count closer pairs. Use `while …`."
    // Only the sentence with the fix goes; the judgement before it is said.
    const kept = finding?.note === 'writes code' ? withoutCodeSentences(verdict.say, input, answerValue, leg) : null;
    if (kept !== null) return { ...verdict, say: kept, guardNote: 'writes code (that sentence cut)' };
    if (finding) return { ...verdict, say: null, guardNote: finding.note };
  }
  return verdict;
}

export interface BrainSpec {
  name: 'interviewerTurn';
  system: string;
  /** The device leg's own system prompt and schema (a narrower job: see brainPrompt.ts). */
  deviceSystem: string;
  deviceSchemaFor: typeof deviceSchema;
  schema: typeof BRAIN_SCHEMA;
  schemaFor: typeof brainSchema;
  notesText: typeof notesText;
  /** The cloud leg's whole prompt (notes + turn). */
  buildPrompt(input: In): string;
  /** The device leg's per-turn prompt (its base session holds the notes and the practice turns). */
  turnPrompt(input: In): string;
  fewShot(): LanguageModelMessage[];
  /** `leg` (default 'device'): the prompt the raw text answers, for the content guards. */
  parse(raw: string, input: In, leg?: BrainLeg): BrainVerdict;
}

/** The generic schema (no problem): what the hygiene tests check. Calls use brainSchema(notes). */
const BRAIN_SCHEMA = brainSchema(null);

export const interviewerTurn: BrainSpec = {
  name: 'interviewerTurn',
  system: BRAIN_SYSTEM,
  deviceSystem: DEVICE_SYSTEM,
  deviceSchemaFor: deviceSchema,
  schema: BRAIN_SCHEMA,
  schemaFor: brainSchema,
  notesText,
  buildPrompt: cloudPrompt,
  turnPrompt: deviceTurnPrompt,
  fewShot: brainFewShot,
  parse(raw, input, leg = 'device') {
    try {
      return parseBrain(raw, input, leg);
    } catch (err) {
      if (err instanceof BadOutputError) throw err;
      throw new BadOutputError(err instanceof Error ? err.message : String(err));
    }
  },
};
