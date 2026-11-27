import { useCallback, useEffect, useRef, useState } from 'react';
import type { Readiness as AiReadiness } from '@/contracts';
import { withDeadline } from '@/ui/components/deadline';
import { useMountedRef, usePolling } from '@/ui/components/hooks';
import { askPermission } from '@/ui/components/permissions';
import type { PermissionsLike } from '@/ui/components/permissions';

/**
 * - 'idle': not asked yet. The first check comes from the Connect click, so Chrome's question
 *   about reaching apps on this computer shows up next to it.
 * - 'ready': /health answered and the model runs on the GPU.
 * - 'cpu': it answered, but runs on the CPU.
 * - 'down': nothing answered at the address.
 * - 'blocked': Chrome does not let this page reach the computer's own apps.
 */
export type WhisperStatus = 'idle' | 'checking' | 'ready' | 'cpu' | 'down' | 'blocked';

export interface Whisper {
  status: WhisperStatus;
  /** The model and device /health named, once it answered. */
  model: string | null;
  device: string | null;
  /** Call from the click. */
  connect(): void;
}

/** How often the server is asked again while the Whisper card is selected. */
export const WHISPER_POLL_MS = 3000;
/** readiness.speechServer() answers within 1.5 s by itself; this only guards a probe that hangs. */
export const WHISPER_CHECK_TIMEOUT_MS = 5000;

interface Answer {
  status: WhisperStatus;
  model: string | null;
  device: string | null;
}

const IDLE: Answer = { status: 'idle', model: null, device: null };

export function useWhisper(
  readiness: Pick<AiReadiness, 'speechServer'>, permissions: PermissionsLike | null, selected: boolean,
): Whisper {
  const mounted = useMountedRef();
  const [answer, setAnswer] = useState<Answer>(IDLE);
  const [connected, setConnected] = useState(false);
  // One check at a time: a click, the poll and a re-selection all join the one in flight.
  const inFlight = useRef<Promise<void> | null>(null);

  const ask = useCallback(async (): Promise<Answer> => {
    let health: { model: string; device: string | null } | null;
    try {
      health = await withDeadline(readiness.speechServer(), WHISPER_CHECK_TIMEOUT_MS, 'The speech server');
    } catch {
      health = null;
    }
    if (health) return { status: health.device === 'cuda' ? 'ready' : 'cpu', model: health.model, device: health.device };
    // Both failures look the same to the page; only the permission tells them apart.
    const permission = await askPermission(permissions, 'loopback-network');
    return { status: permission === 'denied' ? 'blocked' : 'down', model: null, device: null };
  }, [readiness, permissions]);

  const probe = useCallback((): Promise<void> => {
    inFlight.current ??= ask().then((next) => {
      inFlight.current = null;
      if (mounted.current) setAnswer(next);
    });
    return inFlight.current;
  }, [ask, mounted]);

  // Already allowed: no question can appear, so there is no reason to wait for a click.
  useEffect(() => {
    if (!selected || connected) return undefined;
    let live = true;
    void askPermission(permissions, 'loopback-network').then((state) => {
      if (live && state === 'granted') setConnected(true);
    });
    return () => { live = false; };
  }, [selected, connected, permissions]);

  // Selected again (or connected without a click): look now, then on the poll.
  useEffect(() => {
    if (selected && connected) void probe();
  }, [selected, connected, probe]);

  usePolling(selected && connected, probe, WHISPER_POLL_MS);

  const connect = useCallback(() => {
    setAnswer((prev) => (prev.status === 'idle' ? { ...prev, status: 'checking' } : prev));
    // The fetch starts inside the click, before anything is awaited.
    void probe();
    setConnected(true);
  }, [probe]);

  return { ...answer, connect };
}
