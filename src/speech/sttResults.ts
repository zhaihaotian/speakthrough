// Reading the recogniser's result list without saying a word twice, or losing one.
//
// Chrome keeps every result of a session in one list: finals stay, the trailing non-final results
// are replaced on each event. When the interim guess is promoted to a segment (it stopped changing
// for 800 ms, and Chrome never finalises the last sentence by silence), its words count as emitted.
//
// The promoted words are remembered as ONE run that starts at the lowest index shown, not per
// result index: Chrome often shows one guess as two results (a stable part and an unstable tail) and
// later finalises all of it in the first index, so the tail index is then reused by new speech.
// Later results from the run's start on consume the run in order: a final emits only its words
// beyond what the run still holds, then the run moves past it. When Chrome takes the guess back
// (the list shrinks, or fewer words are shown than the run holds), the run shrinks with it, so new
// speech at those indexes is never eaten. Indexes are per recogniser session: each session has its
// own memory, so a restart starts clean, after the old session's words were flushed.

export interface PromotedRun {
  /** The first result index the promoted words live in. */
  from: number;
  /** How many promoted words the results from `from` on still hold. */
  words: number;
}

export interface ResultMemory {
  /** Words already emitted through a promotion and not yet confirmed by a final. */
  run: PromotedRun | null;
  /** The non-final results of the last event, with their full word counts. */
  shown: { index: number; words: number }[];
  /** The interim text last reported, to tell a change from a repeat. */
  lastInterim: string;
}

export function newResultMemory(): ResultMemory {
  return { run: null, shown: [], lastInterim: '' };
}

const words = (text: string): string[] => {
  const t = text.trim();
  return t ? t.split(/\s+/) : [];
};

/** Words of `text` after the first `skip`, or the text itself when nothing is skipped. */
function beyond(text: string, skip: number): string {
  if (skip <= 0) return text;
  return words(text).slice(skip).join(' ');
}

/**
 * Hands each final of the event to `onFinal` (minus words already emitted), in order, and returns
 * the interim text (minus words already emitted). Stops early and returns null when `onFinal`
 * answers false: the session was closed from inside the event.
 */
export function readResultsOnce(
  ev: SpeechRecognitionEvent,
  memory: ResultMemory,
  onFinal: (text: string, confidence: number) => boolean,
): string | null {
  // The guess was taken back entirely: nothing at the run's indexes any more.
  if (memory.run && ev.results.length <= memory.run.from) memory.run = null;

  let interim = '';
  const shown: ResultMemory['shown'] = [];
  // Promoted words not yet matched to a result in this event (non-finals only read them).
  let pending = memory.run ? memory.run.words : 0;
  // Words seen at the run's indexes in this event, finals included, to notice a take-back.
  let visible = 0;
  for (let i = ev.resultIndex; i < ev.results.length; i++) {
    const result = ev.results[i];
    const best = result?.[0];
    if (!result || !best) continue;
    const n = words(best.transcript).length;
    const inRun = memory.run !== null && i >= memory.run.from;
    const skip = inRun ? Math.min(pending, n) : 0;
    if (inRun) {
      pending -= skip;
      visible += n;
    }
    if (!result.isFinal) {
      shown.push({ index: i, words: n });
      const rest = beyond(best.transcript, skip);
      if (rest) interim += ` ${rest}`;
      continue;
    }
    if (inRun && memory.run) {
      // This final confirms `skip` promoted words; the rest of the run lies after it.
      memory.run.words -= skip;
      memory.run.from = i + 1;
      visible = 0;
      if (memory.run.words <= 0) memory.run = null;
    }
    const rest = beyond(best.transcript, skip);
    // Every word of this final was already said through its promoted interim.
    if (!rest.trim()) continue;
    if (!onFinal(rest, best.confidence)) return null;
  }
  // Fewer words are shown than were promoted: Chrome took (part of) the guess back. Those words
  // stay emitted, and new speech that lands at these indexes must not be skipped.
  if (memory.run && visible < memory.run.words) {
    memory.run.words = visible;
    if (visible <= 0) memory.run = null;
  }
  memory.shown = shown;
  return interim;
}

/** The interim results last shown were promoted: their words count as emitted. */
export function markPromoted(memory: ResultMemory): void {
  if (memory.shown.length === 0) return;
  // The shown words already include any older run's words (the interim was cut by them), so the
  // new run covers everything shown from its first index on.
  const from = Math.min(...memory.shown.map((s) => s.index));
  const total = memory.shown.reduce((sum, s) => sum + s.words, 0);
  const old = memory.run;
  if (old && old.from < from) {
    // Should not happen (the old run's indexes are all shown or final); keep its start to be safe.
    memory.run = { from: old.from, words: Math.max(old.words, total) };
    return;
  }
  memory.run = { from, words: Math.max(total, old && old.from === from ? old.words : 0) };
}
