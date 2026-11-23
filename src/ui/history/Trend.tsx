import { useLayoutEffect, useRef, useState } from 'react';
import { MAX_SCORE, PASS_MARK, formatDate } from '@/ui/report/format';
import type { TrendPoint } from './merge';

const HEIGHT = 132;
const PAD = { top: 12, right: 44, bottom: 22, left: 46 };
const TICKS = [1, 2, 3, 4];

/** Draws at the element's real width so labels keep their size on a phone and on a wide screen. */
function useWidth(fallback: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(fallback);
  // Measured before the first paint, so the chart never flashes at the fallback width.
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return undefined;
    if (node.clientWidth > 0) setWidth(node.clientWidth);
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w && w > 0) setWidth(Math.round(w));
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

interface TrendProps {
  points: readonly TrendPoint[];
  onOpen: (id: string) => void;
}

/**
 * Average score per session, oldest to newest, on a fixed 1–4 scale. One series, so no legend:
 * the card title names it. The session list below is the table view of the same numbers.
 */
export function Trend({ points, onOpen }: TrendProps) {
  // The chart mounts only once there is something to draw, so its width is measured on a real element.
  return points.length === 0 ? null : <TrendChart points={points} onOpen={onOpen} />;
}

function TrendChart({ points, onOpen }: TrendProps) {
  const [ref, width] = useWidth(560);
  const [hover, setHover] = useState<number | null>(null);

  const plotW = Math.max(40, width - PAD.left - PAD.right);
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  const x = (i: number) => PAD.left + (points.length === 1 ? plotW / 2 : (i * plotW) / (points.length - 1));
  const y = (score: number) => PAD.top + ((MAX_SCORE - Math.min(MAX_SCORE, Math.max(1, score))) / (MAX_SCORE - 1)) * plotH;

  const band = points.length === 1 ? Math.min(plotW, 80) : plotW / (points.length - 1);

  const last = points[points.length - 1];
  const first = points[0];
  const shown = (hover !== null ? points[hover] : undefined) ?? last;
  if (!first || !last || !shown) return null;
  const path = points.map((p, i) => `${x(i).toFixed(1)},${y(p.average).toFixed(1)}`).join(' ');
  const summary = `Average score per session, oldest to newest: ${points.map((p) => p.average.toFixed(1)).join(', ')}. The pass mark is ${PASS_MARK}.`;

  return (
    <section className="card hs-trend" aria-labelledby="hs-trend-title">
      <h3 id="hs-trend-title">Average score over time</h3>
      <div ref={ref}>
        <svg width={width} height={HEIGHT} viewBox={`0 0 ${width} ${HEIGHT}`} role="img" aria-label={summary} onPointerLeave={() => setHover(null)}>
          {TICKS.map((tick) => (
            <g key={tick}>
              <line className={tick === PASS_MARK ? 'hs-grid pass' : 'hs-grid'} x1={PAD.left} x2={PAD.left + plotW} y1={y(tick)} y2={y(tick)} />
              <text className="hs-axis" x={PAD.left - 8} y={y(tick)} textAnchor="end" dominantBaseline="middle">
                {tick === PASS_MARK ? `pass ${tick}` : tick}
              </text>
            </g>
          ))}
          {points.length > 1 && <polyline className="hs-line" points={path} />}
          {points.map((p, i) => (
            <g key={p.id}>
              <circle className={i === hover ? 'hs-dot on' : 'hs-dot'} cx={x(i)} cy={y(p.average)} r={i === hover ? 5 : 4} />
              {/* The hit area is the whole column of the session, not the 8px dot. */}
              <rect
                className="hs-hit"
                x={x(i) - band / 2}
                y={0}
                width={band}
                height={HEIGHT - PAD.bottom + 4}
                onPointerEnter={() => setHover(i)}
                onClick={() => onOpen(p.id)}
              >
                <title>{`${formatDate(p.startedAt)} · ${p.problemTitle} · average ${p.average.toFixed(1)}`}</title>
              </rect>
            </g>
          ))}
          <text className="hs-end" x={x(points.length - 1) + 9} y={y(last.average)} dominantBaseline="middle">
            {last.average.toFixed(1)}
          </text>
          <text
            className="hs-axis"
            x={points.length === 1 ? x(0) : PAD.left}
            y={HEIGHT - 5}
            textAnchor={points.length === 1 ? 'middle' : 'start'}
          >
            {formatDate(first.startedAt)}
          </text>
          {points.length > 1 && (
            <text className="hs-axis" x={PAD.left + plotW} y={HEIGHT - 5} textAnchor="end">{formatDate(last.startedAt)}</text>
          )}
        </svg>
      </div>
      <p className="hs-readout">
        <b>{shown.average.toFixed(1)}</b> / {MAX_SCORE} · {formatDate(shown.startedAt)} · {shown.problemTitle}
        {points.length > 1 && hover === null && <span className="muted"> · latest of {points.length} scored sessions</span>}
      </p>
    </section>
  );
}
