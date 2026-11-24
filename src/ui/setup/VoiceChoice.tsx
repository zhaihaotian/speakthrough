import { useId } from 'react';
import type { Settings } from '@/contracts';

type Voice = Settings['voice'];

interface VoiceOption {
  value: Voice;
  label: string;
  hint: string;
}

// Hybrid and cloud mode give every interviewer line to the cloud voice, lines that quote the
// candidate's code included (lead decision 1), so the hint says so instead of a softer claim.
const OPTIONS: readonly VoiceOption[] = [
  { value: 'cloud', label: 'Natural cloud voice', hint: "Sounds human. It is made in the cloud from the interviewer's lines, which can quote your code." },
  { value: 'browser', label: 'Instant browser voice', hint: 'Starts at once; sounds more robotic.' },
];

export const PRIVATE_VOICE_REASON = 'Not used in Private mode: no interviewer line is sent to an online voice.';

/** Private mode on a browser whose only English voices are online ones (lead decision 2). */
export const TEXT_ONLY_REASON = 'Text only: this browser has no voice on this device, and Private mode sends no line to an online voice.';

const ONLINE_HINT = ' This browser has no voice on this device, so this is an online voice: the text of each line is sent to a speech service.';

const MAY_BE_ONLINE_HINT = ' It can be an online voice: then the text of each line is sent to a speech service.';

/** The instant browser voice's hint, true for the voice the speaker will really pick. */
function browserHint(privateMode: boolean, deviceVoice: boolean | null, base: string): string {
  if (privateMode) {
    if (deviceVoice === true) return `A voice on this device. ${base}`;
    if (deviceVoice === false) return TEXT_ONLY_REASON;
    return 'Only a voice on this device is used. Checking whether this browser has one…';
  }
  // With a device voice (or before the list is known) the speaker may still pick an online en-US voice.
  return deviceVoice === false ? `${base}${ONLINE_HINT}` : `${base}${MAY_BE_ONLINE_HINT}`;
}

interface VoiceChoiceProps {
  value: Voice;
  /** Private mode: the session never uses the cloud voice, whatever is stored. */
  privateMode: boolean;
  /** speaker.deviceVoice(); null while unknown. */
  deviceVoice?: boolean | null;
  onChange(voice: Voice): void;
}

/**
 * The interviewer's voice. In Private mode it shows the voice that is really used (a voice on this
 * device, or none) and keeps the stored choice untouched, so going back to Hybrid restores it. Its
 * own radios (not ChoiceGroup) because an option must be disabled on its own, with its reason next to it.
 */
export function VoiceChoice({ value, privateMode, deviceVoice = null, onChange }: VoiceChoiceProps) {
  const name = useId();
  const textOnly = privateMode && deviceVoice === false;
  const shown: Voice | null = textOnly ? null : privateMode ? 'browser' : value;
  return (
    <fieldset className="choice-group cards">
      <legend>Interviewer&apos;s voice</legend>
      <div className="choice-options">
        {OPTIONS.map((option) => {
          const on = option.value === shown;
          const disabled = privateMode && (option.value === 'cloud' || textOnly);
          const hint = option.value === 'cloud'
            ? (privateMode ? PRIVATE_VOICE_REASON : option.hint)
            : browserHint(privateMode, deviceVoice, option.hint);
          return (
            <label key={option.value} className={`choice${on ? ' on' : ''}${disabled ? ' disabled' : ''}`}>
              <input
                type="radio"
                name={name}
                value={option.value}
                checked={on}
                disabled={disabled}
                onChange={() => onChange(option.value)}
              />
              <span className="choice-label">{option.label}</span>
              <span className="choice-hint">{hint}</span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
