import type { AiSource } from '@/contracts';
import { secs } from '@/shared/format';

/** The ⚡ / ☁ marker next to anything an AI produced. `source` must come from telemetry, never a constant. */
export function SourceBadge({ source, latencyMs, label }: { source: AiSource | 'bank' | null; latencyMs?: number | null; label?: boolean }) {
  if (source === null) return null;
  const time = latencyMs != null ? ` · ${secs(latencyMs)}` : '';
  if (source === 'on_device') {
    return <span className="badge local" title="Ran on this device">⚡{label ? ' on-device' : ''}{time}</span>;
  }
  if (source === 'cloud') {
    return <span className="badge cloud" title="Ran in the cloud">☁{label ? ' cloud' : ''}{time}</span>;
  }
  if (source === 'rule') {
    return <span className="badge plain" title="Decided by fixed rules, no AI model">rule</span>;
  }
  return <span className="badge plain" title="Prewritten line from the problem bank">bank</span>;
}
