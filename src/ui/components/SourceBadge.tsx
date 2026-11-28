import type { AiSource } from '@/contracts';
import { secs } from '@/shared/format';

/**
 * The ⚡ / ☁ marker next to anything an AI produced. `source` must come from telemetry, never a
 * constant. A scripted line ('bank': the opening, a time call, the wrap-up) gets none.
 */
export function SourceBadge({ source, latencyMs, label }: { source: AiSource | 'bank' | null; latencyMs?: number | null; label?: boolean }) {
  if (source === null || source === 'bank') return null;
  const time = latencyMs != null ? ` · ${secs(latencyMs)}` : '';
  if (source === 'on_device') {
    return <span className="badge local" title="Ran on this device">⚡{label ? ' on-device' : ''}{time}</span>;
  }
  return <span className="badge cloud" title="Ran in the cloud">☁{label ? ' cloud' : ''}{time}</span>;
}
