import { useEffect, useMemo, useState } from 'react';
import type { SessionView } from '@/contracts';
import { createDemoStore } from './demoStore';
import { FIXTURE_NOTES, judgeAbba } from './fixtureData';
import { FIXTURES, fixture } from './fixtures';
import { RoomScreen } from './index';
import './room.css';

type Theme = 'auto' | 'light' | 'dark';

/** `?scene=<fixture id>` opens the demo on that scene (handy for screenshots). */
function initialIndex(): number {
  if (typeof window === 'undefined') return 0;
  const wanted = new URLSearchParams(window.location.search).get('scene');
  const found = FIXTURES.findIndex((f) => f.id === wanted);
  return found >= 0 ? found : 0;
}

/** The "demo panels" switch: turns the debug cards on for any scene, with the fixture's notes and judge result. */
function withDebug(view: SessionView, on: boolean): SessionView {
  if (!on || view.debug.enabled) return view;
  return {
    ...view,
    debug: {
      ...view.debug,
      enabled: true,
      notes: view.debug.notes ?? FIXTURE_NOTES,
      lastJudge: view.debug.lastJudge ?? (view.version > 0 ? judgeAbba() : null),
    },
  };
}

/**
 * Manual review of the room without a session: steps through the fixture scenes, with fake
 * actions that answer every click locally and show the call they received.
 */
export function RoomDemo() {
  const [index, setIndex] = useState(initialIndex);
  const [panels, setPanels] = useState(false);
  const [theme, setTheme] = useState<Theme>('auto');
  const [lastAction, setLastAction] = useState('');
  const store = useMemo(() => createDemoStore(fixture('start')), []);
  const scene = FIXTURES[index] ?? FIXTURES[0];

  useEffect(() => {
    if (scene) store.load(withDebug(scene.view, panels));
  }, [scene, panels, store]);

  useEffect(() => store.onAction(setLastAction), [store]);
  useEffect(() => () => store.stop(), [store]);

  useEffect(() => {
    const root = document.documentElement;
    const before = root.getAttribute('data-theme');
    if (theme === 'auto') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', theme);
    return () => {
      if (before === null) root.removeAttribute('data-theme');
      else root.setAttribute('data-theme', before);
    };
  }, [theme]);

  if (!scene) return null;
  const go = (next: number) => {
    setLastAction('');
    setIndex(Math.min(Math.max(next, 0), FIXTURES.length - 1));
  };

  return (
    <div className="roomdemo">
      <div className="roomdemo-bar">
        <strong>Room demo</strong>
        <button type="button" onClick={() => go(index - 1)} disabled={index === 0}>← Previous</button>
        <label className="sr-only" htmlFor="roomdemo-scene">Scene</label>
        <select id="roomdemo-scene" value={index} onChange={(e) => go(Number(e.target.value))}>
          {FIXTURES.map((f, i) => <option key={f.id} value={i}>{i + 1}. {f.title}</option>)}
        </select>
        <button type="button" onClick={() => go(index + 1)} disabled={index === FIXTURES.length - 1}>Next →</button>
        <label>
          <input type="checkbox" checked={panels} onChange={(e) => setPanels(e.target.checked)} /> Demo panels
        </label>
        <label className="sr-only" htmlFor="roomdemo-theme">Theme</label>
        <select id="roomdemo-theme" value={theme} onChange={(e) => setTheme(e.target.value as Theme)}>
          <option value="auto">Theme: system</option>
          <option value="light">Theme: light</option>
          <option value="dark">Theme: dark</option>
        </select>
        <span className="note">{scene.note}</span>
        <span className="last mono" aria-live="polite">{lastAction === '' ? 'Fake actions: clicks are shown here' : `→ ${lastAction}`}</span>
      </div>
      <RoomScreen session={store} onLeave={() => setLastAction('onLeave()')} />
    </div>
  );
}
