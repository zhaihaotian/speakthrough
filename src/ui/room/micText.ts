// What the room says about the microphone: the pill, the hint next to it, the line on the
// start overlay and the on/off switch. The session view has one 'off' for a microphone that has
// not started, whatever the reason; the browser's permission state tells the reasons apart.

import type { MicView, SessionStatus } from '@/contracts';

/** What the browser says about the microphone permission; 'unknown' when it cannot be asked. */
export type MicPermission = 'granted' | 'prompt' | 'denied' | 'unknown';

export interface PillText {
  /** Modifier class on `.pill` (theme.css): listening, speaking, zh, quiet, thinking or ''. */
  cls: string;
  text: string;
  title: string;
  /** What the candidate can do about a microphone that is not working; null when nothing needs doing. */
  hint: string | null;
}

const TYPE_INSTEAD = 'You can also type what you want to say in the box next to this.';
const ALLOW_HINT = 'Allow the microphone in the address bar, or type instead.';
const BLOCKED_HINT = 'Allow it in the address bar, then press 🎙. Or type instead.';

/**
 * The microphone is wanted but not running. The view only says 'off' (not started) or 'denied'
 * (refused), so the browser's own permission state decides which instruction is the true one.
 */
function micTrouble(mic: 'off' | 'denied', permission: MicPermission): PillText {
  if (permission === 'granted') {
    return mic === 'denied'
      ? {
        cls: 'quiet', text: 'Mic off', hint: 'The microphone is allowed now. Press 🎙 to turn it on.',
        title: 'The browser now allows the microphone, but it has not been started again yet.',
      }
      : {
        cls: 'quiet', text: 'Mic off', hint: 'Press 🎙 to turn it on, or type instead.',
        title: `The microphone is allowed but not running. ${TYPE_INSTEAD}`,
      };
  }
  if (permission === 'denied') {
    return {
      cls: 'quiet', text: 'Microphone blocked', hint: BLOCKED_HINT,
      title: `This site is not allowed to use the microphone. Change that from the icon at the left of the address bar. ${TYPE_INSTEAD}`,
    };
  }
  if (mic === 'denied') {
    return permission === 'prompt'
      ? {
        cls: 'quiet', text: 'Mic not allowed yet', hint: 'Press 🎙 to be asked again, or type instead.',
        title: `The browser's microphone question was closed without an answer. ${TYPE_INSTEAD}`,
      }
      : {
        cls: 'quiet', text: 'Microphone blocked', hint: BLOCKED_HINT,
        title: `The browser did not allow the microphone. ${TYPE_INSTEAD}`,
      };
  }
  return permission === 'prompt'
    ? {
      cls: 'quiet', text: 'Mic not allowed yet', hint: ALLOW_HINT,
      title: `Your browser is asking whether this site may use the microphone. ${TYPE_INSTEAD}`,
    }
    : {
      cls: 'quiet', text: 'Mic off', hint: 'If your browser asks, allow the microphone. Or type instead.',
      title: `The microphone has not started. ${TYPE_INSTEAD}`,
    };
}

/**
 * While the interviewer speaks or thinks, the view does not say what the microphone is doing.
 * The opening line is exactly when an unanswered permission question sits in the address bar, so
 * the browser's answer alone decides the hint here.
 */
function busyHint(permission: MicPermission): string | null {
  if (permission === 'prompt') return ALLOW_HINT;
  if (permission === 'denied') return 'Microphone blocked. Allow it in the address bar, or type instead.';
  return null;
}

function livePill(mic: MicView, speechLocal: boolean, permission: MicPermission): PillText {
  switch (mic) {
    case 'listening':
      return {
        cls: 'listening',
        text: 'Listening',
        title: speechLocal
          ? 'Speech is turned into text on this device.'
          : "Speech is turned into text by your browser's speech service.",
        hint: null,
      };
    case 'speaking':
      return {
        cls: 'speaking', text: 'Interviewer speaking', title: 'The interviewer is speaking.', hint: busyHint(permission),
      };
    case 'thinking':
      return {
        cls: 'thinking', text: 'Thinking…', title: 'The interviewer is working out a reply.', hint: busyHint(permission),
      };
    case 'zh':
      return { cls: 'zh', text: 'Listening for Chinese', title: 'The interviewer does not hear this.', hint: null };
    case 'unsupported':
      return {
        cls: 'quiet',
        text: 'No speech recognition: type instead',
        title: 'This browser has no speech recognition. Type what you want to say.',
        hint: null,
      };
    case 'muted':
      return { cls: '', text: 'Mic off', title: 'You turned the microphone off. You can type instead.', hint: null };
    case 'denied':
    case 'off':
      return micTrouble(mic, permission);
  }
}

