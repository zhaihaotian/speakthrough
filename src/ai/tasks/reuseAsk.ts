// "Can I use the same coin more than once?" is a question about the input, not about the idea:
// the statement says "with an unlimited supply of each value". Before wave 7 "can I use …" made it
// an approach question and it got the canned deflection (verify M3, lead decision 4). The answer
// comes from a bank fact about reuse or from the statement part that says so; a problem that says
// nothing about it is left to the approach gate.

import { asSentence, contentStems, flat, sentences, stem, words } from '../text';

// Asked on flat() text.
const REUSE_ASK = new RegExp([
  String.raw`\b(?:use|using|take|taking|pick|picking|choose|choosing|count|counting)\b(?: [a-z']+){0,4} (?:more than once|twice|again|multiple times|many times|several times|any number of times|over and over|repeatedly|as many times)\b`,
  String.raw`\bre ?us(?:e|ed|ing)\b`,
  String.raw`\bhow many times can (?:i|we|you)\b`,
  String.raw`\bhow many of each\b`,
  // "do I have unlimited coins"; "is the coin value unlimited" asks about size (see SIZE_ASK).
  String.raw`\b(?:unlimited|infinite|endless)\b`,
  // "can coins repeat"; "can the values repeat" asks about duplicates in the input instead.
  String.raw`\b(?:can|could|may|do|does|will) (?:the |a |an |each |every |my )?(?!values?\b|numbers?\b|elements?\b|characters?\b|letters?\b)[a-z]+ (?:be )?(?:repeat|repeated|reused|used again)\b`,
].join('|'));

// The words of the asking itself: what is left names the item ("coin", "word").
const ASKING = new Set((
  'use used using uses reuse reused reusing re same twice time times multiple many several limit limits cap repeat repeated '
  + 'repeatedly unlimited infinite endless take taking pick picking choose choosing count counting number can\'t cannot allow allowed '
  + 'allowing fine restriction maximum max one item items thing things'
).split(' ').map(stem));

// The code's own containers: "can I use the coins list again in the loop" asks about the code,
// so neither "list" nor the "coins" that names it is the input item.
const CONTAINER = new Set('list array loop table memo cache dp variable result map dict'.split(' ').map(stem));

// "is the coin value unlimited", "is the number of coins unlimited": a question about size.
const SIZE_ASK = /\b(?:value|values|size|length|amount|range|number of|count of|big|large|long)\b(?: [a-z']+){0,3} (?:unlimited|infinite|endless)\b/;
const BARE_UNLIMITED = /\b(?:unlimited|infinite|endless)\b/;

// A fact that says how often an item may be used: "You can use the same word again and again".
const REUSE_FACT = /\b(?:use|used|using|reuse|reused|pick|picked|take|taken|choose|chosen)\b[^.]*\b(?:same|again|twice|more than once|as many|unlimited|any number)\b|\bunlimited\b/;
// After the item word, words that say it comes again: "the same word again", "the same pair … more than once".
const AGAIN_AFTER = /^(?: [a-z']+){0,6} (?:again|twice|more than once|as many times|any number of times|over and over|repeatedly)\b/;
// A statement part that says so: "with an unlimited supply of each value", "as many of each as you like".
const REUSE_SOURCE = /\bunlimited\b|\bas many (?:[a-z]+ ){0,3}as (?:you|they|we) (?:like|want|need)\b|\bany number of times\b|\binfinite (?:supply|number)\b/;
const SUPPLY = /\bwith an? unlimited supply of ([^,.;]+)/i;

/** True when the question asks whether an input item may be used more than once. */
export function asksReuse(question: string): boolean {
  const q = flat(question);
  if (!REUSE_ASK.test(q)) return false;
  // Only "unlimited" made it a reuse ask, and it follows a size word: a size question.
  return !(SIZE_ASK.test(q) && !REUSE_ASK.test(q.replace(BARE_UNLIMITED, ' ')));
}

function itemStems(question: string): string[] {
  const ws = words(question).map(stem);
  const container = new Set(ws.filter((w, i) => CONTAINER.has(w) || CONTAINER.has(ws[i + 1] ?? '')));
  return contentStems(question).filter((w) => !ASKING.has(w) && !container.has(w));
}

/** True when the source talks about the item the question names, not about a table or a technique. */
function aboutItem(source: string, items: readonly string[]): boolean {
  const said = new Set(contentStems(source));
  return items.some((w) => said.has(w));
}

/**
 * True when the fact says the named item itself may (or may not) come again: "the same <item>",
 * "<item> … more than once", "unlimited supply of <item>". "You can take several courses at the
 * same time" names a course and says "same", but about time, so it is not one (wave 7 review M-a).
 */
function saysReuseOf(fact: string, items: readonly string[]): boolean {
  const ws = words(fact);
  const wanted = new Set(items);
  return ws.some((w, i) => {
    if (!wanted.has(stem(w))) return false;
    const before = ws.slice(Math.max(0, i - 4), i);
    if (before.includes('same') && ws[i - 1] !== 'time') return true;
    if (before.some((b) => b === 'unlimited' || b === 'infinite')) return true;
    return AGAIN_AFTER.test(' ' + ws.slice(i + 1).join(' '));
  });
}

/**
 * The answer to a question about reusing an input item, from a bank fact or from the statement,
 * or null when neither says it (or the question names something the input does not contain).
 */
export function reuseAnswer(question: string, statement: string, facts: readonly string[]): string | null {
  if (!asksReuse(question)) return null;
  const items = itemStems(question);
  if (items.length === 0) return null;
  const fact = facts.find((f) => REUSE_FACT.test(flat(f)) && saysReuseOf(f, items));
  if (fact) return asSentence(fact);
  const part = sentences(statement).find((s) => REUSE_SOURCE.test(flat(s)) && aboutItem(s, items));
  if (!part) return null;
  const supply = SUPPLY.exec(part)?.[1];
  // "…, with an unlimited supply of each value." Said on its own, the clause also needs the
  // permission it implies, in plain words.
  if (supply) return `There is an unlimited supply of ${supply.replace(/`/g, '').trim()}, so you can use each one as many times as you like.`;
  return asSentence(part.replace(/`/g, ''));
}
