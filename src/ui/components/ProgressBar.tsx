import './components.css';

/**
 * `value` is 0–1; null means "working, amount unknown". `label` names what is progressing for
 * screen readers (the visible sentence usually sits next to the bar).
 */
export function ProgressBar({ value, label }: { value: number | null; label: string }) {
  const known = value !== null && Number.isFinite(value);
  const pct = known ? Math.round(Math.min(1, Math.max(0, value)) * 100) : null;
  return (
    <div
      className={pct === null ? 'progress indeterminate' : 'progress'}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      {...(pct === null ? {} : { 'aria-valuenow': pct })}
    >
      <i style={pct === null ? undefined : { width: `${pct}%` }} />
    </div>
  );
}
