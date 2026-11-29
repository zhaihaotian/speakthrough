import type { AiSource } from '@/contracts';
import { secs } from '@/shared/format';
import { Icon } from './Icon';

/**
 * The on-device / cloud marker next to anything an AI produced: a bolt or a cloud icon, then the
 * word (only for screen readers when `label` is off). `source` must come from telemetry, never a
 * constant. A scripted line ('bank': the opening, a time call, the wrap-up) gets none.
 */
export function SourceBadge({ source, latencyMs, label }: { source: AiSource | 'bank' | null; latencyMs?: number | null; label?: boolean }) {
  if (source === null || source === 'bank') return null;
  const time = latencyMs != null ? ` · ${secs(latencyMs)}` : '';
  if (source === 'on_device') {
    return <span className="badge local" title="Ran on this device"><Icon name="device" />{word('on-device', label)}{time}</span>;
  }
  return <span className="badge cloud" title="Ran in the cloud"><Icon name="cloud" />{word('cloud', label)}{time}</span>;
}

function word(text: string, shown: boolean | undefined) {
  return shown ? text : <span className="sr-only">{text}</span>;
}
