import { useId } from 'react';
import type { InterviewMode, OnDeviceState, Settings } from '@/contracts';
import { cloudConsentLabel } from './readiness/ModelRow';
import type { OnDeviceModel, SpeechStatus } from './readiness';
import { shownMode } from './privacy';

const NO_MODEL: ReadonlySet<OnDeviceState> = new Set<OnDeviceState>(['unsupported', 'unavailable']);

/**
 * The sentence about the voice on the Hybrid card. The plain claim is only made when recognition
 * really runs on this device; the app's own audio (hearing, the Chinese hold) never leaves it.
 */
function hybridVoice(speech: SpeechStatus): string {
  switch (speech) {
    case 'ready':
    case 'unsupported':
      return 'Your voice is never sent: it is heard on this device.';
    case 'online':
      return "The app never sends your voice, but this browser's online speech service turns it into text for the captions.";
    case 'checking':
      return 'The app never sends your voice: it is heard on this device.';
    default:
      return "The app never sends your voice: it is heard on this device. Until the English speech pack is installed, the browser's online speech service may turn it into text.";
  }
}

function privateVoice(speech: SpeechStatus): string {
  if (speech === 'ready' || speech === 'unsupported' || speech === 'checking') return 'What you say and type stays here.';
  return "What you type stays here; what you say stays here once the English speech pack is installed (until then the browser's online speech service turns it into text).";
}

export function hybridCopy(speech: SpeechStatus): string {
  // Wave 4, lead decision 1: when the cloud misses, layer 1's line answers (Gemini Nano does not
  // word replies), with or without an on-device model, so the model state no longer changes this.
  return "A larger Gemini model in the cloud writes the interviewer's replies. For each thing you say, the text of it, "
    + `your code and your test results are sent to Google. ${hybridVoice(speech)} If the cloud is slow or offline, the built-in replies take over.`;
}

/** The Private card's sentence about the voice (lead decision 2: a voice on this device, or text only). */
function privateSpeaks(deviceVoice: boolean | null): string {
  if (deviceVoice === true) return 'It speaks with a voice on this device.';
  if (deviceVoice === false) return 'This browser has no voice on this device, so the interviewer is text only in this mode.';
  return 'It speaks only with a voice on this device, or shows its lines as text if there is none.';
}

export function privateCopy(speech: SpeechStatus, deviceVoice: boolean | null = null): string {
  // "where it can": hearing needs Nano to take audio, which not every machine with Nano does.
  return "The interviewer's replies come from built-in rules that read your code and the test results. No AI model writes them, "
    + 'and nothing you say or type leaves this device for them. Gemini Nano on this device hears each turn where it can, '
    + `helps with Chinese and coaches your English. ${privateSpeaks(deviceVoice)} ${privateVoice(speech)} Your code is sent once for a `
    + 'complexity check after it passes every hidden test, and the final report is sent only if you confirm.';
}

/** Why Private cannot be chosen right now; null when it can. */
export function privateReason(model: Pick<OnDeviceModel, 'state' | 'checking' | 'downloading'>): string | null {
  if (model.state === 'available') return null;
  if (model.checking) return 'Checking whether this laptop has the on-device model…';
  if (model.downloading || model.state === 'downloading') return 'Available once the on-device model has downloaded.';
  if (model.state === 'downloadable') return 'Needs the on-device model: download it under “Get ready”.';
  if (model.state === 'not_responding') return 'The on-device model did not answer. Retry it under “Get ready”.';
  return 'This laptop cannot run the on-device model.';
}

interface ModeChooserProps {
  model: OnDeviceModel;
  speech: SpeechStatus;
  settings: Pick<Settings, 'cloudModeAccepted' | 'interviewMode'>;
  /** speaker.deviceVoice(); null while unknown. */
  deviceVoice?: boolean | null;
  onChange(patch: Partial<Settings>): void;
}

/** Two cards: where the interviewer's brain runs. Nothing is chosen until the user picks. */
export function ModeChooser({ model, speech, settings, deviceVoice = null, onChange }: ModeChooserProps) {
  const name = useId();
  const chosen = shownMode(model, settings);
  // Known for a fact that there is no model here: only Hybrid is offered.
  const noModel = !model.checking && NO_MODEL.has(model.state);
  const cloudMode = !model.checking && model.state !== 'available';
  const reason = privateReason(model);

  const choose = (mode: InterviewMode) => {
    // Without a usable model, choosing Hybrid is the cloud-mode consent (the card says so).
    if (mode === 'hybrid' && cloudMode) onChange({ interviewMode: 'hybrid', cloudModeAccepted: true });
    else onChange({ interviewMode: mode });
  };

  const card = (mode: InterviewMode, title: string, body: string, extra: { badge?: string; disabledReason?: string | null; consent?: string }) => {
    const on = chosen === mode;
    const disabled = Boolean(extra.disabledReason);
    const descId = `${name}-${mode}-desc`;
    const titleId = `${name}-${mode}-title`;
    return (
      <label className={`mode-card${on ? ' on' : ''}${disabled ? ' disabled' : ''}`}>
        <input
          type="radio"
          name={name}
          value={mode}
          checked={on}
          disabled={disabled}
          aria-labelledby={titleId}
          aria-describedby={descId}
          onChange={() => choose(mode)}
        />
        <span className="mode-head">
          <span id={titleId} className="mode-title">{title}</span>
          {extra.badge && <span className="badge plain mode-rec">{extra.badge}</span>}
        </span>
        <span id={descId} className="mode-body">
          <span className="mode-text">{body}</span>
          {extra.consent && (
            <span className="mode-consent">
              <span className="badge cloud">Cloud mode</span> Choosing Hybrid here is your agreement: {extra.consent}
            </span>
          )}
          {extra.disabledReason && <span className="mode-reason">{extra.disabledReason}</span>}
        </span>
      </label>
    );
  };

  return (
    <fieldset className="mode-chooser">
      <legend>How the interviewer runs</legend>
      <div className="mode-cards">
        {card('hybrid', 'Hybrid', hybridCopy(speech), {
          badge: 'Recommended',
          ...(cloudMode ? { consent: cloudConsentLabel(model.state) } : {}),
        })}
        {!noModel && card('private', 'Private', privateCopy(speech, deviceVoice), { disabledReason: reason })}
      </div>
    </fieldset>
  );
}
