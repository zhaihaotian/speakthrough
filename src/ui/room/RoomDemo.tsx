import { useEffect, useMemo, useState } from 'react';
import type { SessionView } from '@/contracts';
import { useSession } from '@/app/context';
import { fixedPermissions } from '@/ui/components/permissions';
import { createDemoStore } from './demoStore';
import { FIXTURE_NOTES, judgeFor } from './fixtureData';
import { FIXTURES, fixture } from './fixtures';
import { RoomView } from './RoomView';
import './room.css';

type Theme = 'auto' | 'light' | 'dark';

/** `?scene=<fixture id>` opens the demo on that scene (handy for screenshots). */
function initialIndex(): number {
  if (typeof window === 'undefined') return 0;
  const wanted = new URLSearchParams(window.location.search).get('scene');
  const found = FIXTURES.findIndex((f) => f.id === wanted);
  return found >= 0 ? found : 0;
}

/**
 * The "demo panels" switch: turns the debug cards on for any scene, with the fixture's notes and
 * the judge result that belongs to the scene's code version. "Passes hidden tests" is ticked only
 * where that result is a pass, as the policy does.
 */
function withDebug(view: SessionView, on: boolean): SessionView {
  if (!on || view.debug.enabled) return view;
  const lastJudge = view.debug.lastJudge ?? (view.version > 0 ? judgeFor(view.version) : null);
  const passed = lastJudge !== null && lastJudge.allPassed;
  return {
    ...view,
    debug: {
      ...view.debug,
      enabled: true,
      notes: view.debug.notes ?? FIXTURE_NOTES,
      lastJudge,
      checklist: passed && !view.debug.checklist.hiddenTests
        ? {
          ...view.debug.checklist,
          hiddenTests: {
            at: view.elapsedSec, by: 'candidate',
            detail: `v${view.version}: ${lastJudge.passed} / ${lastJudge.total}${lastJudge.tooSlow ? ' · too slow on the large input' : ''}`,
          },
        }
        : view.debug.checklist,
    },
  };
}

/**
 * Manual review of the room without a session (dev only): steps through the fixture scenes, with
 * fake actions that answer every click locally and show the call they received.
 */
export function RoomDemo() {
  const [index, setIndex] = useState(initialIndex);
  const [panels, setPanels] = useState(false);
  const [theme, setTheme] = useState<Theme>('auto');
  const [lastAction, setLastAction] = useState('');
  const store = useMemo(() => createDemoStore(fixture(FIXTURES[0]?.id ?? '')), []);
  const view = useSession(store);
  const scene = FIXTURES[index] ?? FIXTURES[0];
  // Each scene states its own microphone permission, whatever the reviewer's browser has stored.
  const permission = scene?.permission ?? 'granted';
  const permissions = useMemo(() => fixedPermissions({ microphone: permission }), [permission]);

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
      {/* RoomScreen's body, with the scene's permission instead of the browser's. */}
      <RoomView view={view} actions={store.actions} onLeave={() => setLastAction('onLeave()')} permissions={permissions} speechEngine="whisper" />
    </div>
  );
}
