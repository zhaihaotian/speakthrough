// The privacy summary next to Start. Every sentence here must be true in the mode it is shown for
// (CLAUDE.md rules 8 and 9): what leaves the device is fixed by the app, and this text only reports it.

import type { OnDeviceState, Settings } from '@/contracts';
import type { SpeechStatus } from './readiness';

export type PrivacyMode =
  | 'device'    // the on-device model is available: private data stays here
  | 'cloud'     // no usable on-device model and the user agreed to cloud mode
  | 'checking'  // still probing, and no cloud consent to fall back on
  | 'blocked';  // no usable on-device model and no consent: cannot start

export function privacyMode(model: { state: OnDeviceState; checking: boolean }, cloudModeAccepted: boolean): PrivacyMode {
  if (model.state === 'available') return 'device';
  // Before the first answer nothing is decided, not even by an agreement from an earlier visit:
  // the model may have arrived since, and then nothing should go to the cloud.
  if (model.checking) return 'checking';
  return cloudModeAccepted ? 'cloud' : 'blocked';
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
  /** Known for a fact that this browser or device has no on-device model (only read while blocked). */
  noModelHere?: boolean;
}

/** Where the candidate's voice becomes text. null = cannot say yet, or there is no speech at all. */
function voiceLine(speech: SpeechStatus, mode: 'device' | 'cloud'): string | null {
  switch (speech) {
    case 'ready':
      return mode === 'cloud'
        ? 'Your voice itself is turned into text on this laptop; only the text is sent.'
        : null; // already covered by the first sentence in device mode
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

const REPORT_AFTER_APPROVAL = 'the final report, only after you approve exactly what is sent';

export function privacySummary({ mode, speech, voice, noModelHere = false }: PrivacyInput): PrivacySummary {
  if (mode === 'checking') {
    return { mode, label: 'Checking', lines: ['Checking whether this laptop can run the interviewer itself…'] };
  }
  if (mode === 'blocked') {
    return {
      mode,
      label: 'Not ready',
      lines: [noModelHere
        ? 'The interviewer cannot run on this laptop itself. Under “Get ready” you can agree to run it in the cloud; this summary then says where your words go.'
        : 'Choose how the interviewer runs under “Get ready”: on this laptop, or in the cloud with your agreement. This summary then says where your words go.'],
    };
  }

  const lines: string[] = [];
  if (mode === 'device') {
    // Only claim the voice itself stays here when speech recognition really runs on the device.
    lines.push(speech === 'ready'
      ? 'Your voice, what you type and your code are processed on this laptop while you practice.'
      : 'What you say and type, and your code, are processed by the model on this laptop while you practice.');
    const voiceNote = voiceLine(speech, mode);
    if (voiceNote) lines.push(voiceNote);
    // "Of these": the sentence is about the voice, the typing and the code named just before it.
    lines.push(`Of these, two things go to the cloud: your code with the problem once it passes every hidden test, for a complexity review; and ${REPORT_AFTER_APPROVAL}.`);
  } else {
    lines.push('What you say and type, and your code, are sent to Gemini in the cloud so the interviewer can respond.');
    const voiceNote = voiceLine(speech, mode);
    if (voiceNote) lines.push(voiceNote);
    lines.push(`One thing still waits for you: ${REPORT_AFTER_APPROVAL}.`);
  }
  if (voice === 'cloud') {
    lines.push("The natural voice is made in the cloud from the interviewer's lines.");
  }
  return { mode, label: mode === 'device' ? 'On-device mode' : 'Cloud mode', lines };
}

interface BlockerInput {
  hasProblem: boolean;
  /** The remembered problem is one of the user's own and the archive has not answered yet. */
  problemLoading?: boolean;
  mode: PrivacyMode;
  modelState: OnDeviceState;
  /** A download started from this screen is running. */
  downloading?: boolean;
}

/** The step that settles the mode, worded as something the user can do in this state. */
function modeStep(modelState: OnDeviceState, downloading: boolean): string {
  if (downloading || modelState === 'downloading') return 'wait for the download to finish, or tick the cloud mode box';
  switch (modelState) {
    case 'downloadable': return 'download the on-device model or tick the cloud mode box';
    case 'not_responding': return 'retry the on-device model, or tick the cloud mode box';
    default: return 'tick the cloud mode box under “Get ready”';
  }
}

/** What still has to happen before Start is enabled, as one sentence; null when nothing is missing. */
export function startBlocker({ hasProblem, problemLoading = false, mode, modelState, downloading = false }: BlockerInput): string | null {
  const modeReady = mode === 'device' || mode === 'cloud';
  if (hasProblem && modeReady) return null;
  if (!hasProblem && problemLoading) return 'Loading your saved problems…';
  if (mode === 'checking') return hasProblem ? 'Checking this laptop…' : 'Pick a problem. Checking this laptop…';
  const step = modeStep(modelState, downloading);
  if (!hasProblem && !modeReady) return `To start: pick a problem, and ${step}.`;
  if (!hasProblem) return 'To start: pick a problem.';
  return `To start: ${step}.`;
}
