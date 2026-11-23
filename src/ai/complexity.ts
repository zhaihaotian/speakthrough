// Finds the time and space complexity a candidate stated, in written ("O(n log n)") or spoken
// ("O of n squared", "linear time") form, and returns them in the canonical form of
// @/shared/bigO. Deterministic on purpose: the on-device model is not trusted with notation.

import type { PendingAsk } from '@/contracts';
import { normalizeBigO } from '@/shared/bigO';

const MENTION = new RegExp(
  [
    String.raw`\b(?:big[\s-]*)?(?:o|oh)\s*\(`,                       // O(
    String.raw`\b(?:big[\s-]*)?(?:o|oh)\s+of\s+`,                    // O of
    String.raw`\border\s+(?:of\s+)?(?=(?:n|m|k|log|one|1)\b)`,       // order n
    String.raw`\b(?:constant|logarithmic|linearithmic|linear|quadratic|cubic|exponential|factorial)\b`,
    String.raw`\b(?:n\s+squared|n\s+cubed|n\s+log\s+n|log\s+n)\b`,   // bare "n squared"
  ].join('|'),
  'gi',
);

// Words that can follow a spoken "O of": everything else ends the expression.
const SPOKEN_TOKEN = /^(?:[nmkvehwld](?:\^\d+)?|\d+|one|two|log|squared|cubed|times|plus|\*|\+)$/;
const SPOKEN_NUMBER: Record<string, string> = { one: '1', two: '2' };

const TIME_AFTER = /^[\s,)]*(?:in\s+)?(?:time|runtime|run\s*time)\b/i;
const SPACE_AFTER = /^[\s,)]*(?:in\s+)?(?:(?:extra|additional|auxiliary)\s+)?(?:space|memory)\b/i;
const STORAGE_AFTER = /^[\s,)]*for\s+(?:the\s+|a\s+|an\s+|my\s+)?(?:hash\s*)?(?:map|set|dict|dictionary|table|array|list|stack|queue|heap|counter|counts?)\b/i;
const TIME_WORD = /\b(?:time|runtime|run\s*time)\b/gi;
const SPACE_WORD = /\b(?:space|memory)\b/gi;
// "it's linear", "runs in linear": the word alone is a complexity. "… is constant" is one only when
// time, space or complexity was named just before ("the space is constant", not "the size is constant").
const WORD_LEAD = /(?:\bit'?s|\bthat'?s|\bthis is|\bit is|\bthat is|\bruns in|\bstill)\s+$/i;
const WORD_SUBJECT = /\b(?:time|runtime|space|memory|complexity)\b[^.?!]{0,24}(?:\bis|\bbe|'s|\bstays|\bremains)\s+$/i;

type Role = 'time' | 'space' | null;

interface Mention {
  value: string;
  role: Role;
}

function lastIndexOf(re: RegExp, text: string): number {
  let last = -1;
  re.lastIndex = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) last = m.index;
  return last;
}

function roleOf(before: string, after: string): Role {
  if (TIME_AFTER.test(after)) return 'time';
  if (SPACE_AFTER.test(after) || STORAGE_AFTER.test(after)) return 'space';
  const t = lastIndexOf(TIME_WORD, before);
  const s = lastIndexOf(SPACE_WORD, before);
  if (t < 0 && s < 0) return null;
  return t > s ? 'time' : 'space';
}

/** Reads a parenthesised expression starting right after "O(". Returns [canonical, endIndex]. */
function readParen(text: string, from: number): [string | null, number] {
  let depth = 1;
  for (let i = from; i < Math.min(text.length, from + 32); i += 1) {
    const ch = text[i];
    if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (depth === 0) return [normalizeBigO(`o(${text.slice(from, i)})`), i + 1];
    }
  }
  return readSpoken(text, from);
}

/** Reads the words after "O of": stops at the first word that cannot be part of the expression. */
function readSpoken(text: string, from: number): [string | null, number] {
  const rest = text.slice(from);
  const parts: string[] = [];
  let consumed = 0;
  for (const m of rest.matchAll(/\s*([a-z0-9^*+]+)/gi)) {
    if (m.index !== consumed) break;
    const token = (m[1] ?? '').toLowerCase();
    if (!SPOKEN_TOKEN.test(token)) break;
    parts.push(SPOKEN_NUMBER[token] ?? token);
    consumed = m.index + m[0].length;
  }
  // "log" needs its argument and an operator needs a right-hand side.
  while (parts.length && /^(?:log|times|plus|\*|\+)$/.test(parts[parts.length - 1] ?? '')) parts.pop();
  if (parts.length === 0) return [null, from];
  return [normalizeBigO(`o(${parts.join(' ')})`), from + consumed];
}

function findMentions(text: string): Mention[] {
  const found: Mention[] = [];
  let prevEnd = 0;
  MENTION.lastIndex = 0;
  for (let m = MENTION.exec(text); m; m = MENTION.exec(text)) {
    const head = m[0].toLowerCase();
    const start = m.index;
    let value: string | null;
    let end: number;
    if (head.endsWith('(')) [value, end] = readParen(text, start + m[0].length);
    else if (/\bof\s+$/.test(head) || head.startsWith('order')) [value, end] = readSpoken(text, start + m[0].length);
    else if (/^(?:n\s|log)/.test(head)) { value = normalizeBigO(`o(${head})`); end = start + m[0].length; }
    else {
      // A word like "linear" counts only next to time/space/complexity, or after "it's".
      end = start + m[0].length;
      const after = text.slice(end, end + 30);
      const lead = text.slice(Math.max(0, start - 48), start);
      const near = /^\s+(?:(?:in|extra|additional|auxiliary|run)\s+)?(?:time|runtime|space|memory|complexity)\b/i.test(after)
        || WORD_LEAD.test(lead) || WORD_SUBJECT.test(lead);
      value = near ? normalizeBigO(head) : null;
    }
    if (value) {
      const before = text.slice(prevEnd, start).slice(-60);
      MENTION.lastIndex = end;
      const next = MENTION.exec(text);
      const after = text.slice(end, next ? next.index : end + 40);
      found.push({ value, role: roleOf(before, after) });
      prevEnd = end;
    }
    MENTION.lastIndex = Math.max(end, start + 1);
  }
  return found;
}

export interface StatedComplexity {
  time: string | null;
  space: string | null;
}

/**
 * The complexities stated in an utterance. A value with no "time" or "space" near it is taken as
 * time, unless the interviewer just asked for the space complexity.
 */
export function extractComplexity(utterance: string, pending: PendingAsk | null = null): StatedComplexity {
  const text = utterance.replace(/[‘’]/g, "'");
  const out: StatedComplexity = { time: null, space: null };
  const unlabelled: string[] = [];
  for (const mention of findMentions(text)) {
    if (mention.role === 'time') out.time ??= mention.value;
    else if (mention.role === 'space') out.space ??= mention.value;
    else unlabelled.push(mention.value);
  }
  const first: keyof StatedComplexity = pending === 'spaceComplexity' ? 'space' : 'time';
  const second: keyof StatedComplexity = first === 'time' ? 'space' : 'time';
  const [a, b] = unlabelled;
  if (a !== undefined) {
    if (out[first] === null) out[first] = a;
    // A second bare value is the other one only when both were asked for; otherwise it is usually
    // a comparison ("the brute force was O(n^2)") and guessing would tick the wrong box.
    else if (out[second] === null && unlabelled.length === 1 && pending === 'complexity') out[second] = a;
  }
  if (b !== undefined && out[second] === null && (pending === 'complexity' || pending === 'confirmComplexity')) out[second] = b;
  return out;
}
