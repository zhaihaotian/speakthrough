// v0.3: the turn assembler. One candidate turn = one growing transcript line: it opens at the first
// voiced moment or the first word, grows with recogniser segments and the interim, and closes after
// a silence whose length depends on how the text ends (turnText.ts), at once for typed text and
// Ask, or at the 45 s cap. Silence is measured from the candidate's last voiced moment
// (SpeechInput.lastVoiceAt) or the last change of the words, whichever is later; never from a
// recogniser final (Chrome does not finalise the last sentence by silence).

import type { PendingAsk } from '@/contracts';
import type { SessionCore } from './core';
import type { Hearing, HearingAttempt } from './hearing';
import { createTurnAudio, draftOf } from './turnAudio';
import type { OpenTurn as Open } from './turnAudio';
import { answersPendingSoFar, beyondRepeat, closeAfterMs, endingOf, isFillerOnly, wordsDiffer } from './turnText';
import type { ClosedTurn, TurnHooks, Turns } from './turnTypes';
import type { Voice } from './voice';

export type { ClosedTurn, TurnHooks, Turns };

/** A segment that repeats a closed turn's tail within this long after the close opens no turn. */
export const LATE_FINAL_MS = 10_000;
const POLL_MS = 100;
/**
 * Questions answered with an explanation, not a short fact: a pause after a full sentence there is
 * the candidate breathing mid-explanation (evidence turn 23–25), so the 2.5 s rule applies, not the
 * 1.2 s "completes an answer" rule.
 */
const EXPLAIN_ASKS: ReadonlySet<PendingAsk> = new Set<PendingAsk>(['approach', 'optimize', 'walkthrough', 'followUp', 'selfAssess']);
/** The recogniser shows words about this long after they were said: a turn opened by words started earlier. */
const RECOGNISER_LAG_MS = 500;
/**
 * A turn the VAD opened that has no words yet (a cough, a click, the loudspeaker's tail) closes
 * after this much quiet, and is discarded (fixwave decision 3).
 */
export const WORDLESS_CLOSE_MS = 1000;
/** Right after a line ends the VAD can still hear the loudspeaker: no turn opens by voice alone. */
export const AFTER_PLAYBACK_MS = 300;
/**
 * Voice heard within this long counts as still going on (the VAD reports frames, not a state, and
 * speech has short gaps between syllables).
 */
const STILL_VOICED_MS = 100;
/** A wordless turn with at least this much voice may be a word the recogniser missed: it is heard first. */
export const HEAR_WORDLESS_MIN_VOICE_MS = 300;
/**
 * How long past WORDLESS_CLOSE_MS a wordless turn waits for its hearing before it is discarded
 * anyway: an open turn holds the interviewer's lines, and a noise must not hold them for long.
 */
export const WORDLESS_HEAR_WAIT_MS = 1200;

