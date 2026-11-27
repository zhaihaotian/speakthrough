import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { CoachedTurn, HowToSayEntry, Report, SayItBetter } from '@/contracts';
import { useServices } from '@/app/context';
import { COACHING_OPEN_ROWS, FLUENT_TITLE, SAY_IT_BETTER_TITLE, coachingEmptyText } from '../format';
import type { Jump } from '../format';
import { TimeLink } from '../TimeLink';

/**
 * Wave 12 (U1): every substantive turn: when, what was said, what was meant, a better way to say
 * it and the reason. The first eight rows are open; the rest behind "Show all N". Never scored.
 */
export function TurnCoachingCard({ turns, source, onJump }: {
  turns: readonly CoachedTurn[];
  source: Report['coachingSource'];
  onJump: Jump | null;
}) {
  const [all, setAll] = useState(false);
  const shown = all ? turns : turns.slice(0, COACHING_OPEN_ROWS);
  const more = turns.length > COACHING_OPEN_ROWS;
  return (
    <section className="card" aria-labelledby="rp-sayit">
      <h3 id="rp-sayit">{SAY_IT_BETTER_TITLE}</h3>
      <div>
        {turns.length === 0 && <p className="rp-empty">{coachingEmptyText(source)}</p>}
        {shown.map((turn) => (
          <div className="sayrow rp-coachrow" key={turn.id} data-turn={turn.id}>
            <div className="said">
              <small><TimeLink sec={turn.atSec} onJump={onJump} /></small>
              <span className="rp-lab">You said</span>
              <span>{turn.said}</span>
              <span className="rp-lab">You meant</span>
              <span className="rp-meant">{turn.meant}</span>
            </div>
            <div className="better">
              <span className="rp-lab">Better</span>
              <span>{turn.better}</span>
              {turn.why && <small className="rp-why">{turn.why}</small>}
            </div>
          </div>
        ))}
      </div>
      {more && (
        <button type="button" className="rp-toggle" aria-expanded={all} onClick={() => setAll(!all)}>
          <span aria-hidden="true">{all ? '▾ ' : '▸ '}</span>{all ? 'Show fewer' : `Show all ${turns.length}`}
        </button>
      )}
    </section>
  );
}

/** "You said → better", with the reason when there is one. Never about accent, never scored. */
export function SayItBetterCard({ items, emptyNote }: { items: readonly SayItBetter[]; emptyNote: string }) {
  return (
    <section className="card" aria-labelledby="rp-sayit">
      <h3 id="rp-sayit">{SAY_IT_BETTER_TITLE}</h3>
      <div>
        {items.length === 0 && <p className="rp-empty">{emptyNote}</p>}
        {items.map((item, i) => (
          <div className="sayrow" key={i}>
            <div className="said"><span className="sr-only">You said: </span>{item.said}</div>
            <div className="better">
              <span className="sr-only">Better: </span>{item.better}
              {item.why && <small className="rp-why">{item.why}</small>}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

/** What the candidate asked for in Chinese (or with "how do you say…"), and the English they got. */
export function PhrasesCard({ phrases, onJump }: { phrases: readonly HowToSayEntry[]; onJump: Jump | null }) {
  if (phrases.length === 0) return null;
  return (
    <section className="card" aria-labelledby="rp-phrases">
      <h3 id="rp-phrases">Phrases you asked for</h3>
      <div>
        {phrases.map((p, i) => (
          <div className="sayrow" key={i}>
            <div className="said">
              {p.zh.trim() ? <span lang="zh-CN">{p.zh}</span> : 'Asked in English'}
              <small><TimeLink sec={p.atSec} onJump={onJump} /></small>
            </div>
            <div className="better">
              {p.en}
              {p.alts.map((alt, k) => <small className="rp-why" key={k}>Or: {alt}</small>)}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

type Playing = 'normal' | 'slow';

/** Reads the paragraph aloud with the interviewer's voice. A line that did not play can be tried again. */
function ListenButtons({ text }: { text: string }) {
  const { speaker } = useServices();
  const subscribe = useCallback((cb: () => void) => speaker.on('state', cb), [speaker]);
  const voiceState = useCallback(() => speaker.state, [speaker]);
  const voice = useSyncExternalStore(subscribe, voiceState, voiceState);
  const [playing, setPlaying] = useState<Playing | null>(null);
  const [failed, setFailed] = useState(false);
  const latest = useRef(0);
  const active = useRef(false);

  useEffect(() => () => {
    latest.current += 1; // whatever is still pending must not touch state any more
    if (active.current) speaker.stop();
    active.current = false;
  }, [speaker]);

  const play = async (mode: Playing) => {
    const id = ++latest.current;
    const current = () => latest.current === id;
    active.current = true;
    setFailed(false);
    setPlaying(mode);
    try {
      const spoken = await speaker.speak(text, { rate: mode === 'slow' ? 0.8 : 1 });
      if (current() && !spoken.interrupted && (spoken.failed === true || spoken.voice === 'none')) setFailed(true);
    } catch {
      if (current()) setFailed(true);
    } finally {
      if (current()) {
        active.current = false;
        setPlaying(null);
      }
    }
  };

  return (
    <div className="rp-listen">
      {playing === null ? (
        <>
          <button type="button" className="btn" onClick={() => void play('normal')}><span aria-hidden="true">▶ </span>Listen</button>
          <button type="button" className="btn ghost" onClick={() => void play('slow')}><span aria-hidden="true">🐢 </span>Slower</button>
        </>
      ) : (
        <button type="button" className="btn" onClick={() => speaker.stop()}><span aria-hidden="true">■ </span>Stop</button>
      )}
      <span className="muted" role="status" aria-live="polite">
        {playing !== null && (voice === 'loading' ? 'Getting the voice ready…' : playing === 'slow' ? 'Playing at 0.8× speed' : 'Playing')}
        {playing === null && failed && 'The audio could not be played. Try again.'}
      </span>
    </div>
  );
}

/** The cloud-written paragraph: the same solution, explained the way a fluent speaker would say it. */
export function FluentCard({ text }: { text: string }) {
  if (!text.trim()) return null;
  return (
    <section className="card" aria-labelledby="rp-fluent">
      <h3 id="rp-fluent">{FLUENT_TITLE}</h3>
      <p className="rp-fluent">{text}</p>
      <ListenButtons text={text.trim()} />
    </section>
  );
}
