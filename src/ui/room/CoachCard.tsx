import { memo, useState } from 'react';
import type { FormEvent, RefObject } from 'react';
import type { CoachTip } from '@/contracts';
import { SourceBadge } from '@/ui/components/SourceBadge';

export interface CoachCardProps {
  tips: CoachTip[];
  live: boolean;
  onZhText(text: string): void;
  /** Lets the room's Ctrl+Enter send this box while it has the focus. */
  inputRef?: RefObject<HTMLInputElement | null>;
}

/**
 * The quiet side panel: phrasing tips while you talk, and "how to say it" cards you asked for.
 * Memoised: nothing here changes with the timer or the editor.
 */
export const CoachCard = memo(function CoachCard({ tips, live, onZhText, inputRef }: CoachCardProps) {
  const [draft, setDraft] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (text === '') return;
    onZhText(text);
    setDraft('');
  };
  // Newest first, as in the walkthrough: the card you just asked for is where your eyes land.
  const newestFirst = tips.slice().reverse();
  return (
    <section className="card tips" aria-labelledby="room-coach-h">
      <h3 id="room-coach-h">English coach</h3>
      <div className="tiplist" aria-live="polite" aria-relevant="additions" tabIndex={0} aria-label="English coach tips">
        {newestFirst.length === 0 ? (
          <div className="empty">
            Phrasing tips show up here quietly while you talk. Stuck on a word? Hold Ctrl+Shift+Space and say it
            in Chinese.
          </div>
        ) : (
          newestFirst.map((tip) => <Tip key={tip.id} tip={tip} />)
        )}
      </div>
      <form className="coachform" onSubmit={submit}>
        <label className="sr-only" htmlFor="room-coach-input">Type Chinese, or ask how to say something</label>
        <input
          id="room-coach-input"
          ref={inputRef}
          type="text"
          value={draft}
          disabled={!live}
          placeholder="Type Chinese, or ask how to say something"
          autoComplete="off"
          onChange={(e) => setDraft(e.target.value)}
        />
        <button type="submit" disabled={!live || draft.trim() === ''}>Ask</button>
      </form>
    </section>
  );
});

function Tip({ tip }: { tip: CoachTip }) {
  if (tip.kind === 'howto') {
    return (
      <div className="tip howto enter">
        <span className="lbl">
          How to say it{tip.zh !== null ? ' · you asked in Chinese' : ''} <SourceBadge source={tip.source} />
        </span>
        {tip.zh !== null && <div className="zh" lang="zh">{tip.zh}</div>}
        {tip.zh === null && tip.said !== null && <div className="zh">{tip.said}</div>}
        <span className="lbl">Say</span>
        <div className="better">{tip.better}</div>
        {tip.alts.map((alt, i) => <div className="alt" key={i}>Or: “{alt}”</div>)}
      </div>
    );
  }
  // A tip can come without a quote (a suggestion for a silence, say): then there is no "You said".
  const said = tip.said !== null && tip.said.trim() !== '' ? tip.said : null;
  return (
    <div className="tip enter">
      {said !== null && (
        <>
          <span className="lbl">You said <SourceBadge source={tip.source} /></span>
          <div className="said">{said}</div>
        </>
      )}
      <span className="lbl">Try {said === null && <SourceBadge source={tip.source} />}</span>
      <div className="better">{tip.better}</div>
      {tip.why !== null && tip.why.trim() !== '' && <div className="alt">{tip.why}</div>}
    </div>
  );
}
