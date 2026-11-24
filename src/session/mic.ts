// The session's side of the shared microphone: listening to the recogniser, the on/off button,
// the one privacy-log row about speech recognition, and handing the recogniser back clean.

import type { SessionCore } from './core';
import type { Voice } from './voice';

export interface Mic {
  /** Subscribes to the recogniser. Called once, from the Start click. */
  listen(): void;
  /** Adds the privacy-log row the first time the recogniser really listens. */
  noteSpeech(): void;
  /** The microphone button. */
  toggle(): void;
  /**
   * Stops listening and gives back every pause this session holds on the shared recogniser.
   * `keepLastWords`: the words it was still holding go into the transcript (the report wants
   * them); otherwise they are dropped.
   */
  shutdown(keepLastWords: boolean): void;
}

function safely(what: string, fn: () => void): void {
  try {
    fn();
  } catch (err) {
    console.warn(`[session] could not ${what}`, err);
  }
}

/**
 * `turns` (v0.3): the turn assembler listens to the words itself; this only keeps the state, the
 * speech-start signal, the button and the shutdown.
 */
export function createMic(core: SessionCore, voice: Voice, onUtterance: (text: string) => void, opts: { turns?: boolean } = {}): Mic {
  const { deps, memory, store } = core;
  const unsubs: (() => void)[] = [];
  let userMuted = false;
  /** True while the recogniser is being stopped for the report. */
  let closing = false;

  function unlisten(): void {
    for (const off of unsubs.splice(0)) off();
  }

  // One row per way of recognising speech, written when the recogniser really listens that way.
  // A restart (the mic button after a refusal) can come back in the other mode: then both
  // happened, and both are logged.
  function noteSpeech(): void {
    if (deps.speech.state !== 'listening') return;
    const mode = deps.speech.local ? 'device' : 'browser-cloud';
    if (memory.speech === mode || memory.speech === 'mixed') return;
    memory.speech = memory.speech === 'none' ? mode : 'mixed';
    if (mode === 'device') core.privacy('device', 'Speech → text', 'your voice (recognised on this computer)');
    else core.privacy('cloud', 'Speech → text', "your voice (your browser's online speech service)");
  }

  function listen(): void {
    if (opts.turns) {
      unsubs.push(deps.speech.on('state', () => {
        if (!core.alive()) return;
        noteSpeech();
        core.refreshMic();
      }));
      return;
    }
    unsubs.push(
      deps.speech.on('interim', (text) => {
        if (!core.live() || store.get().mic === 'zh') return;
        // Decides barge-in, and notices when the "words" are the interviewer's own voice.
        const echo = voice.echoes(text);
        voice.heard('interim', text);
        if (!echo) store.patch({ liveCaption: text });
      }),
      deps.speech.on('final', (utterance) => {
        if (!core.live()) return;
        // The microphone heard the interviewer (headphones ticked, loudspeaker on): not a line of theirs.
        const echo = voice.echoes(utterance.text);
        voice.heard('final', utterance.text);
        store.patch({ liveCaption: '' });
        if (echo) return;
        if (closing) {
          // Stopping the recogniser hands over the words it was still holding. They belong in the
          // transcript, but the interview is over: no classification, no reply, no tip.
          if (utterance.text.trim() !== '') core.addLine({ who: 'you', text: utterance.text.trim() });
          return;
        }
        onUtterance(utterance.text);
      }),
      deps.speech.on('speechStart', () => {
        if (!core.live()) return;
        // Only "someone is making sound": barge-in needs words, see voice.heard('interim').
        voice.heard('start');
      }),
      deps.speech.on('state', () => {
        if (!core.alive()) return;
        noteSpeech();
        core.refreshMic();
      }),
    );
  }

  function toggle(): void {
    if (!core.live()) return;
    const state = deps.speech.state;
    // 'starting': the permission prompt is still open. A click on the pill must not count as
    // "mute", or the microphone would stay silent once the candidate allows it.
    if (state === 'unsupported' || state === 'starting') return;
    if (state === 'denied' || state === 'error' || state === 'off') {
      // The permission may have been fixed in the browser since; this click may ask again.
      // Not while the interviewer is speaking or Chinese help is held: a fresh start would
      // drop the pause that keeps the recogniser from hearing them.
      if (voice.speaking || store.get().mic === 'zh') return;
      if (state === 'denied') {
        // A blocked recogniser only asks again after a full stop.
        safely('reset the microphone', () => deps.speech.stop());
        userMuted = false;
        core.setMic({ userMuted });
      }
      Promise.resolve().then(() => deps.speech.start())
        .catch((err: unknown) => { console.warn('[session] could not start the microphone', err); });
      return;
    }
    userMuted = !userMuted;
    safely('switch the microphone', () => (userMuted ? deps.speech.pause('user') : deps.speech.resume('user')));
    if (userMuted) store.patch({ liveCaption: '' });
    core.setMic({ userMuted });
  }

  function shutdown(keepLastWords: boolean): void {
    if (!keepLastWords) unlisten();
    closing = true;
    // Stop listening first, then hand back the pauses, so the shared recogniser does not wake up
    // for a moment in between.
    safely('stop the microphone', () => deps.speech.stop());
    closing = false;
    unlisten();
    voice.release();
    if (userMuted) {
      userMuted = false;
      safely('release the microphone', () => deps.speech.resume('user'));
    }
  }

  return { listen, noteSpeech, toggle, shutdown };
}
