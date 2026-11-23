import { DIMENSIONS, DIMENSION_LABELS } from '@/contracts';
import type { DimensionScore } from '@/contracts';
import { MAX_SCORE, PASS_MARK, clampScore, scoreByDimension } from '../format';
import type { Jump } from '../format';
import { TimeLink } from '../TimeLink';

const PIPS = Array.from({ length: MAX_SCORE }, (_, i) => i + 1);

/** Four pips, `value` of them filled. Decorative: the number next to it carries the meaning. */
export function Pips({ value }: { value: number }) {
  return (
    <div className="pips" aria-hidden="true">
      {PIPS.map((k) => <i key={k} className={k <= value ? 'on' : undefined} />)}
    </div>
  );
}

/** The five dimensions, always in the same order, each 1–4 with one sentence of evidence. */
export function ScoreCards({ scores, onJump }: { scores: readonly DimensionScore[]; onJump: Jump | null }) {
  const byDim = scoreByDimension(scores);
  return (
    <div className="scores" role="list" aria-label="Scores">
      {DIMENSIONS.map((d) => {
        const s = byDim[d];
        const value = s ? clampScore(s.score) : 0;
        return (
          <div className="score" role="listitem" key={d} data-dimension={d}>
            <div className="name">{DIMENSION_LABELS[d]}</div>
            <div className="val">
              {s ? value : '–'}<small> / {MAX_SCORE}</small>
            </div>
            <Pips value={value} />
            {s && value < PASS_MARK && <div className="rp-below">Below the pass mark</div>}
            <div className="ev">
              {s ? s.evidence : 'Not scored in this report.'}
              {s && s.atSec !== null && <> <TimeLink sec={s.atSec} onJump={onJump} /></>}
            </div>
          </div>
        );
      })}
    </div>
  );
}
