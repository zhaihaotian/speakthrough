/** 125 → "02:05". */
export function mmss(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

/** 840 → "0.8s"; 3200 → "3.2s". */
export function secs(ms: number): string {
  return `${(ms / 1000).toFixed(1)}s`;
}

let counter = 0;
/** Short unique id; not cryptographic. */
export function uid(prefix = 'id'): string {
  counter += 1;
  return `${prefix}-${Date.now().toString(36)}-${counter.toString(36)}`;
}
