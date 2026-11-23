import type { ButtonHTMLAttributes, ReactNode } from 'react';
import './components.css';
import { Spinner } from './Spinner';

interface BusyButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type'> {
  /** While true the button shows a spinner, is disabled, and cannot fire again. */
  busy: boolean;
  /** Text while busy; defaults to the normal label. */
  busyLabel?: ReactNode;
}

/** A button for one async action: it shows that the action is running and blocks a second click. */
export function BusyButton({ busy, busyLabel, children, className, disabled, ...rest }: BusyButtonProps) {
  return (
    <button
      type="button"
      className={`btn${busy ? ' busy' : ''}${className ? ` ${className}` : ''}`}
      disabled={busy || disabled}
      aria-busy={busy}
      {...rest}
    >
      {busy && <Spinner />}
      {busy ? busyLabel ?? children : children}
    </button>
  );
}
