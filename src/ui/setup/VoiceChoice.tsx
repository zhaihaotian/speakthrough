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

export const PRIVATE_VOICE_REASON = "Not used in Private mode: the interviewer speaks with the browser's own voice, so no interviewer line is sent to the cloud voice.";

interface VoiceChoiceProps {
  value: Voice;
  /** Private mode: the session never uses the cloud voice, whatever is stored. */
  privateMode: boolean;
  onChange(voice: Voice): void;
}

/**
 * The interviewer's voice. In Private mode it shows the voice that is really used and keeps the
 * stored choice untouched, so going back to Hybrid restores it. Its own radios (not ChoiceGroup)
 * because one option must be disabled on its own, with its reason next to it.
 */
export function VoiceChoice({ value, privateMode, onChange }: VoiceChoiceProps) {
  const name = useId();
  const shown: Voice = privateMode ? 'browser' : value;
  return (
    <fieldset className="choice-group cards">
      <legend>Interviewer&apos;s voice</legend>
      <div className="choice-options">
        {OPTIONS.map((option) => {
          const on = option.value === shown;
          const disabled = privateMode && option.value === 'cloud';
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
              <span className="choice-hint">{disabled ? PRIVATE_VOICE_REASON : option.hint}</span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
