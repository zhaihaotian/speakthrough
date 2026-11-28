// The turn assembler. One candidate turn = one growing transcript line: it opens at the first
// voiced moment (the VAD), shows the live caption of the interview's speech engine (liveHearing.ts),
// and closes after a silence whose length depends on how the caption ends (turnText.ts), at once on
// Ask, or at the 45 s cap. Silence is measured from the candidate's last voiced moment, and a turn
// closes only once the caption covering that moment has landed (or the hearing deadline passed), so
// it never decides on stale words. A turn the engine heard no words in is the room (a cough, a
// click): it is discarded after WORDLESS_CLOSE_MS of quiet, or after WORDLESS_MAX_MS of voice.

import type { SessionCore } from './core';
import type { Hearing } from './hearing';
import { POLL_MS, createCaptioner } from './liveHearing';
import type { Captioner } from './liveHearing';
import { closeAfterMs, endingOf } from './turnText';
import type { ClosedTurn, TurnHooks, Turns } from './turnTypes';
import type { Voice } from './voice';

export type { ClosedTurn, TurnHooks, Turns };

/** Right after a line ends the VAD can still hear the loudspeaker: no turn opens by voice alone. */
export const AFTER_PLAYBACK_MS = 300;
/**
 * Voice heard within this long counts as still going on (the VAD reports frames, not a state, and
 * speech has short gaps between syllables).
 */
const STILL_VOICED_MS = 100;
/** A turn with no caption words closes after this much quiet, and is discarded (fixwave decision 3). */
export const WORDLESS_CLOSE_MS = 1000;
/** Voice with no caption word for this long is the room (a TV, people talking): discarded unheard. */
export const WORDLESS_MAX_MS = 6000;

interface OpenTurn {
  lineId: string;
  openedMs: number;
  startMs: number;
  /** Silence is never counted from before this (set at the end of a Chinese hold). */
  anchorMs: number;
  /** hooks.opened ran: the turn has had words (a VAD open waits for them). */
  announced: boolean;
  /** The silence as of the last poll since the turn has words, and the longest one that ended (wave 8, decision 6). */
  pauseNowMs: number;
  longestPauseMs: number;
  captioner: Captioner;
}

/** The engine wrote something: what it means is the interviewer model's to decide. */
const hasWords = (text: string): boolean => text.trim() !== '';

