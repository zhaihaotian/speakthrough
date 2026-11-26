import { useId } from 'react';
import type { Settings } from '@/contracts';
import { cloudConsentLabel } from './readiness/ModelRow';
import type { OnDeviceModel, SpeechStatus } from './readiness';
import { CLOUD_MISS, zhHelpLine } from './privacy';

/**
 * The sentence about the voice in this block. The plain claim is only made when recognition
 * really runs on this device; the app's own audio (hearing, the Chinese hold) never leaves it. The
 * TEXT of a Chinese help request does go to the cloud since wave 12 (zhHelpLine).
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

/** `nanoHere`: the on-device model is available, so it answers Chinese help when the cloud does not. */
export function hybridCopy(speech: SpeechStatus, nanoHere = true): string {
  // Wave 11, lead decision 3: since wave 10 a cloud miss is asked again, and with no answer the
  // interviewer says nothing and one system line says so; built-in replies no longer take over.
  return "A larger Gemini model in the cloud writes the interviewer's replies. For each thing you say, the text of it, "
    + `your code and your test results are sent to Google. ${zhHelpLine(nanoHere)} ${hybridVoice(speech)} ${CLOUD_MISS}`;
}

interface ModeChooserProps {
  model: OnDeviceModel;
  speech: SpeechStatus;
  settings: Pick<Settings, 'cloudModeAccepted'>;
  onChange(patch: Partial<Settings>): void;
}

/**
 * "How the interviewer runs" (wave 11, lead decision 1): one way, so this is text, not a choice.
 * Only when the on-device model is known not to be usable does it hold a control: the cloud-mode
 * agreement, which Start waits for.
 */
export function ModeChooser({ model, speech, settings, onChange }: ModeChooserProps) {
  const id = useId();
  const titleId = `${id}-title`;
  const cloudMode = !model.checking && model.state !== 'available';
  return (
    <section className="mode-chooser" aria-labelledby={titleId}>
      <h3 id={titleId} className="mode-chooser-title">How the interviewer runs</h3>
      <div className="mode-info">
        <p className="mode-text">{hybridCopy(speech, model.state === 'available')}</p>
        {cloudMode && (
          <label className="mode-consent">
            <input
              type="checkbox"
              checked={settings.cloudModeAccepted}
              onChange={(event) => onChange({ cloudModeAccepted: event.target.checked })}
            />
            <span>
              <span className="badge cloud">Cloud mode</span> {cloudConsentLabel(model.state)}
            </span>
          </label>
        )}
      </div>
    </section>
  );
}
