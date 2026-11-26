// The quiet side of the room: English phrasing tips, and "how to say it" help (hold-key Chinese,
// typed Chinese, or "how do you say …"). Nothing in this file talks to the policy. Wave 12 (S4):
// howToSay is cloud-first with Gemini Nano as the fallback (a SPOKEN_TEXT_TASKS task: the text,
// never audio); the AI client picks the engine.

import type { AiSource, CoachTip, TranscriptLine, UtteranceCategory, ZhHold } from '@/contracts';
import { buildVocabulary } from './codeFacts';
import type { SessionCore } from './core';
import { messageOf, str } from './types';
import type { Voice } from './voice';

const MIN_WORDS = 4;
/** A "You said …" longer than this is a speech, not a phrase to learn from. */
export const MAX_SAID_WORDS = 12;
/** Phrasing checks waiting for the on-device model; older ones are dropped, the interviewer comes first. */
const MAX_BACKLOG = 4;
const MAX_ALTS = 3;
// The help key is held for a sentence. If its release never arrives (the window lost focus while
// it was down), the microphone must not stay with the Chinese recogniser for the rest of the interview.
const ZH_MAX_HOLD_MS = 30_000;
const CJK = /[㐀-鿿豈-﫿]/;
const HOW_TO_SAY = /\bhow\s+(?:do|would|can|could|should)\s+(?:you|i|we|one)\s+(?:say|put|phrase|express)\b/i;

/** What the classifier took a line as: only explanations are worth a phrasing tip. */
export interface TakenAs {
  category: UtteranceCategory;
  also: UtteranceCategory[];
}

export interface Coach {
  /** A candidate line was classified: maybe suggest a better way to say it. Never blocks. */
  consider(line: TranscriptLine, taken: TakenAs): void;
  /** An utterance that asks "how do you say …" in English. */
  explain(question: string): Promise<void>;
  zhBegin(): void;
  zhEnd(): Promise<void>;
  /** v0.3 key up: stops the Chinese recogniser and hands back the hold with its audio (no card here). */
  zhEndHold(): Promise<{ hold: ZhHold | null; failure: string | null }>;
  zhText(text: string): Promise<void>;
  /** The card that goes with a check-in after a long silence. */
  silenceTip(seconds: number): void;
  /** Stops Chinese help if the key is still held (finish, dispose). */
  shutdown(): void;
}

export function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

/** True when at least half of the text (spaces aside) is Chinese. */
export function isMostlyChinese(text: string): boolean {
  const chars = [...text.replace(/\s/g, '')];
  if (chars.length === 0) return false;
  return chars.filter((ch) => CJK.test(ch)).length * 2 >= chars.length;
}

/** Lines in which the candidate explains something: the only ones the coach comments on. */
const EXPLAINING: ReadonlySet<UtteranceCategory> = new Set<UtteranceCategory>([
  'approach', 'complexity', 'edgeCase', 'tracing', 'thinking', 'answer',
]);
/** Things said to the interviewer or the coach to get something: never material for a tip. */
const REQUESTS: ReadonlySet<UtteranceCategory> = new Set<UtteranceCategory>([
  'question', 'repeat', 'slower', 'timeAsk', 'howToSay',
]);
const QUESTION_OPENING = /^(?:(?:so|and|but|um+|uh+|okay|ok|sorry|wait)[\s,]+)*(?:can|could|should|shall|would|will|do|does|did|is|are|am|was|were|may|might|what|how|why|when|where|which|who)\b/i;