export function createTurns(
  core: SessionCore, voice: Voice, hearing: Hearing, hooks: TurnHooks, vocabulary: () => string[],
): Turns {
  const { deps, timers, store } = core;
  const unsubs: (() => void)[] = [];
  let open: OpenTurn | null = null;
  let stopPoll: (() => void) | null = null;
  let held: { silenceMs: number; atMs: number } | null = null;
  /** Where the last Chinese hold ended: a turn's audio never starts before it. */
  let lastHoldEndMs = Number.NEGATIVE_INFINITY;
  /** The candidate's last voice before the hold began: voice inside a hold is the coach's, not the turn's. */
  let voiceBeforeHold = 0;
  let cancelLateOpen: (() => void) | null = null;
  let closing = false;

  function lastVoice(): number {
    try {
      return deps.speech.lastVoiceAt();
    } catch {
      return 0;
    }
  }

  /** The last voiced moment that belongs to a turn (not to a Chinese hold). */
  function turnVoice(): number {
    if (held) return voiceBeforeHold;
    const voiced = lastVoice();
    return voiced > lastHoldEndMs ? voiced : Math.min(voiced, voiceBeforeHold);
  }

  function silenceOf(o: OpenTurn, now: number): number {
    return now - Math.max(turnVoice(), o.anchorMs, o.openedMs);
  }

  /**
   * The candidate has the floor once the turn has words. A turn the VAD opened (a cough, a click)
   * is not announced until then: it must not count as the candidate talking (TT-M6).
   */
  function announce(o: OpenTurn): void {
    if (o.announced) return;
    o.announced = true;
    // The open time, not now: a line decided after the voice began was decided during this turn.
    hooks.opened(o.lineId, o.openedMs);
  }

  function onCaption(o: OpenTurn, text: string): void {
    if (open !== o || !core.alive()) return;
    if (hasWords(text)) announce(o);
    core.patchLine(o.lineId, { text });
    store.patch({ liveCaption: text });
  }

  /** `voiceAt`: when the voice that opens it began (a late open after a line). */
  function openTurn(voiceAt: number): void {
    const now = timers.now();
    const line = core.addLine({ who: 'you', text: '', open: true, stage: 'draft', heardBy: null, lang: 'en' });
    const startMs = Math.max(voiceAt, lastHoldEndMs);
    const o: OpenTurn = {
      lineId: line.id, openedMs: now, startMs, anchorMs: now, announced: false, pauseNowMs: 0, longestPauseMs: 0,
      captioner: createCaptioner(core, hearing, {
        purpose: 'turn', startMs, padStart: true, voicedAt: turnVoice, vocabulary: vocabulary(),
        onCaption: (text) => { onCaption(o, text); },
      }),
    };
    open = o;
    store.patch({ turnOpen: true });
    stopPoll = timers.every(POLL_MS, poll);
  }

  function release(o: OpenTurn): void {
    if (open === o) open = null;
    stopPoll?.();
    stopPoll = null;
    store.patch({ turnOpen: false, liveCaption: '' });
  }

  /** A turn that never had words and is let go unheard (the room, not the candidate). */
  function drop(o: OpenTurn): void {
    release(o);
    o.captioner.dispose();
    store.update((view) => ({ ...view, lines: view.lines.filter((l) => l.id !== o.lineId) }));
    hooks.dropped();
  }

  function close(by: ClosedTurn['closedBy']): void {
    const o = open;
    if (!o) return;
    release(o);
    const now = timers.now();
    const voiced = turnVoice();
    const lastVoiceMs = Math.max(voiced, o.startMs);
    const caption = o.captioner.text;
    if (hasWords(caption) || by === 'ask') announce(o);
    core.patchLine(o.lineId, { text: caption, open: false });
    hooks.closed({
      lineId: o.lineId, caption, typed: false, closedBy: by, startMs: o.startMs, lastVoiceMs, closedMs: now,
      final: o.captioner.close(lastVoiceMs), abort: () => o.captioner.dispose(), longestPauseMs: o.longestPauseMs,
    });
  }

  /** The caption has caught up with the last voice, or its hearing had all the time it gets. */
  function settled(o: OpenTurn, silence: number, needMs: number): boolean {
    return o.captioner.covers(turnVoice()) || silence >= needMs + deps.routing().hearing.deadlineMs;
  }

  function poll(): void {
    const o = open;
    if (!o || !core.live()) return;
    const now = timers.now();
    const routing = deps.routing();
    // Never during a Chinese hold (N-m6): the candidate is talking to the coach, and a reply would
    // play over that. The first poll after the hold closes a turn that went past the cap.
    if (held) return;
    if (now - o.openedMs >= routing.floor.maxTurnMs) {
      close('cap');
      return;
    }
    o.captioner.poll();
    const silence = silenceOf(o, now);
    const text = o.captioner.text;
    if (!hasWords(text)) {
      // No words: the engine heard none (the room), or its captions failed. Only the first is let
      // go unheard; the second closes, so the close's own hearing runs and a failure is shown.
      const heardNone = o.captioner.covers(turnVoice());
      if (heardNone && (silence >= WORDLESS_CLOSE_MS || now - o.startMs >= WORDLESS_MAX_MS)) drop(o);
      else if (!heardNone && (settled(o, silence, WORDLESS_CLOSE_MS) || now - o.startMs >= WORDLESS_MAX_MS)) close('silence');
      return;
    }
    // A silence that ended inside the turn is a pause the candidate takes (decision 6): the reply
    // to their explanation waits longer. The silence that closes the turn is not one.
    if (silence < o.pauseNowMs) o.longestPauseMs = Math.max(o.longestPauseMs, o.pauseNowMs);
    o.pauseNowMs = silence;
    const need = closeAfterMs(endingOf(text), routing.floor);
    if (silence >= need && settled(o, silence, need)) close('silence');
  }

  function onVoice(active: boolean): void {
    if (!core.live() || closing || held) return;
    if (!active) {
      open?.captioner.voiceEnded();
      return;
    }
    // While a line plays, and just after, the VAD may be hearing the loudspeaker: only voice that
    // goes on past that moment opens a turn.
    if (open || voice.speaking) return;
    const onset = timers.now();
    const wait = AFTER_PLAYBACK_MS - voice.msSinceLine();
    if (wait <= 0) {
      openTurn(onset);
      return;
    }
    // The turn starts where the voice did: a short "yes" right after a line is all before the
    // late open, and its length decides whether it is heard (TT-m6).
    cancelLateOpen?.();
    cancelLateOpen = timers.after(wait, () => {
      cancelLateOpen = null;
      if (!open && !voice.speaking && !held && !closing && core.live() && lastVoice() > timers.now() - STILL_VOICED_MS) openTurn(onset);
    });
  }

  return {
    listen() {
      unsubs.push(deps.speech.on('voice', onVoice));
    },
    get isOpen() {
      return open !== null;
    },
    get hasWords() {
      return open !== null && hasWords(open.captioner.text);
    },
    quietMs() {
      return timers.now() - lastVoice();
    },
    typed(text) {
      const words = text.trim();
      if (words === '' || !core.live()) return;
      // Typed text never joins a spoken turn (wave 4, decision 4): the open one closes as a turn
      // of its own, then the typed turn follows at once.
      if (open) {
        if (hasWords(open.captioner.text)) close('silence');
        else drop(open);
      }
      const now = timers.now();
      const line = core.addLine({ who: 'you', text: words, typed: true, open: false, stage: 'heard', heardBy: null, lang: 'en' });
      hooks.opened(line.id, now);
      hooks.closed({
        lineId: line.id, caption: words, typed: true, closedBy: 'typed', startMs: now, lastVoiceMs: now, closedMs: now,
        final: null, abort: () => {},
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
      voiceBeforeHold = turnVoice();
      held = { silenceMs: open ? Math.max(0, silenceOf(open, now)) : 0, atMs: now };
      open?.captioner.holdAt(now);
    },
    holdEnd() {
      if (!held) return;
      const { silenceMs } = held;
      held = null;
      const now = timers.now();
      lastHoldEndMs = now;
      if (open) {
        open.anchorMs = now - silenceMs;
        open.captioner.resumeAt(now);
      }
    },
    closing(keep) {
      closing = true;
      stopPoll?.();
      stopPoll = null;
      const o = open;
      if (!o) return;
      open = null;
      o.captioner.dispose();
      // The words said so far are kept for the report as the caption showed them; never answered.
      if (!keep || o.captioner.text.trim() === '') store.update((view) => ({ ...view, lines: view.lines.filter((l) => l.id !== o.lineId) }));
      else core.patchLine(o.lineId, { text: o.captioner.text, open: false });
    },
    dispose() {
      cancelLateOpen?.();
      cancelLateOpen = null;
      open?.captioner.dispose();
      open = null;
      stopPoll?.();
      stopPoll = null;
      for (const off of unsubs.splice(0)) off();
    },
  };
}
