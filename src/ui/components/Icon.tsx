/**
 * The app's few icons: 13 px monochrome inline SVGs drawn in currentColor, in place of emoji. They
 * are decoration only (aria-hidden): the words next to them, or a screen-reader-only text where an
 * icon stands alone, carry the meaning. Spacing after an icon comes from `.icon` in theme.css.
 */
import type { ReactNode } from 'react';

export type IconName = 'device' | 'cloud' | 'replay' | 'slower' | 'play' | 'stop' | 'lock' | 'timer';

const STROKE = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'square', strokeLinejoin: 'miter' } as const;

const PATHS: Record<IconName, ReactNode> = {
  // ⚡ on this device
  device: <path fill="currentColor" d="M9.6 1 3 9.2h4.4L6.4 15 13 6.8H8.6L9.6 1Z" />,
  // ☁ in the cloud
  cloud: <path fill="currentColor" d="M4.4 13.5h7.4a3.2 3.2 0 0 0 .4-6.38A4.4 4.4 0 0 0 3.8 7.9a2.85 2.85 0 0 0 .6 5.6Z" />,
  // ↻ play the line again
  replay: (
    <>
      <path {...STROKE} d="M12.9 9.2A5 5 0 1 1 11.3 4.4" />
      <path fill="currentColor" d="M13.6 1.6v5h-5Z" />
    </>
  ),
  // 🐢 the same line, slower: a tortoise, side on. A shell dome, a gap, then the rim plate that runs
  // forward into a raised neck and head, and two legs. Ink spans y 2.6-13.6 so it is as tall as the
  // icons beside it and centred on the text.
  slower: (
    <>
      <path fill="currentColor" d="M1.4 8.2a5.6 5.6 0 0 1 11.2 0Z" />
      <path fill="currentColor" d="M0.4 9.6H12.9L13.5 6H16V8.8H14.8L14.4 11.2H0.4Z" />
      <rect fill="currentColor" x="2" y="11.2" width="2.6" height="2.4" />
      <rect fill="currentColor" x="8.6" y="11.2" width="2.6" height="2.4" />
    </>
  ),
  // ▶
  play: <path fill="currentColor" d="M4 2.2v11.6L13.4 8Z" />,
  // ■
  stop: <rect fill="currentColor" x="3" y="3" width="10" height="10" />,
  // 🔒 demo-only panels
  lock: (
    <>
      <path {...STROKE} strokeLinecap="butt" d="M5 7.2V5a3 3 0 0 1 6 0v2.2" />
      <rect fill="currentColor" x="2.8" y="7" width="10.4" height="7.4" />
    </>
  ),
  // ⏱ too slow
  timer: (
    <>
      <circle {...STROKE} cx="8" cy="9.2" r="5.2" />
      <path {...STROKE} d="M8 9.2V6.4M6.2 1.6h3.6M12.4 4.6l1-1" />
    </>
  ),
};

export function Icon({ name, className }: { name: IconName; className?: string }) {
  return (
    <svg
      className={className ? `icon ${className}` : 'icon'}
      viewBox="0 0 16 16"
      width="13"
      height="13"
      aria-hidden="true"
      focusable="false"
    >
      {PATHS[name]}
    </svg>
  );
}