/** The microphone states in which an open turn means the candidate has the floor. */
const TURN_MICS: ReadonlySet<MicView> = new Set<MicView>(['listening', 'speaking', 'thinking']);

/** v0.3: a candidate turn is open, so the interviewer waits for it to end. */
function openTurnPill(speechLocal: boolean): PillText {
  return {
    cls: 'listening',
    text: 'listening…',
    title: `The interviewer waits until you finish. ${speechLocal
      ? 'Speech is turned into text on this device.'
      : "Speech is turned into text by your browser's speech service."}`,
    hint: null,
  };
}

export function micPill(
  mic: MicView, status: SessionStatus, speechLocal: boolean, permission: MicPermission = 'unknown', turnOpen = false,
): PillText {
  if (status === 'finishing' || status === 'ended') {
    return { cls: '', text: 'Interview ended', title: 'The microphone is off.', hint: null };
  }
  if (status === 'idle') {
    return { cls: '', text: 'Mic off', title: 'The microphone turns on when you start the interview.', hint: null };
  }
  const pill = turnOpen && status === 'live' && TURN_MICS.has(mic) ? openTurnPill(speechLocal) : livePill(mic, speechLocal, permission);
  // While the room is still getting ready there is nothing to press yet: the overlay explains.
  return status === 'preparing' ? { ...pill, hint: null } : pill;
}

/** The microphone line of the "Getting ready…" list on the start overlay. */
export function micStartLine(mic: MicView, permission: MicPermission): string {
  if (mic === 'unsupported') return 'No speech recognition in this browser: you can type your answers instead';
  if (mic === 'denied' || (mic === 'off' && permission === 'denied')) {
    return 'Microphone blocked: you can type your answers instead';
  }
  if (mic === 'off' || mic === 'muted') {
    return permission === 'prompt'
      ? "Waiting for the microphone: choose Allow in your browser's question. Without it the interview still starts, and you can type instead."
      : 'Starting the microphone…';
  }
  return 'Microphone is on';
}

/**
 * The position of the on/off switch, when the view says it for certain. While the interviewer
 * speaks or thinks (or Chinese help is held) the view only says that, so the answer is null and
 * the caller keeps showing the last position it knew: a microphone the user turned off must not
 * read "On" each time the interviewer talks. A microphone the browser has not allowed is off.
 */
export function micSwitch(mic: MicView, permission: MicPermission = 'unknown'): boolean | null {
  switch (mic) {
    case 'listening':
      return true;
    case 'muted':
    case 'off':
    case 'denied':
    case 'unsupported':
      return false;
    case 'speaking':
    case 'thinking':
    case 'zh':
      return permission === 'prompt' || permission === 'denied' ? false : null;
  }
}

/** What a live room has learnt about the switch for the interviewer's later turns. */
export type SwitchMemory = 'on' | 'off' | 'unavailable';

/**
 * What the view says now that is worth remembering for the interviewer's turns, or null. Before
 * the start the microphone is simply not running yet. A microphone that is off while the browser
 * has not allowed it (or has not said yet) is off for a reason that goes away by itself: once the
 * user allows it, the session listens. The user's own "off" and a browser without speech
 * recognition last, whatever the permission.
 */
export function micSwitchToRemember(status: SessionStatus, mic: MicView, permission: MicPermission): SwitchMemory | null {
  if (status !== 'live') return null;
  switch (mic) {
    case 'listening':
      return 'on';
    case 'muted':
      return 'off';
    case 'unsupported':
      return 'unavailable';
    case 'off':
    case 'denied':
      return permission === 'granted' ? 'off' : null;
    case 'speaking':
    case 'thinking':
    case 'zh':
      return null;
  }
}
