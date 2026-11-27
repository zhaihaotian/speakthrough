// What the room says about the microphone: the pill and the hint next to it. The session view has
// one 'off' for a microphone that is not recording, whatever the reason; the browser's permission
// answer tells a blocked microphone apart.

import type { MicView, SessionStatus } from '@/contracts';
import type { PermissionAnswer } from '@/ui/components/permissions';

/** What the browser says about the microphone permission; null before it has answered. */
export type MicPermission = PermissionAnswer | null;

export interface PillText {
  /** Modifier class on `.pill` (theme.css): listening, speaking, zh, quiet, thinking or ''. */
  cls: string;
  text: string;
  title: string;
  /** What the candidate can do about a microphone that is not working; null when nothing needs doing. */
  hint: string | null;
}

const ALLOW = 'Allow the microphone from the icon at the left of the address bar.';

const BLOCKED: PillText = {
  cls: 'quiet', text: 'Microphone blocked', hint: ALLOW, title: 'Chrome does not let this page use the microphone.',
};

/** The microphone is not recording: blocked by the browser, or stopped (unplugged, taken by another app). */
function micTrouble(mic: MicView, permission: MicPermission): PillText {
  if (permission === 'denied' || mic === 'denied') return BLOCKED;
  return {
    cls: 'quiet', text: 'Microphone off', hint: 'Check that the microphone is connected and not used by another app.',
    title: 'The microphone is not recording.',
  };
}

/** While the interviewer speaks or thinks the view does not say what the microphone does: only the browser's answer can. */
function busyHint(permission: MicPermission): string | null {
  return permission === 'denied' ? `Microphone blocked. ${ALLOW}` : null;
}

/** A candidate turn is open, so the interviewer waits for it to end. */
const OPEN_TURN: PillText = { cls: 'listening', text: 'listening…', title: 'The interviewer waits until you finish.', hint: null };

function livePill(mic: MicView, permission: MicPermission, turnOpen: boolean): PillText {
  switch (mic) {
    case 'listening':
      return turnOpen ? OPEN_TURN : { cls: 'listening', text: 'Listening', title: 'Speak when you are ready.', hint: null };
    case 'speaking':
      return turnOpen
        ? { ...OPEN_TURN, hint: busyHint(permission) }
        : { cls: 'speaking', text: 'Interviewer speaking', title: 'The microphone waits while the interviewer speaks.', hint: busyHint(permission) };
    case 'thinking':
      return turnOpen
        ? { ...OPEN_TURN, hint: busyHint(permission) }
        : { cls: 'thinking', text: 'Thinking…', title: 'The interviewer is working out a reply.', hint: busyHint(permission) };
    case 'zh':
      return { cls: 'zh', text: 'Listening for Chinese', title: 'The interviewer does not hear this.', hint: null };
    default:
      return micTrouble(mic, permission);
  }
}

export function micPill(mic: MicView, status: SessionStatus, permission: MicPermission = null, turnOpen = false): PillText {
  if (status === 'finishing' || status === 'ended') {
    return { cls: '', text: 'Interview ended', title: 'The microphone is off.', hint: null };
  }
  if (status !== 'live') {
    return { cls: '', text: 'Starting…', title: 'The microphone opens as the interview starts.', hint: null };
  }
  return livePill(mic, permission, turnOpen);
}
