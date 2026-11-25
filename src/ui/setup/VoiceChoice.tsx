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

const ONLINE_HINT = ' This browser has no voice on this device, so this is an online voice: the text of each line is sent to a speech service.';

const MAY_BE_ONLINE_HINT = ' It can be an online voice: then the text of each line is sent to a speech service.';

/** The instant browser voice's hint, true for the voice the speaker will really pick. */
function browserHint(deviceVoice: boolean | null, base: string): string {
  // With a device voice (or before the list is known) the speaker may still pick an online en-US voice.
  return deviceVoice === false ? `${base}${ONLINE_HINT}` : `${base}${MAY_BE_ONLINE_HINT}`;
}

interface VoiceChoiceProps {
  value: Voice;
  /** speaker.deviceVoice(); null while unknown. */
  deviceVoice?: boolean | null;
  onChange(voice: Voice): void;
}

/** The interviewer's voice: the natural cloud voice or the instant browser voice, each with what it sends. */
export function VoiceChoice({ value, deviceVoice = null, onChange }: VoiceChoiceProps) {
  const name = useId();
  return (
    <fieldset className="choice-group cards">
      <legend>Interviewer&apos;s voice</legend>
      <div className="choice-options">
        {OPTIONS.map((option) => {
          const on = option.value === value;
          const hint = option.value === 'cloud' ? option.hint : browserHint(deviceVoice, option.hint);
          return (
            <label key={option.value} className={`choice${on ? ' on' : ''}`}>
              <input
                type="radio"
                name={name}
                value={option.value}
                checked={on}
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
