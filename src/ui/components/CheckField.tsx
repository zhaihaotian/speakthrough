import type { ReactNode } from 'react';
import './components.css';

interface CheckFieldProps {
  label: ReactNode;
  hint?: ReactNode;
  checked: boolean;
  onChange(checked: boolean): void;
  disabled?: boolean;
}

/** A labelled checkbox with an optional explanation line. The whole row is the click target. */
export function CheckField({ label, hint, checked, onChange, disabled = false }: CheckFieldProps) {
  return (
    <label className={`check-field${disabled ? ' disabled' : ''}`}>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.currentTarget.checked)}
      />
      <span className="check-text">
        <span className="check-label">{label}</span>
        {hint && <span className="check-hint">{hint}</span>}
      </span>
    </label>
  );
}
