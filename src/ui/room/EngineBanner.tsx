import { useEffect, useState } from 'react';
import type { InterviewerView } from '@/contracts';
import { ENGINE_BANNER_MS, engineSwitchKey, engineSwitchText } from './format';

export interface EngineBannerProps {
  /** `view.interviewer.lastSwitch`; null (or an iteration-1 session) shows nothing. */
  lastSwitch: InterviewerView['lastSwitch'];
  /** `view.interviewer.engine`: the sentence must stay true for where the replies come from now. */
  engine?: InterviewerView['engine'];
}

/**
 * The small banner shown when the interviewer's brain changes engine: one true sentence, for
 * ENGINE_BANNER_MS or until dismissed. A switch the room has already shown does not come back.
 * The status region is always in the DOM, so a new sentence in it is announced.
 */
export function EngineBanner({ lastSwitch, engine }: EngineBannerProps) {
  const key = engineSwitchKey(lastSwitch);
  const [seen, setSeen] = useState(key);
  const [visible, setVisible] = useState(key !== null);
  if (key !== seen) {
    setSeen(key);
    setVisible(key !== null);
  }

  useEffect(() => {
    if (!visible) return undefined;
    const handle = setTimeout(() => setVisible(false), ENGINE_BANNER_MS);
    return () => clearTimeout(handle);
    // `seen` restarts the clock when another switch arrives while the banner is still up.
  }, [visible, seen]);

  const shown = visible && lastSwitch !== null;
  return (
    <div className={`enginebanner${shown ? ' show' : ''}`} role="status" aria-live="polite">
      {shown && (
        <>
          <span className="enginebanner-text">{engineSwitchText(lastSwitch, engine)}</span>
          <button type="button" className="enginebanner-close" aria-label="Dismiss" onClick={() => setVisible(false)}>
            ×
          </button>
        </>
      )}
    </div>
  );
}
