import { useState } from 'react';
import type { InterviewerStyle, Settings } from '@/contracts';
import { CheckField } from '@/ui/components/CheckField';
import { ChoiceGroup } from '@/ui/components/ChoiceGroup';
import type { Choice } from '@/ui/components/ChoiceGroup';
import { VoiceChoice } from './VoiceChoice';

/** The formats Setup offers. 'meta' (two problems) is not built yet, so it is not listed. */
type OfferedFormat = Exclude<InterviewerStyle['format'], 'meta'>;

const FORMATS: readonly Choice<OfferedFormat>[] = [
  { value: 'google', label: 'Google style', hint: 'One problem and follow-ups, 45 minutes' },
  { value: 'practice', label: 'Practice', hint: 'No time limit' },
];

const STRICTNESS: readonly Choice<InterviewerStyle['strictness']>[] = [
  { value: 'strict', label: 'Strict', hint: 'Asks questions, lets you find bugs' },
  { value: 'collaborative', label: 'Collaborative', hint: 'More direct' },
];

/**
 * A stored style Setup cannot show (the unbuilt 'meta' format) is treated as the default format,
 * so the controls and the interview that starts always agree.
 */
export function offeredStyle(style: InterviewerStyle): InterviewerStyle {
  return style.format === 'meta' ? { ...style, format: 'google' } : style;
}

interface InterviewerOptionsProps {
  settings: Settings;
  /** Private mode is chosen and usable: the session never gives a line to the cloud voice. */
  privateMode: boolean;
  /** speaker.deviceVoice(); null while unknown. */
  deviceVoice?: boolean | null;
  /** The microphone or audio output in use looks like a headset (useHeadset). */
  headset?: boolean;
  onChange(patch: Partial<Settings>): void;
}

/** Wave 6, lead decision 7: one line and a button; the box is never ticked without the click. */
export const HEADSET_HINT = 'Your microphone or sound output looks like a headset. '
  + 'With the box ticked, you can talk over the interviewer and it stops to listen.';

export function InterviewerOptions({ settings, privateMode, deviceVoice = null, headset = false, onChange }: InterviewerOptionsProps) {
  const style = offeredStyle(settings.style);
  // Open from the start when demo mode is already on, so an active setting is never hidden.
  const [moreOpen] = useState(settings.debug);
  const setStyle = (patch: Partial<InterviewerStyle>) => onChange({ style: { ...style, ...patch } });
  // Private mode without a device voice: no line is spoken, so "it stops to listen" would be untrue.
  const textOnly = privateMode && deviceVoice === false;

  return (
    <div className="style-options">
      <ChoiceGroup
        legend="Format"
        value={style.format === 'meta' ? null : style.format}
        options={FORMATS}
        onChange={(format) => setStyle({ format })}
      />
      <ChoiceGroup
        legend="Strictness"
        value={style.strictness}
        options={STRICTNESS}
        onChange={(strictness) => setStyle({ strictness })}
      />
      <CheckField
        label="Let me run code"
        hint="Off = like a shared doc: no Run button, you trace your code by hand."
        checked={style.allowRun}
        onChange={(allowRun) => setStyle({ allowRun })}
      />
      <VoiceChoice value={settings.voice} privateMode={privateMode} deviceVoice={deviceVoice} onChange={(voice) => onChange({ voice })} />
      <CheckField
        label="I'm wearing headphones"
        hint="Lets you talk over the interviewer. Without them the microphone waits while it speaks."
        checked={settings.headphones}
        onChange={(headphones) => onChange({ headphones })}
      />
      {headset && !settings.headphones && !textOnly && (
        <p className="headset-hint" role="note">
          {HEADSET_HINT}{' '}
          <button type="button" className="btn small" onClick={() => onChange({ headphones: true })}>
            Yes, I'm wearing it
          </button>
        </p>
      )}
      <details className="style-more" open={moreOpen}>
        <summary>More</summary>
        <CheckField
          label="Demo mode: show the interviewer's notes and checklist"
          hint="Reveals what a candidate normally cannot see. For demos, not for practice."
          checked={settings.debug}
          onChange={(debug) => onChange({ debug })}
        />
      </details>
    </div>
  );
}