function looksLikeQuestion(text: string): boolean {
  const t = text.trim();
  return /\?["')\]]?$/.test(t) || QUESTION_OPENING.test(t);
}

/**
 * Whether a line is the candidate explaining something (an approach, a complexity, a case, a
 * trace, thinking aloud, an answer), as opposed to a question, a request, or a few words in passing.
 */
export function explainsSomething(text: string, taken: TakenAs): boolean {
  if (REQUESTS.has(taken.category)) return false;
  if (EXPLAINING.has(taken.category)) return true;
  // The classifier could not tell: leave anything shaped like a question alone.
  if (taken.category === 'unsure') return !looksLikeQuestion(text);
  // "…so that's O(n). I'm done.": the announcement comes with an explanation.
  return taken.also.some((c) => EXPLAINING.has(c));
}

function wordsOf(text: string): string[] {
  const found = text.toLowerCase().replace(/[‘’]/g, "'").match(/[\p{L}\p{N}]+(?:'[\p{L}]+)*/gu);
  return found ?? [];
}

function indexOfRun(haystack: string[], needle: string[]): number {
  for (let i = 0; i + needle.length <= haystack.length; i += 1) {
    if (needle.every((word, j) => haystack[i + j] === word)) return i;
  }
  return -1;
}

/**
 * Whether a "You said … → Try …" pair is worth the candidate's attention. `said` must be a short
 * phrase they really said: found in the utterance, at most MAX_SAID_WORDS words, not the whole
 * utterance, not running across the end of a sentence. `better` must change more than
 * punctuation or capitals. No tip is better than a weak tip.
 */
export function usableTip(utterance: string, said: string, better: string): boolean {
  const saidWords = wordsOf(said);
  const allWords = wordsOf(utterance);
  if (saidWords.length === 0 || saidWords.length > MAX_SAID_WORDS) return false;
  if (indexOfRun(allWords, saidWords) < 0) return false;
  if (saidWords.length >= allWords.length) return false;
  // "Can the string be empty? And is": the tail of one sentence glued to the head of the next.
  if (/[.?!]["')\]]?\s+\S/.test(said.trim())) return false;
  const betterWords = wordsOf(better);
  return betterWords.length > 0 && betterWords.join(' ') !== saidWords.join(' ');
}

/** "How do you say left edge in English?" → "left edge". Falls back to the whole text. */
export function phraseAskedFor(text: string): string {
  const match = HOW_TO_SAY.exec(text);
  if (!match) return text.trim();
  const rest = text.slice(match.index + match[0].length)
    .replace(/\bin\s+(?:proper\s+|natural\s+)?english\b/gi, '')
    .replace(/^[\s:,"'“”‘’]+|[\s?.!,"'“”‘’]+$/g, '')
    .replace(/^(?:that|this)\s+/i, '');
  return rest === '' ? text.trim() : rest;
}

export function createCoach(core: SessionCore, voice: Voice): Coach {
  const { deps, memory, store, timers } = core;
  let tipSeq = 0;
  let lastShownAt: number | null = null;
  let polishing = false;
  const backlog: TranscriptLine[] = [];

  let zhHeld = false;
  let zhEnding = false;
  let zhStarted: Promise<string | null> = Promise.resolve(null);
  let cancelZhLimit: (() => void) | null = null;

  function addTip(init: Omit<CoachTip, 'id'>, opts: { throttled: boolean }): void {
    tipSeq += 1;
    const tip: CoachTip = { id: `t${tipSeq}`, ...init };
    // Every tip is kept for the report; the throttle only decides what shows up live.
    memory.tips.push(tip);
    if (opts.throttled) {
      const gapMs = deps.routing().english.minShowIntervalSec * 1000;
      const now = timers.now();
      if (lastShownAt !== null && now - lastShownAt < gapMs) return;
      lastShownAt = now;
    }
    store.update((view) => ({ ...view, tips: [...view.tips, tip] }));
  }

  async function polish(line: TranscriptLine): Promise<void> {
    const result = await core.ask('polishEnglish', { utterance: line.text });
    if (!result || !core.live()) return;
    const said = str(result.value?.said);
    const better = str(result.value?.better);
    // A weak tip is dropped altogether: it is not shown and it does not go into the report.
    if (!usableTip(line.text, said, better)) return;
    addTip({
      t: line.t, kind: 'tip', said, zh: null, better, alts: [],
      why: str(result.value?.why) || null, source: result.source,
    }, { throttled: true });
  }

  // One phrasing check at a time: the on-device model is shared with the interviewer's own
  // tasks, and a burst of tips must not slow down its replies.
  function pump(): void {
    if (polishing) return;
    const line = backlog.shift();
    if (!line) return;
    polishing = true;
    polish(line)
      .catch((err: unknown) => { console.warn('[session] phrasing tip failed', err); })
      .finally(() => {
        polishing = false;
        if (core.live()) pump();
        else backlog.length = 0;
      });
  }

  function consider(line: TranscriptLine, taken: TakenAs): void {
    if (!core.live() || !deps.routing().english.enabled) return;
    if (wordCount(line.text) < MIN_WORDS || HOW_TO_SAY.test(line.text)) return;
    if (!explainsSomething(line.text, taken)) return;
    backlog.push(line);
    if (backlog.length > MAX_BACKLOG) backlog.shift();
    pump();
  }

  function fail(err: unknown): void {
    if (!core.live()) return;
    core.addLine({ who: 'system', text: `English help is not available: ${messageOf(err)}` });
  }

  /** `english` must already be English: the on-device model does not take Chinese. */
  async function howTo(args: { english: string; zh: string | null; said: string | null }): Promise<void> {
    const english = args.english.trim();
    if (english === '' || !core.live()) return;
    let better = english;
    let alts: string[] = [];
    let source: AiSource = 'rule';
    let zh = args.zh;
    const done = core.thinking();
    try {
      // Wave 12, S4 (lead): howToSay is cloud-first with Gemini Nano as the fallback (SPOKEN_TEXT_TASKS,
      // PREFER_IN_CLOUD); the AI client picks the engine. The problem's title and vocabulary resolve
      // sound-alike words; `zh` only when the text holds Chinese.
      const chinese = args.zh !== null && CJK.test(args.zh);
      const vocabulary = buildVocabulary(store.get().problem, store.get().code);
      const result = await core.ask('howToSay', {
        english, recent: core.recent(), problemTitle: deps.problem.title,
        ...(vocabulary.length > 0 ? { vocabulary } : {}),
        ...(chinese ? { zh: args.zh ?? '' } : {}),
      });
      if (result?.source === 'cloud' && core.alive()) {
        core.privacy('cloud', 'English help', 'the text you asked about, and the problem title');
      }
      const say = str(result?.value?.say);
      if (result && say !== '') {
        better = say;
        source = result.source;
        const meant = chinese ? str(result.value.meant) : '';
        if (meant !== '') zh = meant;
        const given: unknown = result.value.alts;
        alts = (Array.isArray(given) ? given : []).map(str)
          .filter((a, i, list) => a !== '' && a !== say && list.indexOf(a) === i)
          .slice(0, MAX_ALTS);
      }
    } finally {
      done();
    }
    if (!core.live()) return;
    // Asked for by the candidate, so it shows at once: the 15-second throttle is for unasked tips.
    addTip({ t: core.nowSec(), kind: 'howto', said: args.said, zh, better, alts, why: null, source },
      { throttled: false });
  }

  async function translate(zhText: string): Promise<string | null> {
    try {
      const english = (await deps.zh.translate(zhText)).trim();
      if (english === '' || CJK.test(english)) throw new Error('the translation did not come back in English');
      return english;
    } catch (err) {
      fail(err);
      return null;
    }
  }

  async function explain(question: string): Promise<void> {
    const phrase = phraseAskedFor(question);
    if (!CJK.test(phrase)) {
      await howTo({ english: phrase, zh: null, said: phrase });
      return;
    }
    const english = await translate(phrase);
    if (english !== null) await howTo({ english, zh: phrase, said: null });
  }

  async function zhText(raw: string): Promise<void> {
    const text = raw.trim();
    if (text === '' || !core.live()) return;
    let chinese: boolean;
    try {
      chinese = await deps.zh.isChinese(text);
    } catch {
      chinese = CJK.test(text);
    }
    if (!core.live()) return;
    if (!chinese) {
      await explain(text);
      return;
    }
    const english = await translate(text);
    if (english !== null) await howTo({ english, zh: text, said: null });
  }

  function zhBegin(): void {
    if (zhHeld || !core.live()) return;
    zhHeld = true;
    // The candidate takes the floor: Chrome runs one recogniser at a time, and the Chinese one
    // must not hear the interviewer.
    voice.stop();
    try {
      deps.speech.pause('zh');
    } catch (err) {
      console.warn('[session] could not pause English recognition', err);
    }
    store.patch({ liveCaption: '' });
    core.setMic({ zh: true });
    zhStarted = Promise.resolve()
      .then(() => deps.zh.begin((interim) => { if (zhHeld && core.live()) store.patch({ liveCaption: interim }); }))
      .then(() => null, (err: unknown) => messageOf(err));
    cancelZhLimit = timers.after(ZH_MAX_HOLD_MS, () => {
      zhEnd().catch((err: unknown) => { console.warn('[session] Chinese help failed', err); });
    });
  }

  function releaseZh(): void {
    cancelZhLimit?.();
    cancelZhLimit = null;
    if (!zhHeld) return;
    zhHeld = false;
    try {
      deps.speech.resume('zh');
    } catch (err) {
      console.warn('[session] could not resume English recognition', err);
    }
    if (core.alive()) store.patch({ liveCaption: '' });
    core.setMic({ zh: false });
  }

  async function zhEnd(): Promise<void> {
    if (!zhHeld || zhEnding) return;
    zhEnding = true;
    let heard: { zh: string; en: string } | null = null;
    let failure: string | null = null;
    try {
      // A quick tap can release the key before recognition has even started.
      failure = await zhStarted;
      if (failure === null) heard = await deps.zh.end();
    } catch (err) {
      failure = messageOf(err);
    } finally {
      zhEnding = false;
      releaseZh();
    }
    if (!core.live()) return;
    if (failure !== null) {
      fail(failure);
      return;
    }
    if (!heard || heard.en.trim() === '') return;
    if (CJK.test(heard.en)) {
      fail('the translation did not come back in English');
      return;
    }
    await howTo({ english: heard.en, zh: heard.zh.trim() || null, said: null });
  }

  async function zhEndHold(): Promise<{ hold: ZhHold | null; failure: string | null }> {
    if (!zhHeld || zhEnding) return { hold: null, failure: null };
    zhEnding = true;
    let hold: ZhHold | null = null;
    let failure: string | null = null;
    try {
      failure = await zhStarted;
      // Even when the Chinese recogniser did not start, the held audio may be there.
      hold = await deps.zh.endHold();
    } catch (err) {
      failure = messageOf(err);
    } finally {
      zhEnding = false;
      releaseZh();
    }
    return { hold, failure };
  }

  function shutdown(): void {
    backlog.length = 0;
    if (!zhHeld) return;
    const started = zhStarted;
    releaseZh();
    // Stop the Chinese recogniser; whatever it heard is dropped.
    void started.then((failure) => (failure === null ? deps.zh.end() : null)).catch(() => {});
  }

  return {
    consider,
    explain,
    zhBegin,
    zhEnd,
    zhEndHold,
    zhText,
    silenceTip(seconds) {
      if (!core.live() || !deps.routing().english.enabled) return;
      addTip({
        t: core.nowSec(), kind: 'tip', said: `(${seconds} seconds of silence)`, zh: null,
        better: 'Let me think about this for a moment.', alts: [],
        why: 'Saying that you are thinking keeps the interviewer with you.', source: 'rule',
      }, { throttled: true });
    },
    shutdown,
  };
}
