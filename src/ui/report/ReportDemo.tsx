// Manual review page (dev only): every stage of the report flow and the history, driven by
// fixtures and fakes that behave like the session controller. Not part of the app's own flow.

import { useEffect, useMemo, useState } from 'react';
import { DEFAULT_SETTINGS } from '@/contracts';
import type {
  BackendUser, Services, SessionActions, SessionRecord, SessionStore, SessionSummary, SessionView, Settings, Speaker,
  SpeakerState, SpokenInfo,
} from '@/contracts';
import { ServicesProvider } from '@/app/context';
import { HistoryScreen } from '@/ui/history/HistoryScreen';
import {
  CLOUD_REPORT_A, CLOUD_REPORT_B, LINES_A, LINES_B, PAYLOAD_A, RECORD_A, RECORD_B, SUMMARY_ELSEWHERE,
  summaryFor, viewFor,
} from './fixtures';
import { ReportScreen } from './ReportScreen';

const SCENES = ['generating', 'busy cloud', 'error', 'report A', 'report B', 'history', 'empty history'] as const;
type Scene = (typeof SCENES)[number];

const BUSY_NOTE = 'The cloud model is busy. Trying again (2 of 3)…';

function firstView(scene: Scene): SessionView {
  switch (scene) {
    case 'busy cloud': return viewFor({ state: 'generating', payload: PAYLOAD_A, note: BUSY_NOTE });
    case 'error': return viewFor({ state: 'error', error: 'The cloud model is not available right now.', payload: PAYLOAD_A });
    case 'report A': return viewFor({ state: 'ready', report: CLOUD_REPORT_A, lines: LINES_A });
    case 'report B': return viewFor({ state: 'ready', report: CLOUD_REPORT_B, lines: LINES_B });
    default: return viewFor({ state: 'generating', payload: PAYLOAD_A });
  }
}

/** A store that moves through the report states the way the real controller does. */
function demoSession(scene: Scene): { store: SessionStore; dispose(): void } {
  let view = firstView(scene);
  const listeners = new Set<() => void>();
  let timers: ReturnType<typeof setTimeout>[] = [];
  const stop = () => {
    for (const id of timers) clearTimeout(id);
    timers = [];
  };
  const set = (next: SessionView) => {
    view = next;
    for (const cb of [...listeners]) cb();
  };
  // One busy answer, then the report: the progress note comes and goes as it does in a real session.
  const generate = () => {
    stop();
    set(viewFor({ state: 'generating', payload: PAYLOAD_A }));
    timers = [
      setTimeout(() => set(viewFor({ state: 'generating', payload: PAYLOAD_A, note: BUSY_NOTE })), 1500),
      setTimeout(() => set(viewFor({ state: 'ready', report: CLOUD_REPORT_A, lines: LINES_A })), 4000),
    ];
  };
  // The report screen calls only retryReport; every other action does nothing here.
  const actions = new Proxy({ retryReport: generate } as Partial<SessionActions>, {
    get: (target, key: string) => target[key as keyof SessionActions] ?? (() => undefined),
  }) as SessionActions;
  return {
    store: {
      getState: () => view,
      subscribe(cb) {
        listeners.add(cb);
        return () => { listeners.delete(cb); };
      },
      actions,
    },
    dispose() {
      stop();
      listeners.clear();
    },
  };
}

/** A pretend voice: "plays" for two seconds, so the Listen buttons can be clicked through without a model. */
function demoSpeaker(): Speaker {
  let state: SpeakerState = 'idle';
  let settle: ((info: SpokenInfo) => void) | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const listeners = new Set<(s: SpeakerState) => void>();
  const setState = (next: SpeakerState) => {
    state = next;
    for (const cb of [...listeners]) cb(next);
  };
  const end = (interrupted: boolean) => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    const done = settle;
    settle = null;
    if (!done) return;
    setState('idle');
    done({ voice: 'cloud', interrupted });
  };
  return {
    get state() { return state; },
    speak() {
      end(true);
      setState('speaking');
      return new Promise<SpokenInfo>((resolve) => {
        settle = resolve;
        timer = setTimeout(() => end(false), 2000);
      });
    },
    stop: () => end(true),
    unlock() {},
    prefetch() {},
    on(_event, cb) {
      listeners.add(cb);
      return () => { listeners.delete(cb); };
    },
  };
}

interface DemoServices {
  services: Services;
  setOnline(online: boolean): void;
  /** Fills or empties the pretend device storage and synced history. */
  seed(full: boolean): void;
}

