import { useId } from 'react';
import './components.css';

export interface Choice<V extends string> {
  value: V;
  label: string;
  /** One short line under the label that says what the choice means. */
  hint?: string;
}

interface ChoiceGroupProps<V extends string> {
  legend: string;
  /** null when the stored value matches none of the options: nothing is checked. */
  value: V | null;
  options: readonly Choice<V>[];
  onChange(value: V): void;
  /** 'cards' shows label + hint; 'segmented' is a compact row of pills. */
  layout?: 'cards' | 'segmented';
  /** Keep the legend for screen readers only (when a visible heading already names the group). */
  hideLegend?: boolean;
  disabled?: boolean;
}

/** A single-choice control: a real radio group (one tab stop, arrow keys), drawn as cards or pills. */
export function ChoiceGroup<V extends string>({
  legend, value, options, onChange, layout = 'cards', hideLegend = false, disabled = false,
}: ChoiceGroupProps<V>) {
  const name = useId();
  return (
    <fieldset className={`choice-group ${layout}`} disabled={disabled}>
      <legend className={hideLegend ? 'sr-only' : undefined}>{legend}</legend>
      <div className="choice-options">
        {options.map((option) => {
          const on = option.value === value;
          return (
            <label key={option.value} className={`choice${on ? ' on' : ''}${disabled ? ' disabled' : ''}`}>
              <input
                type="radio"
                name={name}
                value={option.value}
                checked={on}
                onChange={() => onChange(option.value)}
              />
              <span className="choice-label">{option.label}</span>
              {option.hint && <span className="choice-hint">{option.hint}</span>}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
