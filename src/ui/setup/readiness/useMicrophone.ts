import { useCallback, useRef, useState } from 'react';
import { usePermission } from '@/ui/components/permissions';
import { useMountedRef } from '@/ui/components/hooks';
import type { DeviceAccess, MicRequest } from './access';

export type MicStatus = 'checking' | 'ask' | 'asking' | 'ready' | 'denied' | 'missing' | 'failed';

export interface Microphone {
  status: MicStatus;
  /** Call from the click: Chrome shows its question only then. */
  allow(): void;
}

/**
 * Requirement 2: the microphone is allowed. The browser's permission answer decides whenever it
 * gives one (also when the user changes it in the address bar); a request's own result covers a
 * browser that cannot say, and a granted permission without a working microphone.
 */
export function useMicrophone(access: DeviceAccess): Microphone {
  const mounted = useMountedRef();
  const permission = usePermission(access.permissions, 'microphone');
  const [request, setRequest] = useState<MicRequest | 'asking' | null>(null);
  const asking = useRef(false);

  const allow = useCallback(() => {
    if (asking.current) return;
    asking.current = true;
    setRequest('asking');
    void access.requestMicrophone().then(
      (answer) => answer,
      () => 'failed' as const,
    ).then((answer) => {
      asking.current = false;
      if (mounted.current) setRequest(answer);
    });
  }, [access, mounted]);

  return { status: micStatus(permission, request), allow };
}

export function micStatus(permission: ReturnType<typeof usePermission>, request: MicRequest | 'asking' | null): MicStatus {
  if (request === 'asking') return 'asking';
  if (permission === 'granted') return request === 'missing' || request === 'failed' ? request : 'ready';
  if (permission === 'denied') return 'denied';
  if (permission === 'prompt') return request === null || request === 'granted' ? 'ask' : request;
  if (request === null) return permission === null ? 'checking' : 'ask';
  return request === 'granted' ? 'ready' : request;
}
