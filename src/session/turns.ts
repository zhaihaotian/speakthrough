// v0.3: the turn assembler. One candidate turn = one growing transcript line: it opens at the first
// voiced moment or the first word, grows with recogniser segments and the interim, and closes after
// a silence whose length depends on how the text ends (turnText.ts), at once for typed text and
// Ask, or at the 45 s cap. Silence is measured from the candidate's last voiced moment
// (SpeechInput.lastVoiceAt) or the last change of the words, whichever is later; never from a
// recogniser final (Chrome does not finalise the last sentence by silence).

import type { PendingAsk } from '@/contracts';
import type { SessionCore } from './core';
import type { Hearing, HearingAttempt } from './hearing';
import { beyondRepeat, closeAfterMs, endingOf, isFillerOnly, joinText } from './turnText';
import type { Voice } from './voice';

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

export interface ClosedTurn {
  lineId: string;
  /** Segments + the interim at the close (typed text joined in for a typed close). */
  draft: string;
  typed: boolean;
  closedBy: 'silence' | 'ask' | 'typed' | 'cap';
  /** Injected-clock ms: the first voiced moment (typed: when sent). */
  startMs: number;
  /** Injected-clock ms: the last voiced moment (typed: when sent). */
  lastVoiceMs: number;
  closedMs: number;
  /** The speculative hearing attempt still matching this audio, if any. */
  attempt: HearingAttempt | null;
  /** When the last speculative attempt of this turn started (for what is left of the deadline). */
  lastSpecStartMs: number | null;
  /** No audio to hear (typed from scratch). */
  noAudio: boolean;
}

export interface TurnHooks {
  opened(lineId: string): void;
  closed(turn: ClosedTurn): void;
}

export interface Turns {
  listen(): void;
  readonly isOpen: boolean;
  /** Milliseconds since the candidate last made a sound or a word changed. */
  quietMs(): number;
  /** Text from the message box: joins the open turn and closes it, or is a turn of its own. */
  typed(text: string): void;
  /** Ask / Ctrl+Enter: closes the open turn at once. False when no turn is open. */
  ask(): boolean;
  /** Chinese hold key down / up: the close timers of an open turn pause. */
  holdBegin(): void;
  holdEnd(): void;
  /** The interview is ending: a last final from stop() is kept as a plain line when `keep`. */
  closing(keep: boolean): void;
  dispose(): void;
}

interface Open {
  lineId: string;
  segments: string[];
  interim: string;
  openedMs: number;
  startMs: number;
  lastTextMs: number;
  /** Silence is never counted from before this (set at the end of a Chinese hold). */
  anchorMs: number;
  attempt: HearingAttempt | null;
  lastSpecStartMs: number | null;
}