export function createTurns(core: SessionCore, voice: Voice, hearing: Hearing, hooks: TurnHooks): Turns {
  const { deps, timers, store } = core;
  const unsubs: (() => void)[] = [];
  let open: Open | null = null;
  let lastClosed: { draft: string; closedMs: number } | null = null;
  let lastTextAnyMs = Number.NEGATIVE_INFINITY;
  let stopPoll: (() => void) | null = null;
  let held: { silenceMs: number; atMs: number } | null = null;
  /** Where the last Chinese hold ended: a turn's audio never starts before it. */
  let lastHoldEndMs = Number.NEGATIVE_INFINITY;
  let cancelLateOpen: (() => void) | null = null;
  let closingKeep: boolean | null = null;
  const audio = createTurnAudio(core, hearing);

  function lastVoice(): number {
    try {
      return deps.speech.lastVoiceAt();
    } catch {
      return 0;
    }
  }

  function silenceOf(o: Open, now: number): number {
    return now - Math.max(lastVoice(), o.lastTextMs, o.anchorMs, o.openedMs);
  }

  function setOpenView(value: boolean): void {
    store.patch({ turnOpen: value });
  }

  /** `voiceAt`: when the voice that opens it began (a late open after a line). */
  function openTurn(byWords: boolean, voiceAt?: number): Open {
    const now = timers.now();
    const line = core.addLine({ who: 'you', text: '', open: true, stage: 'draft', heardAs: null, heardBy: null, lang: 'en' });
    const o: Open = {
      lineId: line.id, segments: [], interim: '', openedMs: now,
      startMs: Math.max(byWords ? now - RECOGNISER_LAG_MS : voiceAt ?? now, lastHoldEndMs),
      lastTextMs: now, anchorMs: now, attempt: null, attemptDraft: '', attemptHeard: undefined, lastSpecStartMs: null,
      holds: [], deadlineMs: null, announced: false,
    };
    open = o;
    setOpenView(true);
    stopPoll = timers.every(POLL_MS, poll);
    if (byWords) announce(o);
    return o;
  }

  /**
   * The candidate has the floor once the turn has words. A turn the VAD opened (a cough, a click)
   * is not announced until then: it must not count as the candidate talking (it would end a
   * stuck episode, TT-M6).
   */
  function announce(o: Open): void {
    if (o.announced) return;
    o.announced = true;
    hooks.opened(o.lineId);
  }

  function showDraft(o: Open): void {
    core.patchLine(o.lineId, { text: draftOf(o) });
  }

  function close(by: ClosedTurn['closedBy']): void {
    const o = open;
    if (!o) return;
    open = null;
    stopPoll?.();
    stopPoll = null;
    setOpenView(false);
    const now = timers.now();
    const draft = draftOf(o);
    const voiced = lastVoice();
    const lastVoiceMs = Math.max(voiced > o.startMs ? voiced : o.lastTextMs, o.startMs);
    lastClosed = { draft, closedMs: now };
    // The close's own hearing starts here, with the speculative attempt's clip rule; the pipeline uses it.
    const attempt: HearingAttempt | null = audio.atClose(o, voiced, now);
    if (draft !== '') announce(o);
    core.patchLine(o.lineId, { text: draft, open: false });
    hooks.closed({
      lineId: o.lineId, draft, typed: false, closedBy: by, startMs: o.startMs, lastVoiceMs, closedMs: now,
      attempt, lastSpecStartMs: o.lastSpecStartMs, noAudio: false,
    });
  }

  function poll(): void {
    const o = open;
    if (!o || !core.live()) return;
    const now = timers.now();
    const routing = deps.routing();
    // Kept for the close, which runs inside Ask and typing and must not fail on a bad read.
    o.deadlineMs = routing.hearing.deadlineMs;
    if (now - o.openedMs >= routing.floor.maxTurnMs) {
      close('cap');
      return;
    }
    if (held) return;
    const silence = silenceOf(o, now);
    const voiced = lastVoice();
    const text = draftOf(o);
    // Voice came back, or the words changed: a speculative attempt no longer hears the whole turn.
    audio.dropStale(o, voiced);
    if (text === '') {
      pollWordless(o, silence, voiced);
      return;
    }
    const pending = safePending(text);
    const lastUnit = o.interim !== '' ? o.interim : o.segments[o.segments.length - 1] ?? '';
    if (silence >= closeAfterMs(endingOf(text, { pending, lastUnit }), routing.floor)) {
      close('silence');
      return;
    }
    // Filler is discarded at the close whatever hearing would say: not worth the model's time.
    if (!o.attempt && silence >= routing.hearing.speculativeAfterMs && hearing.enabled() && !isFillerOnly(text)) audio.speculate(o, voiced);
  }

  /**
   * A turn with no words yet (fixwave decision 3): it closes after WORDLESS_CLOSE_MS of quiet and is
   * discarded. With enough voice it may be a short "yes" the draft recogniser missed: where the
   * device can hear, it is heard first, and what it heard becomes the turn's words.
   */
  function pollWordless(o: Open, silence: number, voiced: number): void {
    const routing = deps.routing();
    const hearable = hearing.enabled() && voiced - o.startMs >= HEAR_WORDLESS_MIN_VOICE_MS;
    if (hearable && !o.attempt && silence >= Math.min(routing.hearing.speculativeAfterMs, WORDLESS_CLOSE_MS)) audio.speculate(o, voiced);
    if (silence < WORDLESS_CLOSE_MS) return;
    if (o.attempt) {
      // Bounded: a hearing that has not answered by then is let go with the turn.
      if (o.attemptHeard === undefined && silence < WORDLESS_CLOSE_MS + WORDLESS_HEAR_WAIT_MS) return;
      const heard = o.attemptHeard;
      if (heard && !isFillerOnly(heard.text) && !heardTheLine(heard.text, o)) {
        o.segments.push(heard.text);
        o.attemptDraft = heard.text;
        showDraft(o);
      }
    }
    close('silence');
  }

  /** Audio with no words that hearing turns into the interviewer's own line is the loudspeaker. */
  function heardTheLine(text: string, o: Open): boolean {
    return voice.echoes(text) || voice.tailEcho(text, o.startMs);
  }

  function safePending(text: string): boolean {
    try {
      const pending = core.policy.view().pending;
      if (pending === null || EXPLAIN_ASKS.has(pending)) return false;
      return answersPendingSoFar(pending, text);
    } catch {
      return false;
    }
  }

  /** Words of a late segment beyond what the last closed turn already showed. */
  function fresh(text: string): string {
    // A turn with no finished segment yet (often opened by the VAD) is where a late final of the
    // last turn lands; interims are cumulative, so they are compared whole until the first final.
    const first = !open || open.segments.length === 0;
    if (!first || !lastClosed || timers.now() - lastClosed.closedMs > LATE_FINAL_MS) return text.trim();
    // A late final arrives before any reply: words after an interviewer line are an answer to it
    // ("…move the pointer right" / "So it only moves right?" / "right"), never a repeat (N-m5).
    const sinceClose = timers.now() - lastClosed.closedMs;
    if (voice.speaking || voice.msSinceLine() <= sinceClose) return text.trim();
    return beyondRepeat(lastClosed.draft, text);
  }

  function onInterim(text: string): void {
    if (!core.live() || closingKeep !== null || held) return;
    if (voice.echoes(text)) {
      voice.heard('interim', text);
      return;
    }
    voice.heard('interim', text);
    if (text.trim() === '') {
      if (open) open.interim = '';
      return;
    }
    const words = fresh(text);
    if (words === '') return;
    const o = open ?? openTurn(true);
    announce(o);
    o.interim = words;
    o.lastTextMs = timers.now();
    lastTextAnyMs = o.lastTextMs;
    store.patch({ liveCaption: words });
    showDraft(o);
  }

  function onFinal(text: string): void {
    if (!core.alive()) return;
    if (closingKeep !== null) {
      // stop() hands over the words the recogniser still held: kept for the report, never answered.
      const words = text.trim();
      if (!closingKeep || words === '') return;
      if (open) {
        open.segments.push(words);
        open.interim = '';
        showDraft(open);
      } else {
        core.addLine({ who: 'you', text: words, open: false, stage: 'draft' });
      }
      return;
    }
    if (!core.live() || held) return;
    const echo = voice.echoes(text);
    voice.heard('final', text);
    store.patch({ liveCaption: '' });
    if (echo) return;
    const words = fresh(text);
    if (words === '') {
      if (open) open.interim = '';
      return;
    }
    const opens = open === null;
    const o = open ?? openTurn(true);
    announce(o);
    const before = draftOf(o);
    o.segments.push(words);
    o.interim = '';
    // A final that only confirms the words on show is not new speech (the speech layer promotes a
    // still interim 800 ms after the last word): the silence clock keeps running.
    if (opens || wordsDiffer(before, draftOf(o))) {
      o.lastTextMs = timers.now();
      lastTextAnyMs = o.lastTextMs;
    }
    showDraft(o);
  }

  function onVoice(active: boolean): void {
    if (!active || !core.live() || held || closingKeep !== null) return;
    voice.heard('start');
    // While a line plays, and just after, the VAD may be hearing the loudspeaker: only words open a
    // turn then, or voice that goes on past that moment.
    if (open || voice.speaking) return;
    const wait = AFTER_PLAYBACK_MS - voice.msSinceLine();
    if (wait <= 0) {
      openTurn(false);
      return;
    }
    // The turn starts where the voice did: a short "yes" right after a line is all before the
    // late open, and its length decides whether it is heard (TT-m6).
    const onset = timers.now();
    cancelLateOpen?.();
    cancelLateOpen = timers.after(wait, () => {
      cancelLateOpen = null;
      if (!open && !voice.speaking && !held && closingKeep === null && core.live() && lastVoice() > timers.now() - STILL_VOICED_MS) openTurn(false, onset);
    });
  }

  return {
    listen() {
      unsubs.push(
        deps.speech.on('interim', onInterim),
        deps.speech.on('final', (u) => onFinal(u.text)),
        deps.speech.on('voice', onVoice),
      );
    },
    get isOpen() {
      return open !== null;
    },
    get hasWords() {
      return open !== null && draftOf(open).trim() !== '';
    },
    quietMs() {
      const now = timers.now();
      return now - Math.max(lastVoice(), lastTextAnyMs);
    },
    typed(text) {
      const words = text.trim();
      if (words === '' || !core.live()) return;
      // Wave 4, decision 4: typed text never joins a spoken draft (on the device a typed question
      // joined a garbage draft and was answered as that garbage). The open spoken turn closes as
      // a turn of its own (a wordless one is discarded), then the typed turn follows at once.
      if (open) close('silence');
      const now = timers.now();
      const line = core.addLine({ who: 'you', text: words, typed: true, open: false, stage: 'heard', heardAs: null, heardBy: null, lang: 'en' });
      hooks.opened(line.id);
      hooks.closed({
        lineId: line.id, draft: words, typed: true, closedBy: 'typed', startMs: now, lastVoiceMs: now, closedMs: now,
        attempt: null, lastSpecStartMs: null, noAudio: true,
      });
    },
    ask() {
      if (!open) return false;
      close('ask');
      return true;
    },
    holdBegin() {
      if (held) return;
      const now = timers.now();
      held = { silenceMs: open ? Math.max(0, silenceOf(open, now)) : 0, atMs: now };
      if (open) {
        // The words said so far stay in the turn: the recogniser's flush of them arrives during the
        // hold (dropped), and its next interim starts a new utterance.
        if (open.interim !== '') open.segments.push(open.interim);
        open.interim = '';
        showDraft(open);
        audio.dropStale(open, lastVoice(), true);
      }
    },
    holdEnd() {
      if (!held) return;
      const { silenceMs, atMs } = held;
      held = null;
      const now = timers.now();
      lastHoldEndMs = now;
      if (open) {
        open.anchorMs = now - silenceMs;
        open.holds.push({ fromMs: atMs, toMs: now });
      }
    },
    closing(keep) {
      closingKeep = keep;
      stopPoll?.();
      stopPoll = null;
      if (open) {
        const o = open;
        if (!keep && draftOf(o) === '') store.update((view) => ({ ...view, lines: view.lines.filter((l) => l.id !== o.lineId) }));
        else core.patchLine(o.lineId, { text: draftOf(o), open: false });
      }
    },
    dispose() {
      cancelLateOpen?.();
      cancelLateOpen = null;
      open?.attempt?.abort();
      open = null;
      stopPoll?.();
      stopPoll = null;
      for (const off of unsubs.splice(0)) off();
    },
  };
}
