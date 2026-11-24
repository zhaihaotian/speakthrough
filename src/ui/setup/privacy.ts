// The privacy summary next to Start. Every sentence here must be true in the mode it is shown for
// (CLAUDE.md rules 8 and 9): what leaves the device is fixed by the app, and this text only reports it.

import type { InterviewMode, OnDeviceState, Settings } from '@/contracts';
import type { SpeechStatus } from './readiness';

export type PrivacyMode =
  | 'private'   // the on-device model is available and the user chose Private
  | 'hybrid'    // the on-device model is available and the user chose Hybrid
  | 'cloud'     // no usable on-device model; the user chose Hybrid, which is the cloud-mode consent
  | 'checking'  // still probing for the model
  | 'unchosen'  // the user has not chosen how the interviewer runs (or must choose again)
  | 'blocked';  // Private was chosen, but the on-device model is not usable now

interface ModeInput {
  state: OnDeviceState;
  checking: boolean;
}

export function privacyMode(
  model: ModeInput,
  settings: Pick<Settings, 'cloudModeAccepted' | 'interviewMode'>,
): PrivacyMode {
  const { interviewMode, cloudModeAccepted } = settings;
  if (model.state === 'available') return interviewMode ?? 'unchosen';
  // Before the first answer nothing is decided, not even by an agreement from an earlier visit:
  // the model may have arrived since, and then the choice means something else.
  if (model.checking) return 'checking';
  if (interviewMode === 'private') return 'blocked';
  // Without the model, Hybrid is cloud mode: it counts only with the consent given in that situation.
  return interviewMode === 'hybrid' && cloudModeAccepted ? 'cloud' : 'unchosen';
}

/**
 * Which mode card shows as chosen. Hybrid on a laptop whose model went away is shown unchosen until
 * it is chosen again, because choosing it there is the cloud-mode consent.
 */
export function shownMode(model: ModeInput, settings: Pick<Settings, 'cloudModeAccepted' | 'interviewMode'>): InterviewMode | null {
  if (model.checking) return settings.interviewMode;
  const mode = privacyMode(model, settings);
  if (mode === 'private') return 'private';
  if (mode === 'hybrid' || mode === 'cloud') return 'hybrid';
  return null;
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

const PRIVATE_VOICE = "The interviewer speaks with the browser's own voice: no interviewer line is sent to the cloud voice.";
const CLOUD_VOICE = "The natural voice is made in the cloud from the interviewer's lines, which can quote your code.";

const LABEL: Record<PrivacyMode, string> = {
  private: 'Private mode', hybrid: 'Hybrid mode', cloud: 'Cloud mode', checking: 'Checking', unchosen: 'Not chosen', blocked: 'Not ready',
};

export function privacySummary({ mode, speech, voice, noModelHere = false }: PrivacyInput): PrivacySummary {
  const label = LABEL[mode];
  if (mode === 'checking') {
    return { mode, label, lines: ['Checking whether this laptop can run the interviewer itself…'] };
  }
  if (mode === 'unchosen') {
    return { mode, label, lines: ['Choose how the interviewer runs; this summary then says where your words go.'] };
  }
  if (mode === 'blocked') {
    return {
      mode,
      label,
      lines: [noModelHere
        ? 'Private mode needs the on-device model, and this laptop cannot run it. Choose Hybrid to start.'
        : 'Private mode needs the on-device model, which is not ready yet. Get it under “Get ready”, or choose Hybrid.'],
    };
  }

  const lines: string[] = [];
  if (mode === 'private') {
    lines.push('The interviewer runs on this laptop with Gemini Nano: what you say and type, and your code, are processed here.');
  } else if (mode === 'hybrid') {
    lines.push("For each thing you say, its text, your code and your test results are sent to Gemini in the cloud, which writes the interviewer's replies.");
  } else {
    // Cloud mode also covers a model that is downloadable, downloading or slow to start: only say
    // "has no model" when that is known for a fact.
    lines.push(noModelHere
      ? "This laptop has no on-device model, so what you say and type, your code and your test results are sent to Gemini in the cloud for the interviewer's replies."
      : "Without a ready on-device model, what you say and type, your code and your test results are sent to Gemini in the cloud for the interviewer's replies.");
  }
  const voiceNote = voiceLine(speech);
  if (voiceNote) lines.push(voiceNote);
  // Scoped to what you say, type and code: the natural voice (below) is a separate cloud use.
  if (mode === 'private') lines.push(`Of what you say, type and code, two things go to the cloud: ${REVIEW}; and ${REPORT_AFTER_APPROVAL}.`);
  else if (mode === 'hybrid') lines.push(`Also sent: ${REVIEW}; and ${REPORT_AFTER_APPROVAL}.`);
  else lines.push(`One thing still waits for you: ${REPORT_AFTER_APPROVAL}.`);
  // Lead decision 1: Private mode never gives a line to the cloud voice, whatever is stored; Hybrid
  // and cloud mode give it every line, lines that quote the candidate's code included.
  if (mode === 'private') lines.push(PRIVATE_VOICE);
  else if (voice === 'cloud') lines.push(CLOUD_VOICE);
  return { mode, label, lines };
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

export const CHOOSE_MODE = 'Choose how the interviewer runs.';

/** The step that makes Private possible, worded as something the user can do in this state. */
function privateStep(modelState: OnDeviceState, downloading: boolean): string {
  if (downloading || modelState === 'downloading') return 'wait for the model download to finish, or choose Hybrid';
  switch (modelState) {
    case 'downloadable': return 'download the on-device model, or choose Hybrid';
    case 'not_responding': return 'retry the on-device model, or choose Hybrid';
    default: return 'choose Hybrid (Private needs an on-device model)';
  }
}

/** What still has to happen before Start is enabled, as one sentence; null when nothing is missing. */
export function startBlocker({ hasProblem, problemLoading = false, mode, modelState, downloading = false }: BlockerInput): string | null {
  const modeReady = mode === 'private' || mode === 'hybrid' || mode === 'cloud';
  if (hasProblem && modeReady) return null;
  if (!hasProblem && problemLoading) return 'Loading your saved problems…';
  if (mode === 'checking') return hasProblem ? 'Checking this laptop…' : 'Pick a problem. Checking this laptop…';
  if (mode === 'unchosen') return hasProblem ? CHOOSE_MODE : 'To start: pick a problem, and choose how the interviewer runs.';
  if (mode === 'blocked') {
    const step = privateStep(modelState, downloading);
    return hasProblem ? `To start: ${step}.` : `To start: pick a problem, and ${step}.`;
  }
  return 'To start: pick a problem.';
}
