// The privacy summary next to Start. Every sentence here must be true in the mode it is shown for
// (CLAUDE.md rules 8 and 9): what leaves the device is fixed by the app, and this text only reports it.

import type { OnDeviceState, Settings } from '@/contracts';
import type { SpeechStatus } from './readiness';

export type PrivacyMode =
  | 'hybrid'    // the on-device model is available: it hears each turn, the cloud writes the replies
  | 'cloud'     // no usable on-device model, and the user agreed to cloud mode
  | 'checking'  // still probing for the model
  | 'unchosen'; // no usable on-device model, and the user has not agreed (or must agree again)

interface ModeInput {
  state: OnDeviceState;
  checking: boolean;
}

export function privacyMode(model: ModeInput, settings: Pick<Settings, 'cloudModeAccepted'>): PrivacyMode {
  if (model.state === 'available') return 'hybrid';
  // Before the first answer nothing is decided, not even by an agreement from an earlier visit:
  // the model may have arrived since, and then there is nothing to agree to.
  if (model.checking) return 'checking';
  // Without the model the interviewer runs in the cloud only with the consent given in that situation.
  return settings.cloudModeAccepted ? 'cloud' : 'unchosen';
}

export interface PrivacySummary {
  mode: PrivacyMode;
  label: string;
  lines: string[];
}

interface PrivacyInput {
  mode: PrivacyMode;
  speech: SpeechStatus;
  voice: Settings['voice'];
  /** Known for a fact that this browser or device has no on-device model. */
  noModelHere?: boolean;
  /** speaker.deviceVoice(): an English voice that runs on this device; null = not known yet. */
  deviceVoice?: boolean | null;
}

/** Where the candidate's voice becomes text. null = nothing to say (no speech, or still checking). */
export function voiceLine(speech: SpeechStatus): string | null {
  switch (speech) {
    case 'ready':
      return 'Your voice never leaves this device: it is turned into text here.';
    case 'installable':
    case 'installing':
      return "Until the English speech pack is installed, your voice is turned into text by the browser's online speech service.";
    case 'online':
      return "Your voice is turned into text by the browser's online speech service, because this browser cannot do that on the device.";
    case 'unknown':
      // The speech module then falls back to the browser's online recogniser.
      return "Speech recognition could not be checked, so if you speak, your voice may be turned into text by the browser's online speech service.";
    default:
      return null;
  }
}

const REVIEW = 'your code with the problem once it passes every hidden test, for a complexity check';
const REPORT_AFTER_APPROVAL = 'the final report, only after you approve exactly what is sent';

const CLOUD_VOICE = "The natural voice is made in the cloud from the interviewer's lines, which can quote your code.";

/** Hybrid and cloud mode may use an online browser voice; say so when it is the only kind here. */
export const ONLINE_BROWSER_VOICE = 'This browser has no voice on this device, so the instant browser voice is an online voice: '
  + 'the text of each line is sent to a speech service.';

/**
 * A device voice existing does not mean the instant browser voice is one: the speaker prefers an
 * en-US voice, which can be an online one (pickVoice), and Setup cannot see which it will pick.
 */
export const MAY_BE_ONLINE_VOICE = 'The instant browser voice can be an online voice: then the text of each line is sent to a speech service.';

const LABEL: Record<PrivacyMode, string> = {
  hybrid: 'Hybrid mode', cloud: 'Cloud mode', checking: 'Checking', unchosen: 'Not agreed yet',
};

/** Wave 11 (lead decision 3): since wave 10 a cloud miss is asked again, then the interviewer stays silent. */
export const CLOUD_MISS = 'If the cloud does not answer in time, the interviewer says nothing and a note on the screen tells you.';

/**
 * Wave 12 (U3): Chinese help's text is no longer kept on the device. `howToSay` is routed
 * PREFER_IN_CLOUD: the cloud first, Gemini Nano on this laptop when the cloud does not answer.
 * Without a usable on-device model there is no fallback, so that half is only said when it is true.
 */
export function zhHelpLine(nanoHere: boolean): string {
  return nanoHere
    ? 'The text of a Chinese help request goes to Gemini in the cloud too; Gemini Nano on this laptop answers it when the cloud does not.'
    : 'The text of a Chinese help request goes to Gemini in the cloud too.';
}

export function privacySummary({ mode, speech, voice, noModelHere = false, deviceVoice = null }: PrivacyInput): PrivacySummary {
  const label = LABEL[mode];
  if (mode === 'checking') {
    return { mode, label, lines: ['Checking whether this laptop can run the on-device model…'] };
  }
  if (mode === 'unchosen') {
    return {
      mode,
      label,
      lines: ['Without a ready on-device model the interviewer runs on Gemini in the cloud, and only if you agree under “How the interviewer runs”.'],
    };
  }

  const lines: string[] = [];
  if (mode === 'hybrid') {
    lines.push("For each thing you say, its text, your code and your test results are sent to Gemini in the cloud, which writes the interviewer's replies. "
      + CLOUD_MISS);
    lines.push(zhHelpLine(true));
  } else {
    // Cloud mode also covers a model that is downloadable, downloading or slow to start: only say
    // "has no model" when that is known for a fact.
    lines.push(noModelHere
      ? "This laptop has no on-device model, so what you say and type, your code and your test results are sent to Gemini in the cloud for the interviewer's replies."
      : "Without a ready on-device model, what you say and type, your code and your test results are sent to Gemini in the cloud for the interviewer's replies.");
    lines.push(zhHelpLine(false));
  }
  const voiceNote = voiceLine(speech);
  if (voiceNote) lines.push(voiceNote);
  // Scoped to what you say, type and code: the natural voice (below) is a separate cloud use.
  if (mode === 'hybrid') lines.push(`Also sent: ${REVIEW}; and ${REPORT_AFTER_APPROVAL}.`);
  else lines.push(`One thing still waits for you: ${REPORT_AFTER_APPROVAL}.`);
  // Lead decision 1 (wave 4): the cloud voice gets every line, lines that quote the candidate's code included.
  if (voice === 'cloud') lines.push(CLOUD_VOICE);
  else if (deviceVoice === false) lines.push(ONLINE_BROWSER_VOICE);
  else lines.push(MAY_BE_ONLINE_VOICE);
  return { mode, label, lines };
}

interface BlockerInput {
  hasProblem: boolean;
  /** The remembered problem is one of the user's own and the archive has not answered yet. */
  problemLoading?: boolean;
  mode: PrivacyMode;
}

/** Without a usable model Start waits for the cloud-mode agreement (wave 11, lead decision 1). */
export const AGREE_CLOUD = 'To start: agree to cloud mode under “How the interviewer runs”.';

/** What still has to happen before Start is enabled, as one sentence; null when nothing is missing. */
export function startBlocker({ hasProblem, problemLoading = false, mode }: BlockerInput): string | null {
  const modeReady = mode === 'hybrid' || mode === 'cloud';
  if (hasProblem && modeReady) return null;
  if (!hasProblem && problemLoading) return 'Loading your saved problems…';
  if (mode === 'checking') return hasProblem ? 'Checking this laptop…' : 'Pick a problem. Checking this laptop…';
  if (mode === 'unchosen') return hasProblem ? AGREE_CLOUD : 'To start: pick a problem, and agree to cloud mode under “How the interviewer runs”.';
  return 'To start: pick a problem.';
}
