import { mmss } from '@/shared/format';
import type { Jump } from './format';

/**
 * "▶ 07:40": jumps to that moment of the transcript. Without a transcript to jump to
 * (onJump is null) it is plain text, so nothing looks clickable that is not.
 */
export function TimeLink({ sec, onJump }: { sec: number; onJump: Jump | null }) {
  const stamp = mmss(sec);
  if (!onJump) return <span className="rp-stamp mono">{stamp}</span>;
  return (
    <button
      type="button"
      className="rp-tlink mono"
      onClick={() => onJump(sec)}
      aria-label={`Show ${stamp} in the transcript`}
    >
      <span aria-hidden="true">▶ </span>{stamp}
    </button>
  );
}