function demoServices(): DemoServices {
  let online = true;
  const onlineListeners = new Set<(o: boolean) => void>();
  let settings: Settings = DEFAULT_SETTINGS;
  const settingsListeners = new Set<(s: Settings) => void>();
  const records = new Map<string, SessionRecord>();
  let synced: SessionSummary[] = [];
  const user: BackendUser = { uid: 'demo', anonymous: true, name: null };
  const speaker = demoSpeaker();
  const unused = <T,>() => ({}) as T;

  const services: Services = {
    backend: {
      ...unused<Services['backend']>(),
      user: () => user,
      onUser: () => () => {},
      listSummaries: async () => synced,
      saveSummary: async () => {},
      deleteSummary: async (id) => { synced = synced.filter((s) => s.id !== id); },
    },
    archive: {
      ...unused<Services['archive']>(),
      listSessions: async () => [...records.values()].sort((a, b) => b.startedAt - a.startedAt),
      getSession: async (id) => records.get(id),
      deleteSession: async (id) => { records.delete(id); },
      saveSession: async (record) => { records.set(record.id, record); },
    },
    meter: unused(), ai: unused(), readiness: unused(), runner: unused(),
    speaker,
    problems: [],
    online: () => online,
    onOnline(cb) {
      onlineListeners.add(cb);
      return () => { onlineListeners.delete(cb); };
    },
    settings: () => settings,
    updateSettings(patch) {
      settings = { ...settings, ...patch };
      for (const cb of [...settingsListeners]) cb(settings);
    },
    onSettings(cb) {
      settingsListeners.add(cb);
      return () => { settingsListeners.delete(cb); };
    },
    onDevice: () => 'available',
    refreshOnDevice: async () => 'available',
    onOnDevice: () => () => {},
    createSession: () => { throw new Error('The demo has no interview room.'); },
    createMicCheck: () => { throw new Error('The demo has no mic check.'); },
  };

  const seed = (full: boolean) => {
    records.clear();
    if (full) for (const r of [RECORD_A, RECORD_B]) records.set(r.id, r);
    synced = full ? [summaryFor(CLOUD_REPORT_A), summaryFor(CLOUD_REPORT_B), { ...SUMMARY_ELSEWHERE, hybrid: { onDevice: 24, cloud: 17, avgOnDeviceMs: 600 } }] : [];
  };
  seed(true);

  return {
    services,
    setOnline(value) {
      online = value;
      for (const cb of [...onlineListeners]) cb(value);
    },
    seed,
  };
}

function ReportScene({ scene, onScene }: { scene: Scene; onScene: (scene: Scene) => void }) {
  const session = useMemo(() => demoSession(scene), [scene]);
  useEffect(() => () => session.dispose(), [session]);
  return <ReportScreen session={session.store} onAgain={() => onScene('generating')} onHistory={() => onScene('history')} />;
}

export function ReportDemo() {
  const demo = useMemo(demoServices, []);
  const [scene, setScene] = useState<Scene>('generating');
  const [online, setOnline] = useState(true);
  // A fresh mount per pick, so choosing the scene that is already showing starts it over.
  const [round, setRound] = useState(0);
  const [menu, setMenu] = useState(false);

  const pick = (next: Scene) => {
    demo.seed(next !== 'empty history');
    setScene(next);
    setRound((n) => n + 1);
    setMenu(false);
  };

  return (
    <ServicesProvider services={demo.services}>
      {scene === 'history' || scene === 'empty history'
        ? <HistoryScreen key={round} onBack={() => pick('generating')} />
        : <ReportScene key={round} scene={scene} onScene={pick} />}
      {/* Tucked into a corner and closed by default, so it never covers what is being reviewed. */}
      <nav className="rp-demobar" aria-label="Demo scenes">
        {menu && (
          <div className="rp-demomenu">
            {SCENES.map((name) => (
              <button key={name} type="button" className={name === scene ? 'on' : undefined} onClick={() => pick(name)}>{name}</button>
            ))}
            <label>
              <input
                type="checkbox"
                checked={online}
                onChange={(e) => {
                  demo.setOnline(e.target.checked);
                  setOnline(e.target.checked);
                }}
              />
              online
            </label>
          </div>
        )}
        <button type="button" className="rp-demotoggle" aria-expanded={menu} onClick={() => setMenu(!menu)}>Demo: {scene}</button>
      </nav>
    </ServicesProvider>
  );
}
