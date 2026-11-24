import { useEffect, useState } from 'react';
import type { Speaker } from '@/contracts';

/**
 * Does this browser have an English voice that runs on the device? null while the speaker is still
 * looking (the voice list loads late) or when it could not tell: copy for null makes no claim
 * either way. Shared by Setup and the room so both say the same thing.
 */
export function useDeviceVoice(speaker: Pick<Speaker, 'deviceVoice'>): boolean | null {
  const [has, setHas] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    setHas(null);
    speaker.deviceVoice().then(
      (value) => { if (live) setHas(value); },
      () => { if (live) setHas(null); },
    );
    return () => { live = false; };
  }, [speaker]);
  return has;
}
