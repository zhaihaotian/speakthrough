// The quiet side of the room: live English phrasing tips on the candidate's turns (polishEnglish on
// Gemini Nano, background). Nothing in this file talks to the policy. Chinese help is zhFlow.ts.

import type { CoachTip, TranscriptLine } from '@/contracts';
import type { SessionCore } from './core';
import { str } from './types';

const MIN_WORDS = 4;
/** A "You said …" longer than this is a speech, not a phrase to learn from. */
export const MAX_SAID_WORDS = 12;
/** Phrasing checks waiting for the on-device model; older ones are dropped, the interviewer comes first. */
const MAX_BACKLOG = 4;

export interface Coach {
  /** A candidate turn was decided: maybe suggest a better way to say it. Never blocks. */
  consider(line: TranscriptLine): void;
  /** Drops the tips still waiting (finish, dispose). */
  shutdown(): void;
}

export function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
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

export function createCoach(core: SessionCore): Coach {
  const { deps, memory, store, timers } = core;
  let tipSeq = 0;
  let lastShownAt: number | null = null;
  let polishing = false;
  const backlog: TranscriptLine[] = [];

  function addTip(init: Omit<CoachTip, 'id'>): void {
    tipSeq += 1;
    const tip: CoachTip = { id: `t${tipSeq}`, ...init };
    // Every tip is kept for the report; the throttle only decides what shows up live.
    memory.tips.push(tip);
    const gapMs = deps.routing().english.minShowIntervalSec * 1000;
    const now = timers.now();
    if (lastShownAt !== null && now - lastShownAt < gapMs) return;
    lastShownAt = now;
    store.update((view) => ({ ...view, tips: [...view.tips, tip] }));
  }

  async function polish(line: TranscriptLine): Promise<void> {
    const result = await core.ask('polishEnglish', { utterance: line.text }, { log: 'English tip' });
    if (!result || !core.live()) return;
    const said = str(result.value?.said);
    const better = str(result.value?.better);
    // A weak tip is dropped altogether: it is not shown and it does not go into the report.
    if (!usableTip(line.text, said, better)) return;
    addTip({
      t: line.t, kind: 'tip', said, zh: null, better, alts: [],
      why: str(result.value?.why) || null, source: result.source,
    });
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

  function consider(line: TranscriptLine): void {
    if (!core.live() || !deps.routing().english.enabled) return;
    if (wordCount(line.text) < MIN_WORDS) return;
    backlog.push(line);
    if (backlog.length > MAX_BACKLOG) backlog.shift();
    pump();
  }

  function shutdown(): void {
    backlog.length = 0;
  }

  return { consider, shutdown };
}