export function createTurns(core: SessionCore, voice: Voice, hearing: Hearing, hooks: TurnHooks): Turns {
  const { deps, timers, store } = core;
  const unsubs: (() => void)[] = [];
  let open: Open | null = null;
  let lastClosed: { draft: string; closedMs: number } | null = null;
  let lastTextAnyMs = Number.NEGATIVE_INFINITY;
  let stopPoll: (() => void) | null = null;
  let held: { silenceMs: number } | null = null;
  let closingKeep: boolean | null = null;

  const draftOf = (o: Open): string => joinText([...o.segments, o.interim]);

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

  function openTurn(byWords: boolean): Open {
    const now = timers.now();
    const line = core.addLine({ who: 'you', text: '', open: true, stage: 'draft', heardAs: null, heardBy: null, lang: 'en' });
    open = {
      lineId: line.id, segments: [], interim: '', openedMs: now,
      startMs: byWords ? now - RECOGNISER_LAG_MS : now,
      lastTextMs: now, anchorMs: now, attempt: null, lastSpecStartMs: null,
    };
    setOpenView(true);
    stopPoll = timers.every(POLL_MS, poll);
    hooks.opened(line.id);
    return open;
  }

  function showDraft(o: Open): void {
    core.patchLine(o.lineId, { text: draftOf(o) });
  }

  function close(by: ClosedTurn['closedBy'], extra: { typedText?: string } = {}): void {
    const o = open;
    if (!o) return;
    open = null;
    stopPoll?.();
    stopPoll = null;
    setOpenView(false);
    const now = timers.now();
    const typed = extra.typedText !== undefined;
    const draft = joinText([...o.segments, o.interim, ...(typed ? [extra.typedText ?? ''] : [])]);
    const voiced = lastVoice();
    const lastVoiceMs = typed ? now : Math.max(voiced > o.startMs ? voiced : o.lastTextMs, o.startMs);
    lastClosed = { draft: joinText([...o.segments, o.interim]), closedMs: now };
    // A speculative answer is used only for the very audio it heard.
    const attempt = o.attempt && !typed && voiced <= o.attempt.voiceMs ? o.attempt : null;
    // An attempt aborted as stale did not hear this audio: the close gets the whole hearing budget.
    if (o.attempt && attempt === null) {
      o.attempt.abort();
      o.lastSpecStartMs = null;
    }
    core.patchLine(o.lineId, { text: draft, open: false, ...(typed ? { typed: true, stage: 'heard' as const } : {}) });
    hooks.closed({
      lineId: o.lineId, draft, typed, closedBy: by, startMs: o.startMs, lastVoiceMs, closedMs: now,
      attempt, lastSpecStartMs: o.lastSpecStartMs, noAudio: false,
    });
  }

  function poll(): void {
    const o = open;
    if (!o || !core.live()) return;
    const now = timers.now();
    const routing = deps.routing();
    if (now - o.openedMs >= routing.floor.maxTurnMs) {
      close('cap');
      return;
    }
    if (held) return;
    const silence = silenceOf(o, now);
    const voiced = lastVoice();
    // Voice came back: a speculative attempt no longer hears the whole turn.
    if (o.attempt && voiced > o.attempt.voiceMs) {
      o.attempt.abort();
      o.attempt = null;
      o.lastSpecStartMs = null;
    }
    const text = draftOf(o);
    const pending = safePending();
    const lastUnit = o.interim !== '' ? o.interim : o.segments[o.segments.length - 1] ?? '';
    if (silence >= closeAfterMs(endingOf(text, { pending, lastUnit }), routing.floor)) {
      close('silence');
      return;
    }
    // Filler is discarded at the close whatever hearing would say: not worth the model's time.
    if (!o.attempt && silence >= routing.hearing.speculativeAfterMs && hearing.enabled() && !isFillerOnly(text)) {
      o.lastSpecStartMs = now;
      o.attempt = hearing.start(
        { fromMs: o.startMs, toMs: Math.max(voiced, o.startMs), voiceMs: voiced },
        { speculative: true, deadlineMs: routing.hearing.deadlineMs },
      );
    }
  }

  function safePending(): boolean {
    try {
      const pending = core.policy.view().pending;
      return pending !== null && !EXPLAIN_ASKS.has(pending);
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
    const o = open ?? openTurn(true);
    o.segments.push(words);
    o.interim = '';
    o.lastTextMs = timers.now();
    lastTextAnyMs = o.lastTextMs;
    showDraft(o);
  }

  function onVoice(active: boolean): void {
    if (!active || !core.live() || held || closingKeep !== null) return;
    voice.heard('start');
    // While a line plays, the VAD may be hearing the loudspeaker: only words open a turn then.
    if (!open && !voice.speaking) openTurn(false);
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
    quietMs() {
      const now = timers.now();
      return now - Math.max(lastVoice(), lastTextAnyMs);
    },
    typed(text) {
      const words = text.trim();
      if (words === '' || !core.live()) return;
      if (open) {
        close('typed', { typedText: words });
        return;
      }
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
      held = { silenceMs: open ? Math.max(0, silenceOf(open, timers.now())) : 0 };
    },
    holdEnd() {
      if (!held) return;
      const { silenceMs } = held;
      held = null;
      if (open) open.anchorMs = timers.now() - silenceMs;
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
      open?.attempt?.abort();
      open = null;
      stopPoll?.();
      stopPoll = null;
      for (const off of unsubs.splice(0)) off();
    },
  };
}
