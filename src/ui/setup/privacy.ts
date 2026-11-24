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

/**
 * Lead decision 7 (wave 5): in Private mode the replies are layer 1's until the code passes; then
 * the cloud's code check (reviewCode, cloud only by design) may give the follow-up its first
 * sentence, and pickFollowUp runs on Gemini Nano. Shared by the Private card and this summary.
 */
export const FOLLOW_UP_START = 'One sentence from that check can start the follow-up question.';

// "can help pick": Nano is asked only when there are two or more candidates, and a miss keeps the
// first one (wave 5 ui-review m1), so it is not always involved.
export const PRIVATE_FOLLOW_UP = 'One sentence from that check can start the follow-up question, and Gemini Nano on this device '
  + "can help pick that question from the problem's own list.";

const REVIEW = 'your code with the problem once it passes every hidden test, for a complexity check';
const REPORT_AFTER_APPROVAL = 'the final report, only after you approve exactly what is sent';

const CLOUD_VOICE = "The natural voice is made in the cloud from the interviewer's lines, which can quote your code.";

/**
 * Lead decision 2 (wave 4): Private mode speaks only with a voice that runs on the device, or not at
 * all. Many browsers (Linux Chrome) have only online voices, so the sentence follows what the
 * speaker found, and claims nothing while it is still looking.
 */
export function privateVoiceLine(deviceVoice: boolean | null): string {
  if (deviceVoice === true) return 'The interviewer speaks with a voice on this device: no interviewer line is sent to an online voice.';
  if (deviceVoice === false) {
    return 'This browser has no voice on this device, so the interviewer is text only in Private mode: its lines are shown, not read aloud.';
  }
  return 'The interviewer speaks only with a voice on this device; if this browser has none, its lines are shown as text.';
}

/** Hybrid and cloud mode may use an online browser voice; say so when it is the only kind here. */
export const ONLINE_BROWSER_VOICE = 'This browser has no voice on this device, so the instant browser voice is an online voice: '
  + 'the text of each line is sent to a speech service.';

/**
 * A device voice existing does not mean the instant browser voice is one: the speaker prefers an
 * en-US voice, which can be an online one (pickVoice), and Setup cannot see which it will pick.
 */
export const MAY_BE_ONLINE_VOICE = 'The instant browser voice can be an online voice: then the text of each line is sent to a speech service.';

const LABEL: Record<PrivacyMode, string> = {
  private: 'Private mode', hybrid: 'Hybrid mode', cloud: 'Cloud mode', checking: 'Checking', unchosen: 'Not chosen', blocked: 'Not ready',
};

export function privacySummary({ mode, speech, voice, noModelHere = false, deviceVoice = null }: PrivacyInput): PrivacySummary {
  const label = LABEL[mode];
  if (mode === 'checking') {
    // "run the interviewer itself" is no longer true (wave 4, decision 1): the model makes Private possible.
    return { mode, label, lines: ['Checking whether this laptop can run Private mode…'] };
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
    // Wave 4, lead decision 1: Gemini Nano does not word replies; layer 1's rules do.
    // Decision 7 (wave 5): only until the pass; the cloud check's sentence may start the follow-up.
    lines.push("Until your code passes every hidden test, the interviewer's replies come from built-in rules, and no AI model writes them.");
  } else if (mode === 'hybrid') {
    lines.push("For each thing you say, its text, your code and your test results are sent to Gemini in the cloud, which writes the interviewer's replies. "
      + 'When the cloud is slow, the built-in replies take over.');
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
  if (mode === 'private') {
    lines.push(`Of what you say, type and code, two things go to the cloud: ${REVIEW}; and ${REPORT_AFTER_APPROVAL}.`);
    lines.push(PRIVATE_FOLLOW_UP);
  }
  else if (mode === 'hybrid') lines.push(`Also sent: ${REVIEW}; and ${REPORT_AFTER_APPROVAL}.`);
  else lines.push(`One thing still waits for you: ${REPORT_AFTER_APPROVAL}.`);
  // Lead decision 1: Private mode never gives a line to the cloud voice, whatever is stored; Hybrid
  // and cloud mode give it every line, lines that quote the candidate's code included.
  if (mode === 'private') lines.push(privateVoiceLine(deviceVoice));
  else if (voice === 'cloud') lines.push(CLOUD_VOICE);
  else if (deviceVoice === false) lines.push(ONLINE_BROWSER_VOICE);
  else lines.push(MAY_BE_ONLINE_VOICE);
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
