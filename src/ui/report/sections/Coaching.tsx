import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { HowToSayEntry, SayItBetter } from '@/contracts';
import { useServices } from '@/app/context';
import type { Jump } from '../format';
import { TimeLink } from '../TimeLink';

/** "You said → better", with the reason when there is one. Never about accent, never scored. */
export function SayItBetterCard({ items, emptyNote }: { items: readonly SayItBetter[]; emptyNote: string | null }) {
  if (items.length === 0 && emptyNote === null) return null;
  return (
    <section className="card" aria-labelledby="rp-sayit">
      <h3 id="rp-sayit">Say it better · English coaching (not scored)</h3>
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
/** Why nothing was heard: the voice may be switched off, or (after switching it on) there is none. */
type Silent = 'maybe-off' | 'no-voice' | 'failed';

/**
 * Reads the paragraph aloud with the interviewer's voice. A switched-off voice is never switched
 * on behind the user's back: the button that does it says so.
 */
function ListenButtons({ text }: { text: string }) {
  const services = useServices();
  const { speaker } = services;
  const subscribe = useCallback((cb: () => void) => speaker.on('state', cb), [speaker]);
  const voiceState = useCallback(() => speaker.state, [speaker]);
  const voice = useSyncExternalStore(subscribe, voiceState, voiceState);
  const [playing, setPlaying] = useState<Playing | null>(null);
  const [silent, setSilent] = useState<Silent | null>(null);
  const latest = useRef(0);
  const active = useRef(false);

  useEffect(() => () => {
    latest.current += 1; // whatever is still pending must not touch state any more
    if (active.current) speaker.stop();
    active.current = false;
  }, [speaker]);

  const play = async (mode: Playing, turnOn = false) => {
    const id = ++latest.current;
    const current = () => latest.current === id;
    active.current = true;
    setSilent(null);
    setPlaying(mode);
    try {
      if (turnOn) {
        services.updateSettings({ voiceMuted: false });
        speaker.setMuted(false);
      }
      // Wave 4, decision 2: in private mode the browser's voice must run on the device (an online
      // voice sends the text to a speech service); with none, nothing is read.
      const privateMode = services.settings().interviewMode === 'private';
      const spoken = await speaker.speak(text, { rate: mode === 'slow' ? 0.8 : 1, ...(privateMode ? { localOnly: true, deviceOnly: true } : {}) });
      if (current() && spoken.voice === 'none' && !spoken.interrupted) setSilent(turnOn ? 'no-voice' : 'maybe-off');
    } catch {
      if (current()) setSilent('failed');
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
        {playing === null && silent === 'maybe-off' && "Nothing was played: the interviewer's voice is switched off or not available."}
        {playing === null && silent === 'no-voice' && 'No voice is available on this device right now.'}
        {playing === null && silent === 'failed' && 'The audio could not be played. Try again.'}
      </span>
      {playing === null && silent === 'maybe-off' && (
        <button type="button" className="btn ghost" onClick={() => void play('normal', true)}>Switch the voice on and listen</button>
      )}
    </div>
  );
}

/** The cloud-written paragraph: the same solution, explained the way a fluent speaker would say it. */
export function FluentCard({ text }: { text: string }) {
  if (!text.trim()) return null;
  return (
    <section className="card" aria-labelledby="rp-fluent">
      <h3 id="rp-fluent">How a fluent speaker would explain it</h3>
      <p className="rp-fluent">{text}</p>
      <ListenButtons text={text.trim()} />
    </section>
  );
}
